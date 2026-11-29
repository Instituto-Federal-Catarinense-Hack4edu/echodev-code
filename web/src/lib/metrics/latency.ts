/**
 * How long each step of the live caption takes, measured only on the teacher's computer.
 * Rows hold times and counts: never the text, the audio or anything about students.
 */

export interface LatencyRow {
  seq: number;
  /** Wall clock when the sentence was finished (ms since epoch). */
  at: number;
  source: string;
  words: number;
  terms: number;
  /** First partial text -> final text (includes the time spent speaking). */
  speaking: number | null;
  /** Last change of the partial text -> final text: the recognizer deciding it is over. */
  recognizer: number | null;
  /** Waiting for earlier sentences. */
  queue: number;
  corrector: number;
  /** null when translation is off or failed. */
  translation: number | null;
  /** Firestore write; null when it failed or there is no database (demo). */
  save: number | null;
  /** Write started -> the same sentence back through a live listener, like a student's. */
  delivery: number | null;
  /** Final text -> sentence back through the live listener. */
  total: number | null;
  /** End of speech -> student: last recognized word until the sentence arrives. */
  spoken: number | null;
  /** Start of speech -> student: first recognized word until the sentence arrives. */
  fromStart: number | null;
}

export const METRICS = [
  "speaking",
  "recognizer",
  "queue",
  "corrector",
  "translation",
  "save",
  "delivery",
  "total",
  "spoken",
  "fromStart",
] as const;
export type Metric = (typeof METRICS)[number];

export interface Stats {
  n: number;
  median: number;
  mean: number;
  p95: number;
  min: number;
  max: number;
}

export function stats(values: number[]): Stats | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return {
    n: s.length,
    median: s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2,
    mean: s.reduce((a, b) => a + b, 0) / s.length,
    p95: s[Math.ceil(s.length * 0.95) - 1], // nearest rank
    min: s[0],
    max: s[s.length - 1],
  };
}

/** Real speech only when there is any: the scripted demo would distort the numbers. */
export function measuredRows(rows: readonly LatencyRow[]): readonly LatencyRow[] {
  const real = rows.filter((r) => r.source !== "fake");
  return real.length ? real : rows;
}

export function summarize(rows: readonly LatencyRow[]): Record<Metric, Stats | null> {
  const used = measuredRows(rows);
  return Object.fromEntries(
    METRICS.map((m) => [m, stats(used.map((r) => r[m]).filter((v): v is number => typeof v === "number"))]),
  ) as Record<Metric, Stats | null>;
}

/** Times the recognizer from the partial texts of one sentence to its final text. */
export function createSpeechClock() {
  let first: number | null = null;
  let last: number | null = null;
  let text = "";
  const reset = () => {
    first = last = null;
    text = "";
  };
  return {
    reset,
    partial(value: string, at: number) {
      if (!value || value === text) return; // the recognizer clears the partial at the end
      text = value;
      first ??= at;
      last = at;
    },
    final(at: number): { speaking: number | null; recognizer: number | null } {
      const out = {
        speaking: first === null ? null : at - first,
        recognizer: last === null ? null : at - last,
      };
      reset();
      return out;
    },
  };
}

export interface LatencyData {
  rows: LatencyRow[];
  /** "End lesson" request: summary, quiz and glossary written by the AI. */
  aiMs: number | null;
}

const MAX_ROWS = 3000;
const storageKey = (lessonId: string) => `echodev:latency:${lessonId}`;

export function loadLatency(lessonId: string): LatencyData {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(lessonId)) ?? "null") as LatencyData | null;
    if (raw && Array.isArray(raw.rows)) return { rows: raw.rows, aiMs: raw.aiMs ?? null };
  } catch {
    /* storage blocked or corrupted: measure from zero */
  }
  return { rows: [], aiMs: null };
}

