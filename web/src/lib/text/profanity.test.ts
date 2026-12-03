import { describe, expect, it } from "vitest";
import { MASK, censor, censorOutside } from "./profanity";

describe("censor", () => {
  it("masks swear words, ignoring case and accents", () => {
    expect(censor("Porra, deu erro de novo").text).toBe(`${MASK}, deu erro de novo`);
    expect(censor("que MERDA de bug").text).toBe(`que ${MASK} de bug`);
    expect(censor("esse código é uma bosta").masked).toBe(1);
    expect(censor("Desgraçado do compilador").text).toBe(`${MASK} do compilador`);
  });

  it("masks compound forms", () => {
    expect(censor("foda-se o teste").text).toBe(`${MASK} o teste`);
    expect(censor("what the fuck").text).toBe(`what the ${MASK}`);
  });

  it("never touches words that only contain a swear word", () => {
    const clean = "o computador disputa o recurso; a abelha pica; cubo, cueca e currículo";
    expect(censor(clean)).toEqual({ text: clean, masked: 0 });
  });

  it("leaves programming terms alone", () => {
    const text = "faça o merge e o commit, depois o push";
    expect(censor(text).text).toBe(text);
  });
});

describe("censorOutside", () => {
  it("keeps a term the recognizer wrote with a bad word, and masks the rest", () => {
    const text = "o Kubernetes caiu, porra";
    const r = censorOutside(text, [{ termId: "kubernetes", start: 2, end: 12 }]);
    expect(r.text).toBe("o Kubernetes caiu, ***");
    expect(r.terms).toEqual([{ termId: "kubernetes", start: 2, end: 12 }]);
  });

  it("moves the term positions when something before it is masked", () => {
    const r = censorOutside("caralho o cluster", [{ termId: "cluster", start: 10, end: 17 }]);
    expect(r.text).toBe("*** o cluster");
    expect(r.text.slice(r.terms[0].start, r.terms[0].end)).toBe("cluster");
  });

  it("masks everything when no term was found", () => {
    expect(censorOutside("vai tomar no cu", []).text).toBe("vai tomar no ***");
  });
});
