"use client";

import { useEffect, useState } from "react";
import { Cpu } from "lucide-react";
import { SectionTitle } from "@/components/page-header";
import { Spinner } from "@/components/states";
import { installLocal, localAvailability, type LocalAvailability } from "@/lib/stt/local";
import { t } from "@/lib/i18n/pt-BR";

interface Props {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
  /** Locked while listening: switching recognizers mid-sentence would lose speech. */
  disabled: boolean;
  fellBack: boolean;
}

/** Experimental: recognition on this computer, with the dictionary as likely words. */
export function LocalRecognition({ enabled, onChange, disabled, fellBack }: Props) {
  const [state, setState] = useState<LocalAvailability | null>(null);
  const [installing, setInstalling] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void localAvailability().then((s) => {
      if (!cancelled) setState(s);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state === null || state === "unsupported" || state === "unavailable") return null;

  async function toggle(on: boolean) {
    setFailed(false);
    if (!on || state === "available") return onChange(on);
    setInstalling(true);
    const ok = await installLocal();
    setInstalling(false);
    if (ok) setState("available");
    else setFailed(true);
    onChange(ok);
  }

  return (
    <section className="surface space-y-3 p-5" aria-labelledby="local-title">
      <SectionTitle icon={Cpu} id="local-title">
        {t.teacher.local.title}
      </SectionTitle>
      <p className="text-sm text-muted-foreground">{t.teacher.local.hint}</p>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 font-medium">
        <input
          type="checkbox"
          className="size-5 accent-[var(--primary)]"
          checked={enabled}
          disabled={disabled || installing}
          onChange={(e) => void toggle(e.target.checked)}
        />
        {t.teacher.local.use}
        {installing && <Spinner className="size-4" />}
      </label>
      <p aria-live="polite" className="text-sm empty:hidden">
        {installing ? t.teacher.local.installing : failed ? t.teacher.local.failed : fellBack ? t.teacher.local.fellBack : ""}
      </p>
    </section>
  );
}
