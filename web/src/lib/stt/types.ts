export type SttStatus = "idle" | "listening" | "restarting" | "stopped" | "error";

export type SttErrorKind =
  | "unsupported"
  | "permission" // not-allowed / service-not-allowed (fatal)
  | "no-microphone" // no input device / audio-capture (fatal)
  | "mic-busy" // device exists but another app holds it (fatal)
  | "no-response" // the browser never started listening (fatal, watchdog)
  | "too-many-errors" // restart limit hit (fatal)
  | "transient"; // no-speech / network / aborted (auto-restart)

export interface SttError {
  kind: SttErrorKind;
  code: string;
  fatal: boolean;
}

export interface SttHandlers {
  /** Interim text (teacher screen only, never published). */
  onPartial?: (text: string) => void;
  onFinal: (text: string) => void;
  /** Picks the best of the recognizer's guesses for one sentence (first = its favorite). */
  chooseFinal?: (alternatives: string[]) => string;
  onStatus?: (status: SttStatus) => void;
  onError?: (error: SttError) => void;
}

export interface SttProvider {
  readonly name: string;
  isSupported(): boolean;
  start(handlers: SttHandlers): void;
  stop(): void;
}

/** Drops a final identical to the previous one (Android repeats finals). */
export function createFinalDeduper() {
  let last = "";
  return (text: string): string | null => {
    const clean = text.trim().replace(/\s+/g, " ");
    if (!clean) return null;
    const key = clean.toLowerCase();
    if (key === last) return null;
    last = key;
    return clean;
  };
}
