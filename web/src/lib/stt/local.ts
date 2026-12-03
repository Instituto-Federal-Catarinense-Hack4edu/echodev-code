/**
 * Chrome's on-device recognition (desktop, pt-BR pack). It is the only mode in which Chrome
 * accepts a list of likely words (contextual biasing, `SpeechRecognition.phrases`). Off by
 * default: its accuracy in Portuguese has to be compared with the usual online recognition.
 */

export interface Phrase {
  phrase: string;
  boost: number;
}

export type LocalAvailability = "unsupported" | "unavailable" | "downloadable" | "downloading" | "available";

interface LocalApi {
  available?(o: { langs: string[]; processLocally: boolean }): Promise<string>;
  install?(o: { langs: string[]; processLocally: boolean }): Promise<boolean>;
}

const OPTIONS = { langs: ["pt-BR"], processLocally: true };

function localApi(): LocalApi | null {
  const w = globalThis as { SpeechRecognition?: LocalApi; webkitSpeechRecognition?: LocalApi };
  const api = w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
  // Without phrases this mode brings nothing here.
  return api?.available && api.install && "SpeechRecognitionPhrase" in globalThis ? api : null;
}

export async function localAvailability(): Promise<LocalAvailability> {
  const api = localApi();
  if (!api) return "unsupported";
  try {
    return (await api.available!(OPTIONS)) as LocalAvailability;
  } catch {
    return "unsupported";
  }
}

/** Downloads the pt-BR pack when needed (call it from a click). */
export async function installLocal(): Promise<boolean> {
  try {
    return (await localApi()?.install!(OPTIONS)) ?? false;
  } catch {
    return false;
  }
}

/** Foreign jargon is what the recognizer misses, so it is pushed harder than Portuguese words. */
export function biasPhrases(terms: { canonical: string; fuzzy?: boolean }[]): Phrase[] {
  return terms.map((t) => ({ phrase: t.canonical, boost: t.fuzzy === false ? 1 : 4 }));
}

/** Turns on the on-device mode for one recognizer; false when the browser refuses. */
export function applyLocal(rec: SpeechRecognition, phrases: Phrase[]): boolean {
  const Ctor = (globalThis as { SpeechRecognitionPhrase?: new (p: string, b: number) => unknown })
    .SpeechRecognitionPhrase;
  if (!Ctor) return false;
  try {
    rec.processLocally = true;
    (rec as unknown as { phrases: unknown[] }).phrases = phrases.map((p) => new Ctor(p.phrase, p.boost));
    return true;
  } catch {
    rec.processLocally = false;
    return false;
  }
}