/** One lesson's measurements; kept in this browser so a reload or the dashboard sees them. */
export class LatencyLog {
  private data: LatencyData;
  private listeners = new Set<() => void>();
  /** Sentences of this page load waiting for their live echo, and echoes that came first. */
  private waiting = new Map<number, { writeAt: number; finalAt: number }>();
  private echoes = new Map<number, number>();

  constructor(private readonly lessonId: string) {
    this.data = loadLatency(lessonId);
  }

  /** New object on every change (useSyncExternalStore). */
  snapshot = (): LatencyData => this.data;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  add(row: Omit<LatencyRow, "delivery" | "total" | "spoken" | "fromStart">, clock: { writeAt: number; finalAt: number }): void {
    const full: LatencyRow = { ...row, delivery: null, total: null, spoken: null, fromStart: null };
    const rows = [...this.data.rows.filter((r) => r.seq !== row.seq), full].slice(-MAX_ROWS);
    this.set({ ...this.data, rows });
    if (row.save === null) return; // a failed write never comes back through the listener
    this.waiting.set(row.seq, clock);
    const echo = this.echoes.get(row.seq);
    if (echo !== undefined) this.echo(row.seq, echo);
  }

  /** The sentence arrived through the live listener (maybe before the write is confirmed). */
  echo(seq: number, at: number): void {
    const w = this.waiting.get(seq);
    if (!w) {
      this.echoes.set(seq, at);
      return;
    }
    this.waiting.delete(seq);
    this.echoes.delete(seq);
    const total = at - w.finalAt;
    const rows = this.data.rows.map((r) =>
      r.seq === seq
        ? {
            ...r,
            delivery: at - w.writeAt,
            total,
            spoken: r.recognizer === null ? null : r.recognizer + total,
            fromStart: r.speaking === null ? null : r.speaking + total,
          }
        : r,
    );
    this.set({ ...this.data, rows });
  }

  setAi(ms: number): void {
    this.set({ ...this.data, aiMs: ms });
  }

  private set(data: LatencyData): void {
    this.data = data;
    try {
      localStorage.setItem(storageKey(this.lessonId), JSON.stringify(data));
    } catch {
      /* storage full or blocked: still shown while the page is open */
    }
    for (const fn of this.listeners) fn();
  }
}

/** One decimal under 10 ms (the corrector takes less than 1 ms), with the Brazilian comma. */
const cell = (v: number | null | undefined) =>
  v === null || v === undefined ? "" : v < 10 ? String(Math.round(v * 10) / 10).replace(".", ",") : String(Math.round(v));

export interface CsvLabels {
  metrics: Record<Metric, string>;
  stats: Record<keyof Stats, string>;
  summary: string;
  sentences: string;
  step: string;
  ai: string;
  seq: string;
  time: string;
  source: string;
  words: string;
  terms: string;
  sourceName: (source: string) => string;
}

/** Summary and then one line per sentence, ready for Excel in Portuguese (";" and BOM). */
export function latencyCsv(data: LatencyData, l: CsvLabels): string {
  const sum = summarize(data.rows);
  const keys = ["n", "median", "mean", "p95", "min", "max"] as const;
  const lines: string[][] = [
    [l.summary],
    [l.step, ...keys.map((k) => l.stats[k])],
    ...METRICS.map((m) => [l.metrics[m], ...keys.map((k) => cell(sum[m]?.[k] ?? null))]),
    [l.ai, cell(data.aiMs)],
    [],
    [l.sentences],
    [l.seq, l.time, l.source, l.words, l.terms, ...METRICS.map((m) => l.metrics[m])],
    ...data.rows.map((r) => [
      String(r.seq),
      new Date(r.at).toLocaleTimeString("pt-BR"),
      l.sourceName(r.source),
      String(r.words),
      String(r.terms),
      ...METRICS.map((m) => cell(r[m])),
    ]),
  ];
  return "﻿" + lines.map((c) => c.join(";")).join("\r\n") + "\r\n";
}
