import { createFinalDeduper, type SttErrorKind, type SttHandlers, type SttProvider } from "./types";

/**
 * Gemini Live transcription (gemini-3.5-transcribe-live). The microphone goes straight from
 * this browser to Google with a short-lived token from our API (locked to the model and the
 * dictionary's terms); our servers never see the audio. A session lasts at most 10 minutes,
 * so a new connection takes over between two sentences before that. If Gemini cannot be
 * reached, the class goes on with the fallback recognizer (Chrome) instead of stopping.
 */

export interface SttToken {
  token: string;
  model: string;
}

export interface GeminiLiveOptions {
  getToken: () => Promise<SttToken>;
  vocabulary: string[];
  fallback: () => SttProvider;
  onFallback?: () => void;
  /** For tests. */
  socket?: (url: string) => WebSocket;
}

const WS_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
export const SAMPLE_RATE = 16000;
/** Sessions end at 10 min: hand over at the first sentence break after this. */
export const ROTATE_AFTER_MS = 8.5 * 60 * 1000;
/** Without a sentence break, hand over anyway (a word may be cut). */
export const FORCE_ROTATE_AFTER_MS = 9.5 * 60 * 1000;
export const MAX_FAILURES = 3;
const SETUP_TIMEOUT_MS = 8000;
/** Audio kept while (re)connecting, so the first words are not lost. */
const MAX_BUFFERED_CHUNKS = 50;

/** 100 ms of 16-bit mono PCM at 16 kHz per message (what the Live API recommends). */
const WORKLET = `
class PcmChunker extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Int16Array(1600); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) for (let i = 0; i < ch.length; i++) {
      const s = Math.max(-1, Math.min(1, ch[i]));
      this.buf[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.n === this.buf.length) { this.port.postMessage(this.buf.buffer.slice(0)); this.n = 0; }
    }
    return true;
  }
}
registerProcessor("pcm-chunker", PcmChunker);
`;

/**
 * The terms to bias recognition toward: foreign jargon first (what the recognizer misses most),
 * then the rest of the dictionary. Gemini accepts up to 1,000 (best results up to ~100).
 */
export function vocabularyFor(terms: { canonical: string; fuzzy?: boolean }[]): string[] {
  const names = [
    ...terms.filter((t) => t.fuzzy !== false).map((t) => t.canonical),
    ...terms.filter((t) => t.fuzzy === false).map((t) => t.canonical),
  ];
  return [...new Set(names.map((n) => n.trim()).filter((n) => n && n.length <= 80))].slice(0, 1000);
}

export function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

interface Session {
  ws: WebSocket;
  ready: boolean;
  startedAt: number;
}

interface ServerMessage {
  setupComplete?: unknown;
  goAway?: unknown;
  serverContent?: {
    interimInputTranscription?: { text?: string };
    inputTranscription?: { text?: string };
  };
}

export class GeminiLiveProvider implements SttProvider {
  private handlers: SttHandlers | null = null;
  private active = false;
  private current: Session | null = null;
  private next: Session | null = null;
  private failures = 0;
  private pending: string[] = [];
  private rotateDue = false;
  private rotating = false;
  private dedupe = createFinalDeduper();
  private stream: MediaStream | null = null;
  private audio: AudioContext | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private fallbackProvider: SttProvider | null = null;
  private run = 0;

  constructor(private readonly opts: GeminiLiveOptions) {}

  get name(): string {
    return this.fallbackProvider ? this.fallbackProvider.name : "gemini";
  }

  isSupported(): boolean {
    return typeof WebSocket !== "undefined" && typeof AudioWorkletNode !== "undefined";
  }

  start(handlers: SttHandlers): void {
    this.handlers = handlers;
    if (this.fallbackProvider) return this.fallbackProvider.start(handlers);
    if (this.active) return;
    this.active = true;
    this.failures = 0;
    this.dedupe = createFinalDeduper();
    const run = ++this.run;
    void this.openMic().then((problem) => {
      if (run !== this.run || !this.active) return;
      if (problem) return this.fail(problem.kind, problem.code);
      void this.connect();
    });
  }

  stop(): void {
    if (this.fallbackProvider) return this.fallbackProvider.stop();
    this.active = false;
    this.run++;
    this.release();
    this.handlers?.onPartial?.("");
    this.handlers?.onStatus?.("stopped");
  }

  private release() {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    for (const s of [this.current, this.next]) s?.ws.close();
    this.current = this.next = null;
    this.pending = [];
    this.rotateDue = false;
    this.rotating = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.audio?.close().catch(() => undefined);
    this.audio = null;
  }

  private fail(kind: SttErrorKind, code: string) {
    this.active = false;
    this.release();
    this.handlers?.onError?.({ kind, code, fatal: true });
    this.handlers?.onStatus?.("error");
  }

  /** Gemini is out of reach: the class goes on with Chrome. */
  private fallBack() {
    if (this.fallbackProvider) return;
    this.release();
    this.active = false;
    this.fallbackProvider = this.opts.fallback();
    this.opts.onFallback?.();
    if (this.handlers) this.fallbackProvider.start(this.handlers);
  }

