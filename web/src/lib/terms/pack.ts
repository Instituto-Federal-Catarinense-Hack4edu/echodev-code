import rawInfra from "@/content/packs/nuvem-e-infraestrutura.json";
import rawPack from "@/content/packs/programacao-geral.json";
import rawDistributed from "@/content/packs/sistemas-distribuidos.json";
import { createMatcher, type Matcher } from "./matcher";
import { PackSchema, type Depth, type Lang, type Pack, type Term } from "./schemas";

export const DEFAULT_PACK_ID = "programacao-geral";
export const DISTRIBUTED_PACK_ID = "sistemas-distribuidos";
export const INFRA_PACK_ID = "nuvem-e-infraestrutura";

const packs: Record<string, Pack> = {
  [DEFAULT_PACK_ID]: PackSchema.parse(rawPack),
  [DISTRIBUTED_PACK_ID]: PackSchema.parse(rawDistributed),
  [INFRA_PACK_ID]: PackSchema.parse(rawInfra),
};

/** Every versioned pack: what new lessons use, and the default when no pack is given. */
export const ALL_PACK_IDS = Object.keys(packs);

export function getPack(id: string = DEFAULT_PACK_ID): Pack {
  const p = packs[id];
  if (!p) throw new Error(`Unknown pack: ${id}`);
  return p;
}

/**
 * Terms approved from AI glossaries (Firestore `glossaryTerms`), added at runtime on top of the
 * versioned packs. They count for every pack: the dictionary grows for all lessons.
 */
const extraIndex = new Map<string, Term>();
let extraVersion = 0;

export function registerTerms(terms: Term[]): void {
  let changed = false;
  for (const term of terms) {
    if (termIndex.has(term.id)) continue; // a pack term always wins
    extraIndex.set(term.id, term);
    changed = true;
  }
  if (changed) extraVersion++;
}

/** Changes whenever registered terms change (to rebuild cached matchers). */
export function dictionaryVersion(): number {
  return extraVersion;
}

/** Terms of the given packs plus the registered ones; unknown pack ids are ignored. */
export function termsFor(packIds: string[] = ALL_PACK_IDS): Term[] {
  const known = packIds.filter((id) => id in packs);
  const base = (known.length ? known : ALL_PACK_IDS).flatMap((id) => getPack(id).terms);
  return [...base, ...extraIndex.values()];
}

const termIndex = new Map<string, Term>();
for (const p of Object.values(packs)) for (const t of p.terms) termIndex.set(t.id, t);

export function getTerm(id: string): Term | undefined {
  return termIndex.get(id) ?? extraIndex.get(id);
}

/** Canonical names the dictionary already explains: the AI glossary skips them. */
export function knownTermNames(packIds?: string[]): string[] {
  return termsFor(packIds).map((t) => t.canonical);
}

export function matcherFor(packIds: string[] = ALL_PACK_IDS): Matcher {
  return createMatcher(termsFor(packIds));
}

export interface ResolvedExplanation {
  lang: Lang;
  /** True when the requested language/depth was missing and Portuguese was used. */
  fellBack: boolean;
  text: string | string[];
  /** Only for the example depth: what the example shows, in plain words. */
  note?: string;
}

export function literalMeaning(term: Term, lang: Lang): string | undefined {
  if (!term.figurative) return undefined;
  return (lang !== "pt" ? term.explanations[lang]?.literal : undefined) ?? term.literalMeaning;
}

export function explain(term: Term, depth: Depth, lang: Lang): ResolvedExplanation {
  const key = depth === "curta" ? "short" : depth === "exemplo" ? "example" : "steps";
  const wanted = term.explanations[lang];
  const value = wanted?.[key];
  if (value !== undefined) {
    const note = key === "example" ? wanted?.exampleNote : undefined;
    return { lang, fellBack: false, text: value, ...(note ? { note } : {}) };
  }
  const pt = term.explanations.pt;
  const note = key === "example" ? pt.exampleNote : undefined;
  return { lang: "pt", fellBack: lang !== "pt", text: pt[key], ...(note ? { note } : {}) };
}
