"use client";

import { useSyncExternalStore } from "react";
import { Download, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  latencyCsv,
  measuredRows,
  METRICS,
  summarize,
  type LatencyData,
  type LatencyLog,
  type LatencyRow,
} from "@/lib/metrics/latency";
import { t } from "@/lib/i18n/pt-BR";
import { cn } from "@/lib/utils";

const ms = (v: number | null | undefined) =>
  v === undefined || v === null
    ? "–"
    : v >= 10_000
      ? `${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`
      : `${v.toLocaleString("pt-BR", { maximumFractionDigits: v < 10 ? 1 : 0 })} ms`;

const NO_DATA: LatencyData = { rows: [], aiMs: null };
const noSubscribe = () => () => undefined;
const noData = () => NO_DATA;

export function useLatency(log: LatencyLog | null | undefined): LatencyData {
  return useSyncExternalStore(log?.subscribe ?? noSubscribe, log?.snapshot ?? noData, noData);
}

export function LiveLatencyPanel({ log, name }: { log: LatencyLog; name: string }) {
  return <LatencyPanel data={useLatency(log)} name={name} defaultOpen />;
}

/** Speech -> student; the scripted demo has no speech, so it counts from the ready sentence. */
const headline = (r: LatencyRow) => (r.source === "fake" ? r.total : r.spoken);

function headlineMedian(data: LatencyData): number | undefined {
  const sum = summarize(data.rows);
  const demoOnly = data.rows.every((r) => r.source === "fake");
  return (demoOnly ? sum.total : sum.spoken)?.median;
}

/** Newest sentence and lesson median, always in sight above the live sentences. */
export function LatencyStrip({ data }: { data: LatencyData }) {
  const last = data.rows.at(-1);
  if (!last) return null;
  const items = [
    { label: t.latency.strip.last, value: headline(last), strong: true },
    { label: t.latency.strip.recognizer, value: last.recognizer },
    { label: t.latency.strip.network, value: last.total },
    { label: t.latency.strip.median, value: headlineMedian(data) },
  ];
  return (
    <dl
      aria-label={t.latency.title}
      className="grid grid-cols-2 gap-x-4 gap-y-2 border-b bg-muted/40 px-5 py-3 sm:grid-cols-4"
    >
      {items.map((it) => (
        <div key={it.label}>
          <dt className="text-xs text-muted-foreground">{it.label}</dt>
          <dd className={cn("font-mono text-lg font-semibold tabular-nums", it.strong && "text-primary")}>
            {ms(it.value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Time of one sentence, next to its text. */
export function SentenceLatency({ row }: { row: LatencyRow | undefined }) {
  if (!row) return null;
  return (
    <span className="mt-1.5 ml-auto h-fit shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.7rem] whitespace-nowrap text-muted-foreground tabular-nums">
      <span className="sr-only">{t.latency.strip.sentence}: </span>
      {ms(headline(row))}
    </span>
  );
}

/** Times of the lesson, for the team's notes. */
export function LatencyPanel(props: { data: LatencyData; name: string; defaultOpen?: boolean }) {
  const { data, name } = props;
  if (data.rows.length === 0 && data.aiMs === null) return null;
  const sum = summarize(data.rows);

  function download() {
    const url = URL.createObjectURL(new Blob([latencyCsv(data, t.latency.csv)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `echodev-tempos-${name}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <details className="surface p-5" open={props.defaultOpen}>
      <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2.5 font-semibold">
        <Timer aria-hidden className="size-5 text-muted-foreground" />
        <span className="mr-auto">{t.latency.title}</span>
        <span className="text-sm font-normal text-muted-foreground">
          {t.latency.headline(measuredRows(data.rows).length, ms(headlineMedian(data)))}
        </span>
      </summary>
      <div className="mt-4 space-y-4">
        <p className="text-sm text-muted-foreground">{t.latency.hint}</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-120 text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-2 pr-3 font-medium">{t.latency.csv.step}</th>
                {(["n", "median", "p95", "min", "max"] as const).map((k) => (
                  <th key={k} className="px-2 py-2 text-right font-medium">
                    {t.latency.columns[k]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {METRICS.map((m) => (
                <tr key={m} className="border-b last:border-0">
                  <th scope="row" className="py-2 pr-3 text-left font-normal">
                    <span className="font-medium">{t.latency.names[m]}</span>
                    <span className="block text-xs text-muted-foreground">{t.latency.what[m]}</span>
                  </th>
                  <td className="px-2 py-2 text-right tabular-nums">{sum[m]?.n ?? 0}</td>
                  {(["median", "p95", "min", "max"] as const).map((k) => (
                    <td key={k} className="px-2 py-2 text-right whitespace-nowrap tabular-nums">
                      {ms(sum[m]?.[k])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm">
          <span className="font-medium">{t.latency.ai}</span>{" "}
          <span className="tabular-nums">{data.aiMs === null ? t.latency.aiPending : ms(data.aiMs)}</span>
        </p>
        <Button variant="outline" onClick={download}>
          <Download aria-hidden />
          {t.latency.download}
        </Button>
      </div>
    </details>
  );
}
