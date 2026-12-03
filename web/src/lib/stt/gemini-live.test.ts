import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSttProvider } from "./fake";
import { FORCE_ROTATE_AFTER_MS, GeminiLiveProvider, MAX_FAILURES, toBase64 } from "./gemini-live";
import type { SttHandlers } from "./types";

/** Stand-in for the Live API WebSocket. */
class FakeSocket {
  static all: FakeSocket[] = [];
  static refuse = false;
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
    queueMicrotask(() => {
      if (FakeSocket.refuse) return this.close();
      this.readyState = 1;
      this.onopen?.();
    });
  }
  send(data: string) {
    const msg = JSON.parse(data) as Record<string, unknown>;
    this.sent.push(msg);
    if (msg.setup) queueMicrotask(() => this.server({ setupComplete: {} }));
  }
  server(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
  audioCount() {
    return this.sent.filter((m) => m.realtimeInput && (m.realtimeInput as { audio?: unknown }).audio).length;
  }
}

let micChunk: ((data: ArrayBuffer) => void) | null = null;

function stubBrowser() {
  vi.stubGlobal("WebSocket", Object.assign(FakeSocket, { OPEN: 1 }));
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })) },
  });
  vi.stubGlobal(
    "AudioContext",
    class {
      audioWorklet = { addModule: vi.fn(async () => undefined) };
      createMediaStreamSource() {
        return { connect: vi.fn() };
      }
      close = vi.fn(async () => undefined);
    },
  );
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = {
        set onmessage(fn: (e: { data: ArrayBuffer }) => void) {
          micChunk = (data) => fn({ data });
        },
      };
    },
  );
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined }));
}

const flush = () => vi.advanceTimersByTimeAsync(0);

function provider(extra: Partial<ConstructorParameters<typeof GeminiLiveProvider>[0]> = {}) {
  const getToken = vi.fn(async () => ({ token: "auth_tokens/t", model: "gemini-3.5-transcribe-live" }));
  const p = new GeminiLiveProvider({
    getToken,
    vocabulary: ["Kubernetes"],
    fallback: () => new FakeSttProvider({ script: { title: "", utterances: [] } }),
    socket: (url) => new FakeSocket(url) as unknown as WebSocket,
    ...extra,
  });
  return { p, getToken };
}

describe("GeminiLiveProvider", () => {
  let finals: string[];
  let partials: string[];
  let statuses: string[];
  let handlers: SttHandlers;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    FakeSocket.refuse = false;
    micChunk = null;
    stubBrowser();
    finals = [];
    partials = [];
    statuses = [];
    handlers = { onFinal: (t) => finals.push(t), onPartial: (t) => partials.push(t), onStatus: (s) => statuses.push(s) };
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("connects with the token, sends the dictionary and streams the microphone", async () => {
    const { p, getToken } = provider();
    p.start(handlers);
    await flush();
    const ws = FakeSocket.all[0];
    expect(getToken).toHaveBeenCalledOnce();
    expect(ws.url).toContain("BidiGenerateContentConstrained?access_token=auth_tokens%2Ft");
    expect(ws.sent[0]).toMatchObject({
      setup: { inputAudioTranscription: { languageCodes: ["pt-BR"], customVocabulary: ["Kubernetes"] } },
    });
    expect(statuses).toContain("listening");
    micChunk!(new Int16Array([1, 2]).buffer);
    expect(ws.audioCount()).toBe(1);
    expect(p.name).toBe("gemini");
  });

  it("shows the partial text and delivers each final sentence once", async () => {
    const { p } = provider();
    p.start(handlers);
    await flush();
    const ws = FakeSocket.all[0];
    ws.server({ serverContent: { interimInputTranscription: { text: "o Kubernetes" } } });
    ws.server({ serverContent: { inputTranscription: { text: "O Kubernetes reinicia o contêiner." } } });
    ws.server({ serverContent: { inputTranscription: { text: "O Kubernetes reinicia o contêiner." } } });
    expect(partials).toContain("o Kubernetes");
    expect(finals).toEqual(["O Kubernetes reinicia o contêiner."]);
  });

  it("keeps the audio said while connecting", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { p } = provider({
      getToken: async () => {
        await gate;
        return { token: "t", model: "m" };
      },
    });
    p.start(handlers);
    await flush();
    micChunk!(new Int16Array([1]).buffer);
    micChunk!(new Int16Array([2]).buffer);
    release();
    await flush();
    expect(FakeSocket.all[0].audioCount()).toBe(2);
  });

  it("hands over to a new session before the 10-minute limit, at a sentence break", async () => {
    const { p, getToken } = provider();
    p.start(handlers);
    await flush();
    const first = FakeSocket.all[0];
    vi.setSystemTime(Date.now() + 9 * 60 * 1000);
    micChunk!(new Int16Array([1]).buffer);
    expect(FakeSocket.all).toHaveLength(1);
    first.server({ serverContent: { inputTranscription: { text: "fim da frase" } } });
    await flush();
    expect(getToken).toHaveBeenCalledTimes(2);
    const second = FakeSocket.all[1];
    expect(first.sent.at(-1)).toEqual({ realtimeInput: { audioStreamEnd: true } });
    micChunk!(new Int16Array([2]).buffer);
    expect(second.audioCount()).toBe(1);
    // The old session may still finish its last sentence.
    first.server({ serverContent: { inputTranscription: { text: "resto" } } });
    expect(finals).toEqual(["fim da frase", "resto"]);
    await vi.advanceTimersByTimeAsync(3000);
    expect(first.readyState).toBe(3);
    micChunk!(new Int16Array([3]).buffer);
    expect(second.audioCount()).toBe(2);
  });

  it("hands over even without a sentence break, and only once", async () => {
    const { p, getToken } = provider();
    p.start(handlers);
    await flush();
    vi.setSystemTime(Date.now() + FORCE_ROTATE_AFTER_MS + 1);
    micChunk!(new Int16Array([1]).buffer);
    micChunk!(new Int16Array([2]).buffer);
    await flush();
    expect(getToken).toHaveBeenCalledTimes(2);
  });

  it("reconnects when the connection drops mid-class", async () => {
    const { p } = provider();
    p.start(handlers);
    await flush();
    FakeSocket.all[0].close();
    await flush();
    expect(statuses).toContain("restarting");
    expect(FakeSocket.all).toHaveLength(2);
    expect(statuses.at(-1)).toBe("listening");
  });

  it("goes on with Chrome when Gemini cannot be reached", async () => {
    FakeSocket.refuse = true;
    const onFallback = vi.fn();
    const { p } = provider({ onFallback });
    p.start(handlers);
    for (let i = 0; i < MAX_FAILURES; i++) await vi.advanceTimersByTimeAsync(2000);
    expect(onFallback).toHaveBeenCalledOnce();
    expect(p.name).toBe("fake");
  });

  it("also falls back at once when the API gives no token", async () => {
    const onFallback = vi.fn();
    const { p } = provider({
      onFallback,
      getToken: async () => {
        throw new Error("503");
      },
    });
    p.start(handlers);
    for (let i = 0; i < MAX_FAILURES; i++) await vi.advanceTimersByTimeAsync(2000);
    expect(onFallback).toHaveBeenCalledOnce();
  });

  it("stops cleanly", async () => {
    const { p } = provider();
    p.start(handlers);
    await flush();
    p.stop();
    expect(FakeSocket.all[0].readyState).toBe(3);
    expect(statuses.at(-1)).toBe("stopped");
  });

  it("encodes audio as base64", () => {
    expect(toBase64(new Uint8Array([104, 105]).buffer)).toBe("aGk=");
  });
});
