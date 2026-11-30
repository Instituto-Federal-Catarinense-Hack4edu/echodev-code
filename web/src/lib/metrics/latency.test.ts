import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "@/lib/i18n/pt-BR";
import { createSpeechClock, latencyCsv, LatencyLog, loadLatency, measuredRows, stats, summarize } from "./latency";

const row = (seq: number, over = {}) => ({
  seq,
  at: 0,
  source: "webspeech",
  words: 5,
  terms: 1,
  speaking: 2000,
  recognizer: 300,
  queue: 0,
  corrector: 2,
  translation: null,
  save: 100,
  ...over,
});

beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("stats", () => {
  it("computes median, mean and p95", () => {
    expect(stats([])).toBeNull();
    expect(stats([5])).toEqual({ n: 1, median: 5, mean: 5, p95: 5, min: 5, max: 5 });
    expect(stats([4, 1, 3, 2])).toEqual({ n: 4, median: 2.5, mean: 2.5, p95: 4, min: 1, max: 4 });
    expect(stats(Array.from({ length: 100 }, (_, i) => i + 1))?.p95).toBe(95);
  });
});

describe("createSpeechClock", () => {
  it("measures from the first and from the last new partial", () => {
    const c = createSpeechClock();
    c.partial("o", 1000);
    c.partial("o cluster", 1500);
    c.partial("o cluster", 1700); // unchanged: not new speech
    c.partial("", 1800);
    expect(c.final(1900)).toEqual({ speaking: 900, recognizer: 400 });
    expect(c.final(2000)).toEqual({ speaking: null, recognizer: null });
  });
});

describe("LatencyLog", () => {
  it("matches the echo before or after the write is confirmed", () => {
    const log = new LatencyLog("a");
    log.add(row(1), { writeAt: 1000, finalAt: 900 });
    log.echo(1, 1250);
    log.echo(2, 2300);
    log.add(row(2), { writeAt: 2000, finalAt: 1990 });
    expect(log.snapshot().rows.map((r) => [r.delivery, r.total])).toEqual([
      [250, 350],
      [300, 310],
    ]);
    // 300 ms for the recognizer to close it, 2000 ms since the first word.
    expect(log.snapshot().rows.map((r) => [r.spoken, r.fromStart])).toEqual([
      [650, 2350],
      [610, 2310],
    ]);
    log.echo(1, 9999); // a repeated echo changes nothing
    expect(log.snapshot().rows[0].delivery).toBe(250);
  });

  it("keeps a failed write without delivery and survives a reload", () => {
    const log = new LatencyLog("b");
    log.add(row(1, { save: null }), { writeAt: 1, finalAt: 1 });
    log.setAi(8000);
    expect(loadLatency("b")).toEqual(log.snapshot());
    expect(new LatencyLog("b").snapshot().rows[0].total).toBeNull();
    expect(loadLatency("other").rows).toEqual([]);
  });

  it("works when storage is blocked", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    const log = new LatencyLog("c");
    log.add(row(1), { writeAt: 1, finalAt: 1 });
    expect(log.snapshot().rows).toHaveLength(1);
  });
});

describe("summary and CSV", () => {
  it("leaves the scripted demo out when there is real speech", () => {
    const log = new LatencyLog("d");
    log.add(row(1, { source: "fake", save: 9000 }), { writeAt: 0, finalAt: 0 });
    log.add(row(2), { writeAt: 0, finalAt: 0 });
    expect(measuredRows(log.snapshot().rows).map((r) => r.seq)).toEqual([2]);
    expect(summarize(log.snapshot().rows).save?.max).toBe(100);
    expect(summarize(log.snapshot().rows).translation).toBeNull();
  });

  it("writes the summary and one line per sentence", () => {
    const log = new LatencyLog("e");
    log.add(row(1), { writeAt: 1000, finalAt: 900 });
    log.echo(1, 1250.4);
    const csv = latencyCsv(log.snapshot(), t.latency.csv);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain(`${t.latency.csv.metrics.total};1;350;350;350;350;350`);
    expect(csv.trimEnd().split("\r\n").at(-1)).toMatch(/^1;.*;5;1;2000;300;0;2;;100;250;350;650;2350$/);
  });
});