  private async openMic(): Promise<{ kind: SttErrorKind; code: string } | null> {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "Error";
      if (name === "NotAllowedError" || name === "SecurityError") return { kind: "permission", code: name };
      if (name === "NotFoundError" || name === "OverconstrainedError") return { kind: "no-microphone", code: name };
      if (name === "NotReadableError" || name === "AbortError") return { kind: "mic-busy", code: name };
      return { kind: "no-response", code: name };
    }
    try {
      // The browser resamples the microphone to 16 kHz.
      this.audio = new AudioContext({ sampleRate: SAMPLE_RATE });
      const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
      await this.audio.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(this.audio, "pcm-chunker");
      node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => this.sendAudio(toBase64(e.data));
      this.audio.createMediaStreamSource(this.stream).connect(node);
      return null;
    } catch (e) {
      this.stream.getTracks().forEach((t) => t.stop());
      return { kind: "no-response", code: e instanceof Error ? e.name : "audio" };
    }
  }

  /** Audio goes to the newest ready session; while none is ready it waits (briefly). */
  private sendAudio(b64: string) {
    if (!this.active) return;
    const target = this.next?.ready ? this.next : this.current?.ready ? this.current : null;
    if (!target) {
      this.pending.push(b64);
      if (this.pending.length > MAX_BUFFERED_CHUNKS) this.pending.shift();
      return;
    }
    this.flush(target);
    this.post(target, b64);
    if (target === this.current && !this.next) {
      const age = Date.now() - target.startedAt;
      if (age > FORCE_ROTATE_AFTER_MS) void this.rotate();
      else if (age > ROTATE_AFTER_MS) this.rotateDue = true;
    }
  }

  private post(s: Session, b64: string) {
    if (s.ws.readyState !== WebSocket.OPEN) return;
    s.ws.send(JSON.stringify({ realtimeInput: { audio: { data: b64, mimeType: `audio/pcm;rate=${SAMPLE_RATE}` } } }));
  }

  private flush(s: Session) {
    for (const chunk of this.pending) this.post(s, chunk);
    this.pending = [];
  }

  private async open(): Promise<Session> {
    const { token, model } = await this.opts.getToken();
    const url = `${WS_URL}?access_token=${encodeURIComponent(token)}`;
    const ws = this.opts.socket ? this.opts.socket(url) : new WebSocket(url);
    const session: Session = { ws, ready: false, startedAt: Date.now() };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("setup timeout"));
      }, SETUP_TIMEOUT_MS);
      ws.onopen = () => {
        // The token already locks this config; it is sent anyway, as the protocol asks.
        ws.send(
          JSON.stringify({
            setup: {
              model: `models/${model}`,
              generationConfig: { responseModalities: ["TEXT"] },
              inputAudioTranscription: { languageCodes: ["pt-BR"], customVocabulary: this.opts.vocabulary },
            },
          }),
        );
      };
      ws.onmessage = async (ev: MessageEvent) => {
        const raw = typeof ev.data === "string" ? ev.data : await (ev.data as Blob).text();
        let msg: ServerMessage;
        try {
          msg = JSON.parse(raw) as ServerMessage;
        } catch {
          return;
        }
        if (msg.setupComplete !== undefined && !session.ready) {
          clearTimeout(timer);
          session.ready = true;
          session.startedAt = Date.now();
          resolve(session);
          return;
        }
        this.onMessage(session, msg);
      };
      ws.onclose = () => {
        clearTimeout(timer);
        if (!session.ready) reject(new Error("closed before setup"));
        else this.onClose(session);
      };
    });
  }

  private async connect() {
    const run = this.run;
    try {
      const session = await this.open();
      if (run !== this.run || !this.active) return session.ws.close();
      this.current = session;
      this.failures = 0;
      this.flush(session);
      this.handlers?.onStatus?.("listening");
    } catch {
      if (run !== this.run || !this.active) return;
      if (++this.failures >= MAX_FAILURES) return this.fallBack();
      this.handlers?.onStatus?.("restarting");
      this.timers.push(setTimeout(() => void this.connect(), 500 * this.failures));
    }
  }

  /** A fresh session takes over; the old one finishes the sentence it was on, then closes. */
  private async rotate() {
    if (this.next || this.rotating || !this.current) return;
    this.rotating = true;
    this.rotateDue = false;
    const run = this.run;
    const old = this.current;
    try {
      const fresh = await this.open();
      if (run !== this.run || !this.active) return fresh.ws.close();
      this.next = fresh;
      if (old.ws.readyState === WebSocket.OPEN) old.ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      this.timers.push(
        setTimeout(() => {
          old.ws.close();
          if (this.current === old) {
            this.current = this.next;
            this.next = null;
          }
        }, 3000),
      );
    } catch {
      // The old session still works until it ends; onClose reconnects then.
    } finally {
      this.rotating = false;
    }
  }

  private onMessage(session: Session, msg: ServerMessage) {
    if (msg.goAway !== undefined && session === this.current) void this.rotate();
    const content = msg.serverContent;
    if (!content) return;
    const interim = content.interimInputTranscription?.text;
    if (interim && session === (this.next ?? this.current)) this.handlers?.onPartial?.(interim.trim());
    const final = content.inputTranscription?.text;
    if (final) {
      this.handlers?.onPartial?.("");
      const clean = this.dedupe(final);
      if (clean) this.handlers?.onFinal(clean);
      if (this.rotateDue && session === this.current) void this.rotate();
    }
  }

  private onClose(session: Session) {
    if (!this.active) return;
    if (session === this.next) this.next = null;
    if (session !== this.current) return;
    if (this.next) {
      this.current = this.next;
      this.next = null;
      return;
    }
    // Lost the connection mid-class: reconnect (audio waits in the buffer meanwhile).
    this.current = null;
    this.handlers?.onStatus?.("restarting");
    void this.connect();
  }
}
