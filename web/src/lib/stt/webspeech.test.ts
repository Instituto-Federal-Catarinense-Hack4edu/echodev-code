import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { biasPhrases } from "./local";
import type { SttErrorKind } from "./types";
import { START_TIMEOUT_MS, WebSpeechProvider } from "./webspeech";

/** Minimal stand-in for the browser's SpeechRecognition. */
class FakeRecognition {
  static instances: FakeRecognition[] = [];
  static silent = false; // simulates a browser that never starts listening
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  processLocally = false;
  phrases: unknown[] = [];
  starts = 0;
  aborted = false;
  onstart: (() => void) | null = null;
  onresult: ((ev: unknown) => void) | null = null;
  onerror: ((ev: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    FakeRecognition.instances.push(this);
  }
  start() {
    this.starts++;
    if (!FakeRecognition.silent) this.onstart?.();
  }
  abort() {
    this.aborted = true;
  }
  guesses(...texts: string[]) {
    const result = Object.assign(texts.map((transcript) => ({ transcript })), { isFinal: true });
    this.onresult?.({ resultIndex: 0, results: [result] });
  }
  final(text: string) {
    this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
  }
}

function stubMic(result: "ok" | string) {
  const getUserMedia = vi.fn(async () => {
    if (result !== "ok") throw new DOMException("x", result);
    return { getTracks: () => [{ stop: vi.fn() }] };
  });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  return getUserMedia;
}

async function startAndFlush(p: WebSpeechProvider, h: Parameters<WebSpeechProvider["start"]>[0]) {
  p.start(h);
  await vi.advanceTimersByTimeAsync(0); // let the microphone pre-check resolve
}

describe("WebSpeechProvider", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeRecognition.instances = [];
    FakeRecognition.silent = false;
    vi.stubGlobal("window", { webkitSpeechRecognition: FakeRecognition });
    stubMic("ok");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("checks the microphone, then starts listening", async () => {
    const statuses: string[] = [];
    await startAndFlush(new WebSpeechProvider(), { onFinal: () => {}, onStatus: (s) => statuses.push(s) });
    expect(statuses).toContain("listening");
  });

  describe("on-device mode", () => {
    class FakePhrase {
      constructor(
        readonly phrase: string,
        readonly boost: number,
      ) {}
    }
    const phrases = biasPhrases([{ canonical: "Kubernetes" }, { canonical: "processo", fuzzy: false }]);

    it("passes the dictionary as likely words, jargon with more weight", async () => {
      vi.stubGlobal("SpeechRecognitionPhrase", FakePhrase);
      const p = new WebSpeechProvider("pt-BR", { phrases });
      await startAndFlush(p, { onFinal: () => {} });
      const rec = FakeRecognition.instances[0];
      expect(rec.processLocally).toBe(true);
      expect(rec.phrases).toEqual([
        { phrase: "Kubernetes", boost: 4 },
        { phrase: "processo", boost: 1 },
      ]);
      expect(p.name).toBe("webspeech-local");
    });

    it("goes on online when the computer cannot do it, without stopping the class", async () => {
      vi.stubGlobal("SpeechRecognitionPhrase", FakePhrase);
      const onFallback = vi.fn();
      const errors: string[] = [];
      const finals: string[] = [];
      const p = new WebSpeechProvider("pt-BR", { phrases, onFallback });
      await startAndFlush(p, { onFinal: (t) => finals.push(t), onError: (e) => errors.push(e.code) });
      FakeRecognition.instances[0].onerror?.({ error: "language-not-supported" });
      const online = FakeRecognition.instances[1];
      expect(online.processLocally).toBe(false);
      online.final("continua");
      expect(finals).toEqual(["continua"]);
      expect(onFallback).toHaveBeenCalledOnce();
      expect(errors).toEqual([]);
      expect(p.name).toBe("webspeech");
    });

    it("also falls back when it never starts listening", async () => {
      vi.stubGlobal("SpeechRecognitionPhrase", FakePhrase);
      FakeRecognition.silent = true;
      const p = new WebSpeechProvider("pt-BR", { phrases });
      await startAndFlush(p, { onFinal: () => {} });
      FakeRecognition.silent = false;
      await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS + 1);
      expect(FakeRecognition.instances[1].starts).toBe(1);
      expect(p.name).toBe("webspeech");
    });

    it("is off in browsers without likely words", async () => {
      const p = new WebSpeechProvider("pt-BR", { phrases });
      await startAndFlush(p, { onFinal: () => {} });
      expect(FakeRecognition.instances[0].processLocally).toBe(false);
      expect(p.name).toBe("webspeech");
    });
  });

