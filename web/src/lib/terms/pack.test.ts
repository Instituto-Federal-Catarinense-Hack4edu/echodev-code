import { describe, expect, it } from "vitest";
import { normalize, pickAlternative } from "./matcher";
import { ALL_PACK_IDS, DISTRIBUTED_PACK_ID, explain, getPack, getTerm, INFRA_PACK_ID, matcherFor, termsFor } from "./pack";

const normalizeKey = (s: string) => normalize(s).replace(/[^\p{L}\p{N}]+/gu, "");

describe("programacao-geral pack", () => {
  const pack = getPack();

  it("has 40 unique terms, all pending human review", () => {
    expect(pack.terms).toHaveLength(40);
    expect(new Set(pack.terms.map((t) => t.id)).size).toBe(40);
    expect(pack.terms.every((t) => t.reviewed === false)).toBe(true);
  });

  it("has en/es short explanations for at least 15 terms", () => {
    const both = pack.terms.filter((t) => t.explanations.en?.short && t.explanations.es?.short);
    expect(both.length).toBeGreaterThanOrEqual(15);
  });

  it("figurative terms carry a literal meaning", () => {
    for (const t of pack.terms.filter((x) => x.figurative)) expect(t.literalMeaning).toBeTruthy();
  });

  it("no spoken key points to two different terms", () => {
    const owner = new Map<string, string>();
    for (const t of pack.terms) {
      for (const phrase of [t.canonical, ...t.variants, ...(t.forms ?? [])]) {
        const key = normalize(phrase).replace(/[^\p{L}\p{N}]+/gu, "");
        const prev = owner.get(key);
        expect(prev === undefined || prev === t.id, `${phrase} in ${t.id} and ${prev}`).toBe(true);
        owner.set(key, t.id);
      }
    }
  });

  it("corrects typical pt-BR misrecognitions end to end", () => {
    const m = matcherFor();
    const r = m.match("Agora faça o comiti e abra um pul rikuesti no guit hub.");
    expect(r.text).toBe("Agora faça o commit e abra um pull request no GitHub.");
    expect(r.terms.map((s) => s.termId)).toEqual(["commit", "pull-request", "github"]);
  });

  it("approximate-matches unseen misspellings of technical terms", () => {
    const m = matcherFor();
    const cases: [string, string][] = [
      ["faça o comitti agora", "faça o commit agora"],
      ["depois o merje na principal", "depois o merge na principal"],
      ["abre o javascrip", "abre o JavaScript"],
      ["esse framewok é bom", "esse framework é bom"],
      ["usa o use efecti", "usa o useEffect"],
      ["vou fazer o diplóy", "vou fazer o deploy"],
    ];
    for (const [input, expected] of cases) expect(m.match(input).text).toBe(expected);
  });

  it("never approximate-matches common Portuguese words", () => {
    const m = matcherFor();
    const words = [
      "branco", "branca", "turma", "professor", "projeto", "arquivo", "pasta", "mensagem",
      "principal", "valor", "aluno", "exemplo", "código", "depois", "primeiro", "mudanças",
      "comando", "computador", "programa", "dados", "lista", "número", "texto", "página",
      "servidor", "teste", "problema", "estrutura", "resultado", "condição", "verdade",
      "falso", "pergunta", "resposta", "comida", "retorno", "objetivo", "clássico",
      "métrica", "biblioteca", "repositórios", "parâmetros", "algoritmos", "funções",
      "variáveis", "objetos", "métodos", "classes", "string", "strings", "comentário",
      "consola", "consolo", "debate", "débito", "reage", "reação", "arroba", "merece",
      "brincar", "brinco", "bulir", "boleto", "calendário", "deplorar", "dedução",
      "framboesa", "javali", "juntos", "jasmim", "react", "reto", "undo", "comitês",
    ];
    for (const w of words) {
      const r = m.match(w);
      // Exact terms (string, biblioteca, react...) are fine; nothing else may change.
      if (r.terms.length) expect(r.text.toLowerCase(), w).toBe(r.text.toLowerCase());
      expect(r.text, w).toBe(r.terms.length ? r.text : w);
    }
    const changed = words.filter((w) => {
      const r = m.match(w);
      return r.text !== w && normalizeKey(r.text) !== normalizeKey(w);
    });
    expect(changed).toEqual([]);
  });

  it("turns the way Chrome writes commit in Portuguese into commit", () => {
    const m = matcherFor();
    expect(m.match("eu faço um comitê com uma mensagem curta").text).toBe("eu faço um commit com uma mensagem curta");
    expect(m.match("faça o commit e o push").text).toBe("faça o commit e o push");
    expect(m.match("eu faço um convite com uma mensagem curta").text).toBe("eu faço um commit com uma mensagem curta");
  });

  it("ignores unknown pack ids instead of crashing", () => {
    expect(termsFor(["nao-existe"])).toEqual(termsFor());
    expect(termsFor(["nao-existe", "programacao-geral"])).toHaveLength(40);
  });

  it("falls back to Portuguese when a language is missing", () => {
    const html = getTerm("html")!;
    expect(explain(html, "curta", "en").fellBack).toBe(true);
    const commit = getTerm("commit")!;
    const r = explain(commit, "curta", "es");
    expect(r.fellBack).toBe(false);
    expect(r.lang).toBe("es");
    expect(explain(commit, "passos", "en").lang).toBe("pt");
  });
});

