"use client";

import { useEffect, useState } from "react";
import { AudioLines } from "lucide-react";
import { SectionTitle } from "@/components/page-header";
import { Spinner } from "@/components/states";
import { installLocal, localAvailability, type LocalAvailability } from "@/lib/stt/local";
import { t } from "@/lib/i18n/pt-BR";
import { cn } from "@/lib/utils";

export type Recognizer = "gemini" | "chrome" | "chrome-local";

const STORAGE_KEY = "echodev:recognizer";

/** The teacher's last choice on this computer (Gemini when available). */
export function savedRecognizer(geminiAvailable: boolean): Recognizer {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch {
    /* storage blocked */
  }
  if (saved === "chrome" || saved === "chrome-local") return saved;
  return geminiAvailable ? "gemini" : "chrome";
}

function save(r: Recognizer) {
  try {
    localStorage.setItem(STORAGE_KEY, r);
  } catch {
    /* storage blocked: the choice lasts for this page */
  }
}

interface Props {
  value: Recognizer;
  onChange: (r: Recognizer) => void;
  geminiAvailable: boolean;
  /** Locked while listening: switching recognizers mid-sentence would lose speech. */
  disabled: boolean;
  /** The chosen recognizer failed and Chrome took over. */
  fellBack: Recognizer | null;
}

export function RecognizerChoice({ value, onChange, geminiAvailable, disabled, fellBack }: Props) {
  const [local, setLocal] = useState<LocalAvailability | null>(null);
  const [installing, setInstalling] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void localAvailability().then((s) => {
      if (!cancelled) setLocal(s);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const localUsable = local !== null && local !== "unsupported" && local !== "unavailable";
  const all: { id: Recognizer; label: string; hint: string; show: boolean }[] = [
    { id: "gemini", ...t.teacher.recognizer.gemini, show: geminiAvailable },
    { id: "chrome", ...t.teacher.recognizer.chrome, show: true },
    { id: "chrome-local", ...t.teacher.recognizer.local, show: localUsable },
  ];
  const options = all.filter((o) => o.show);

  async function choose(r: Recognizer) {
    setFailed(false);
    if (r === "chrome-local" && local !== "available") {
      setInstalling(true);
      const ok = await installLocal();
      setInstalling(false);
      if (!ok) {
        setFailed(true);
        return;
      }
      setLocal("available");
    }
    save(r);
    onChange(r);
  }

  const notice = installing
    ? t.teacher.recognizer.installing
    : failed
      ? t.teacher.recognizer.installFailed
      : fellBack
        ? t.teacher.recognizer.fellBack
        : null;

  return (
    <section className="surface space-y-3 p-5" aria-labelledby="recognizer-title">
      <SectionTitle icon={AudioLines} id="recognizer-title">
        {t.teacher.recognizer.title}
      </SectionTitle>
      <div role="radiogroup" aria-labelledby="recognizer-title" className="space-y-2">
        {options.map((o) => (
          <label
            key={o.id}
            className={cn(
              "flex cursor-pointer gap-3 rounded-xl border p-3 transition-colors",
              value === o.id ? "border-primary bg-primary-soft/40" : "hover:bg-muted/60",
              (disabled || installing) && "cursor-not-allowed opacity-70",
            )}
          >
            <input
              type="radio"
              name="recognizer"
              className="mt-1 size-4 shrink-0 accent-[var(--primary)]"
              checked={value === o.id}
              disabled={disabled || installing}
              onChange={() => void choose(o.id)}
            />
            <span className="min-w-0">
              <span className="block font-medium">{o.label}</span>
              <span className="block text-sm text-muted-foreground">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
      {notice && (
        <p aria-live="polite" className="flex items-center gap-2 text-sm text-warning">
          {installing && <Spinner className="size-4" />}
          {notice}
        </p>
      )}
    </section>
  );
}
