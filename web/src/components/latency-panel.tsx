"use client";

import { useSyncExternalStore } from "react";
import { Download, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { latencyCsv, measuredRows, METRICS, summarize, type LatencyData, type LatencyLog } from "@/lib/metrics/latency";
import { t } from "@/lib/i18n/pt-BR";

const ms = (v: number | undefined) =>
  v === undefined
    ? "–"
    : v >= 10_000
      ? `${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`
      : `${v.toLocaleString("pt-BR", { maximumFractionDigits: v < 10 ? 1 : 0 })} ms`;

export function LiveLatencyPanel({ log, name }: { log: LatencyLog; name: string }) {
  const data = useSyncExternalStore(log.subscribe, log.snapshot, log.snapshot);
  return <LatencyPanel data={data} name={name} />;
}

/** Times of the lesson, for the team's notes. Collapsed, so it never gets in the way of the class. */
export function LatencyPanel({ data, name }: { data: LatencyData; name: string }) {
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
    <details className="surface p-5">
      <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2.5 font-semibold">
        <Timer aria-hidden className="size-5 text-muted-foreground" />
        <span className="mr-auto">{t.latency.title}</span>
        <span className="text-sm font-normal text-muted-foreground">
          {t.latency.headline(measuredRows(data.rows).length, ms(sum.total?.median))}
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