describe("words written by sound", () => {
  const m = matcherFor();

  it("Kubernetes in the ways a Portuguese recognizer may write it", () => {
    const heard = [
      "kubernets", "cubernetes", "cubernetis", "cuber netes", "kuber nets", "cúber nétes", "cuberneti",
      "kubernetz", "cubernetos", "koubernetes", "cubo netes", "cabernet", "uber nets", "K8s",
    ];
    for (const h of heard) expect(m.match(`o ${h} reinicia o container`).text, h).toBe("o Kubernetes reinicia o container");
  });

  it("other split or misspelled foreign terms not in the variant lists", () => {
    const cases: [string, string][] = [
      ["tchec point", "checkpoint"], ["blok tchein", "blockchain"], ["mult caste", "multicast"],
      ["zoo kiper", "ZooKeeper"], ["feilouver", "failover"], ["taim istamp", "timestamp"],
      ["peer tu pier", "peer-to-peer"], ["déd lóque", "deadlock"],
    ];
    for (const [heard, term] of cases) expect(m.match(heard).text, heard).toBe(term);
  });

  it("never rejoins or rewrites everyday speech", () => {
    const phrases = [
      "só que te digo uma coisa", "com isso a gente começa", "ele comete um erro", "o comício foi ontem",
      "a gente fala e ouve", "vamos ver a arte bem feita", "o que eles têm", "isso serve para eles",
      "uma tarde dessas", "o bloco de notas", "cobertas e cobertores", "o governo e os governantes",
      "o cabelo dela", "a caneta azul", "uma caixa virtual", "o mapa reduzido", "o tempo estimado",
      "a rede de computadores", "o ponto de ônibus", "a porta de entrada", "o disco rígido", "a placa de vídeo",
      "o coelho e a raposa", "o rádio toca", "uma vez por semana", "o aluno entregou o trabalho",
      "vocês lembram da última aula", "isso cai na prova", "o próximo exercício", "a próxima semana",
      "o pacote se perdeu", "a máquina caiu", "o relógio atrasou", "quem manda a mensagem", "quem recebe confirma",
    ];
    for (const p of phrases) expect(m.match(p).text, p).toBe(p);
  });

  it("fixes what Chrome really wrote in the tests of 02/12/2026", () => {
    const real: [string, string][] = [
      ["o n jeans faz o balanceamento de carga", "o NGINX faz o balanceamento de carga"],
      ["o ng1 faz o balanceamento", "o NGINX faz o balanceamento"],
      ["o n jinx faz o balanceamento", "o NGINX faz o balanceamento"],
      ["cada nó manda um hard bit a cada dois segundos", "cada nó manda um heartbeat a cada dois segundos"],
      ["cada nó manda um Heart Beach a cada", "cada nó manda um heartbeat a cada"],
      ["o zucker ajuda na eleição de líder", "o ZooKeeper ajuda na eleição de líder"],
      ["o zooker ajuda", "o ZooKeeper ajuda"],
      ["o relógio de Lan porte ordena", "o relógio de Lamport ordena"],
      ["o relógio de Laporte ordena", "o relógio de Lamport ordena"],
      ["sem usar times tem", "sem usar timestamp"],
      ["sem usar time sempre", "sem usar timestamp"],
      ["no Pearl to Beer cada computador", "no peer-to-peer cada computador"],
      ["no piercing Pier cada computador", "no peer-to-peer cada computador"],
      ["o modelo pubg subscript", "o modelo publish-subscribe"],
      ["o modelo publit subscribe", "o modelo publish-subscribe"],
      ["o sistema salvam jackpoint", "o sistema salvam checkpoint"],
      ["no RCP o cliente", "no RPC o cliente"],
      ["duas dreads esperando", "duas thread esperando"],
      ["o feio over usa a réplica", "o failover usa a réplica"],
      ["o cu bernet reinicia", "o Kubernetes reinicia"],
      ["o cu bernese reinicia", "o Kubernetes reinicia"],
    ];
    for (const [heard, fixed] of real) expect(m.match(heard).text, heard).toBe(fixed);
  });

  it("takes the recognizer's guess with more dictionary terms, else its favorite", () => {
    expect(pickAlternative(m, ["o cabaré usa pode", "o kubernetes usa pods"])).toBe("o kubernetes usa pods");
    expect(pickAlternative(m, ["bom dia turma", "bom dia turba"])).toBe("bom dia turma");
    expect(pickAlternative(m, ["o middleware esconde a rede toda", "middleware cluster"])).toBe(
      "o middleware esconde a rede toda",
    );
    expect(pickAlternative(m, [])).toBe("");
  });
});