  it("asks for several guesses and lets the dictionary choose", async () => {
    const finals: string[] = [];
    const seen: string[][] = [];
    await startAndFlush(new WebSpeechProvider(), {
      onFinal: (t) => finals.push(t),
      chooseFinal: (a) => {
        seen.push(a);
        return a[1];
      },
    });
    const rec = FakeRecognition.instances[0];
    expect(rec.maxAlternatives).toBeGreaterThan(1);
    rec.guesses("o cabaret roda", "o kubernetes roda");
    rec.final("só uma hipótese");
    expect(finals).toEqual(["o kubernetes roda", "só uma hipótese"]);
    expect(seen).toEqual([["o cabaret roda", "o kubernetes roda"]]);
  });

  it("restarts after silence with backoff", async () => {
    const p = new WebSpeechProvider();
    await startAndFlush(p, { onFinal: () => {} });
    const rec = FakeRecognition.instances[0];
    rec.onend?.();
    await vi.advanceTimersByTimeAsync(300);
    expect(rec.starts).toBe(2);
  });

  it("restarts at once after a normal pause, without waiting for a timer", async () => {
    const p = new WebSpeechProvider();
    await startAndFlush(p, { onFinal: () => {} });
    const rec = FakeRecognition.instances[0];
    await vi.advanceTimersByTimeAsync(5000);
    rec.onend?.();
    expect(rec.starts).toBe(2);
  });

  it("after an error the restart waits (no tight loop)", async () => {
    const p = new WebSpeechProvider();
    await startAndFlush(p, { onFinal: () => {} });
    const rec = FakeRecognition.instances[0];
    await vi.advanceTimersByTimeAsync(5000);
    rec.onerror?.({ error: "network" });
    rec.onend?.();
    expect(rec.starts).toBe(1);
    await vi.advanceTimersByTimeAsync(300);
    expect(rec.starts).toBe(2);
  });

  it("an old recognizer never restarts after pause + resume (no duplicate captions)", async () => {
    const finals: string[] = [];
    const p = new WebSpeechProvider();
    await startAndFlush(p, { onFinal: (t) => finals.push(t) });
    const first = FakeRecognition.instances[0];
    p.stop();
    await startAndFlush(p, { onFinal: (t) => finals.push(t) });
    const second = FakeRecognition.instances[1];
    first.onend?.(); // late onend from the stopped recognizer
    await vi.advanceTimersByTimeAsync(5000);
    expect(first.starts).toBe(1);
    first.final("frase velha");
    second.final("frase nova");
    expect(finals).toEqual(["frase nova"]);
  });

  it.each([
    ["NotAllowedError", "permission"],
    ["NotFoundError", "no-microphone"],
    ["NotReadableError", "mic-busy"],
  ] as const)("microphone %s becomes a clear '%s' error, without starting recognition", async (name, kind) => {
    stubMic(name);
    const errors: SttErrorKind[] = [];
    await startAndFlush(new WebSpeechProvider(), { onFinal: () => {}, onError: (e) => errors.push(e.kind) });
    expect(errors).toEqual([kind]);
    expect(FakeRecognition.instances).toHaveLength(0);
  });

  it("stops waiting when the browser never starts listening", async () => {
    FakeRecognition.silent = true;
    const errors: SttErrorKind[] = [];
    const statuses: string[] = [];
    await startAndFlush(new WebSpeechProvider(), {
      onFinal: () => {},
      onError: (e) => errors.push(e.kind),
      onStatus: (s) => statuses.push(s),
    });
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS + 10);
    expect(errors).toEqual(["no-response"]);
    expect(statuses.at(-1)).toBe("error");
    expect(FakeRecognition.instances[0].aborted).toBe(true);
  });

  it("no microphone reported by the recognizer is fatal (no silent retry loop)", async () => {
    const errors: SttErrorKind[] = [];
    await startAndFlush(new WebSpeechProvider(), { onFinal: () => {}, onError: (e) => errors.push(e.kind) });
    const rec = FakeRecognition.instances[0];
    rec.onerror?.({ error: "audio-capture" });
    rec.onend?.();
    await vi.advanceTimersByTimeAsync(5000);
    expect(errors).toEqual(["no-microphone"]);
    expect(rec.starts).toBe(1);
  });

  it("permission errors from the recognizer are fatal and stop restarting", async () => {
    const errors: SttErrorKind[] = [];
    await startAndFlush(new WebSpeechProvider(), { onFinal: () => {}, onError: (e) => errors.push(e.kind) });
    const rec = FakeRecognition.instances[0];
    rec.onerror?.({ error: "not-allowed" });
    rec.onend?.();
    await vi.advanceTimersByTimeAsync(5000);
    expect(errors).toEqual(["permission"]);
    expect(rec.starts).toBe(1);
  });

  it("stopping during the microphone check cancels the start", async () => {
    const p = new WebSpeechProvider();
    p.start({ onFinal: () => {} });
    p.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeRecognition.instances).toHaveLength(0);
  });
});