describe.each([DISTRIBUTED_PACK_ID, INFRA_PACK_ID])("%s pack", (id) => {
  const pack = getPack(id);
  const all = termsFor(ALL_PACK_IDS);
  const m = matcherFor();

  it("is complete in Portuguese and Spanish, all pending human review", () => {
    for (const t of pack.terms) {
      expect(t.reviewed, t.id).toBe(false);
      for (const lang of ["pt", "es"] as const) {
        for (const depth of ["curta", "exemplo", "passos"] as const) {
          expect(explain(t, depth, lang).fellBack, `${t.id} ${depth} ${lang}`).toBe(false);
        }
      }
      expect(t.explanations.es?.names?.length, t.id).toBeGreaterThan(0);
      if (t.figurative) expect(t.literalMeaning, t.id).toBeTruthy();
    }
  });

  it("ids and spoken keys are unique across every pack", () => {
    expect(new Set(all.map((t) => t.id)).size).toBe(all.length);
    const owner = new Map<string, string>();
    for (const t of all) {
      for (const phrase of [t.canonical, ...t.variants, ...(t.forms ?? [])]) {
        const key = normalizeKey(phrase);
        const prev = owner.get(key);
        expect(prev === undefined || prev === t.id, `${phrase} in ${t.id} and ${prev}`).toBe(true);
        owner.set(key, t.id);
      }
    }
  });

  it("finds every spoken form of every term", () => {
    for (const t of pack.terms) {
      for (const phrase of [t.canonical, ...t.variants, ...(t.forms ?? [])]) {
        const r = m.match(`hoje vamos ver ${phrase} com calma`);
        expect(r.terms.map((s) => s.termId), phrase).toEqual([t.id]);
      }
    }
  });

  it("corrects likely misrecognitions and keeps the longest term", () => {
    const cases: [string, string, string[]][] = [
      ["o midleware esconde a rede", "o middleware esconde a rede", ["middleware"]],
      ["o midway esconde a rede", "o middleware esconde a rede", ["middleware"]], // real test, 29/11
      ["cada tred no claster", "cada thread no cluster", ["thread", "cluster"]],
      ["deu ded lock", "deu deadlock", ["deadlock"]],
      ["consistência eventual", "consistência eventual", ["consistencia-eventual"]],
      ["commit em duas fases", "commit em duas fases", ["comprometimento-distribuido"]],
      ["uma chamada de procedimento remoto", "uma chamada de procedimento remoto", ["rpc"]],
    ];
    for (const [input, text, ids] of cases) {
      const r = m.match(input);
      expect(r.text).toBe(text);
      expect(r.terms.map((s) => s.termId)).toEqual(ids);
    }
  });

  it("never rewrites ordinary words of a distributed-systems class", () => {
    const words = [
      "trade", "treta", "tarde", "três", "rede", "redes", "modelo", "camada", "mensagens", "coordenador",
      "cliente", "servidor", "servidores", "recurso", "recursos", "evento", "eventos", "sucesso", "soquete",
      "soco", "social", "clausura", "clássico", "clara", "custo", "claustro", "mestre", "medida", "médio",
      "multa", "multiplica", "múltiplo", "multidão", "chega", "cheque", "checar", "checagem", "dedo",
      "astro", "astronauta", "pública", "publicar", "público", "piada", "peça", "ponto", "pontos",
      "revisão", "prova", "seminário", "trabalho", "falha", "falhas", "líder", "fila", "cópia", "nome", "nomes",
      "segurança", "chave", "cálculo", "tempo", "horário", "disponível", "arquitetura", "software", "hardware",
    ];
    const changed = words.filter((w) => {
      const r = m.match(w);
      return r.text !== w;
    });
    expect(changed).toEqual([]);
  });
});
