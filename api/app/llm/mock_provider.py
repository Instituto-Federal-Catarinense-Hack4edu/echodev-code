"""Fixed, coherent output so the whole flow works without an API key (LLM_PROVIDER=mock)."""

import json
from typing import Any

MOCK_MATERIALS: dict[str, Any] = {
    "resumo": {
        "titulo": "Revisão de sistemas distribuídos",
        "topicos": [
            "Um sistema distribuído reúne computadores independentes que parecem um só.",
            "O middleware fica entre o aplicativo e o sistema operacional de cada máquina.",
            "No RPC, uma máquina chama uma função de outra como se fosse local.",
            "O relógio de Lamport ordena os eventos, e a exclusão mútua protege um recurso.",
            "Replicação guarda cópias dos dados; tolerância a falhas mantém o serviço no ar.",
        ],
        "termos_chave": [
            "sistema distribuído",
            "middleware",
            "RPC",
            "exclusão mútua",
            "replicação",
            "tolerância a falhas",
        ],
    },
    "quiz": [
        {
            "pergunta": "O que é um sistema distribuído?",
            "tipo": "conceito",
            "codigo": None,
            "opcoes": [
                "Computadores independentes que parecem um só para o usuário",
                "Um único computador com dois monitores",
                "Um programa que só roda sem internet",
                "Uma linguagem de programação",
            ],
            "correta": 0,
            "explicacao": "Na aula: um conjunto de computadores que para o usuário parece um só.",
        },
        {
            "pergunta": "Onde fica o middleware?",
            "tipo": "conceito",
            "codigo": None,
            "opcoes": [
                "Dentro do monitor",
                "Entre o aplicativo e o sistema operacional",
                "Somente no celular do usuário",
                "Entre o teclado e o mouse",
            ],
            "correta": 1,
            "explicacao": "O middleware é a camada entre o aplicativo e o sistema operacional.",
        },
        {
            "pergunta": "Se somar for um procedimento remoto (RPC), onde a conta é feita?",
            "tipo": "codigo",
            "codigo": "resultado = servidor.somar(2, 3)",
            "opcoes": [
                "No navegador do cliente",
                "Em nenhum lugar: o código não roda",
                "Na máquina do servidor, que devolve 5",
                "No roteador da rede",
            ],
            "correta": 2,
            "explicacao": "No RPC a função roda na outra máquina e a resposta volta.",
        },
        {
            "pergunta": "No relógio de Lamport, qual valor o contador recebe aqui?",
            "tipo": "codigo",
            "codigo": "contador = 3\nrecebido = 5\ncontador = max(contador, recebido) + 1",
            "opcoes": ["4", "5", "8", "6"],
            "correta": 3,
            "explicacao": "O maior entre 3 e 5 é 5; somando 1, o contador passa a 6.",
        },
        {
            "pergunta": "Para que serve a exclusão mútua?",
            "tipo": "conceito",
            "codigo": None,
            "opcoes": [
                "Para que só um processo por vez use o recurso",
                "Para apagar as cópias dos dados",
                "Para traduzir nomes em endereços",
                "Para aumentar o tamanho do disco",
            ],
            "correta": 0,
            "explicacao": "Na aula, a exclusão mútua garante que só um por vez usa o recurso.",
        },
    ],
}

MOCK_MATERIALS["glossario"] = [
    {
        "termo": "stub",
        "nome_es": "stub",
        "categoria": "conceitos",
        "pt": {
            "curta": "Representante local de uma função que está em outra máquina, usado no RPC.",
            "exemplo": "O programa chama o stub, e ele envia o pedido ao servidor.",
            "passos": [
                "O programa chama o stub como uma função comum.",
                "O stub empacota os dados e envia a mensagem.",
                "O stub recebe a resposta e devolve ao programa.",
            ],
        },
        "es": {
            "curta": "Representante local de una función que está en otra máquina, usado en RPC.",
            "exemplo": "El programa llama al stub, y este envía la solicitud al servidor.",
            "passos": [
                "El programa llama al stub como a una función común.",
                "El stub empaqueta los datos y envía el mensaje.",
                "El stub recibe la respuesta y la devuelve al programa.",
            ],
        },
        "en_curta": "Local stand-in for a function that lives on another machine, used in RPC.",
        "variacoes": ["istub", "estub"],
    },
    {
        "termo": "coordenador",
        "nome_es": "coordinador",
        "categoria": "conceitos",
        "pt": {
            "curta": "O processo escolhido para organizar o trabalho dos outros.",
            "exemplo": "Quando o coordenador cai, o grupo elege outro.",
            "passos": [
                "O grupo escolhe um processo.",
                "Os outros pedem permissão a ele.",
                "Se ele falhar, o grupo escolhe outro.",
            ],
        },
        "es": {
            "curta": "El proceso elegido para organizar el trabajo de los demás.",
            "exemplo": "Cuando el coordinador cae, el grupo elige otro.",
            "passos": [
                "El grupo elige un proceso.",
                "Los demás le piden permiso.",
                "Si falla, el grupo elige otro.",
            ],
        },
        "en_curta": "The process chosen to organize the work of the others.",
        "variacoes": [],
    },
]

MOCK_CHUNK_NOTES: dict[str, Any] = {
    "topicos": ["Conceito de sistema distribuído", "Replicação e falhas"],
    "termos": ["sistema distribuído", "replicação", "tolerância a falhas"],
    "exemplos_de_codigo": ["resultado = servidor.somar(2, 3)"],
}


class MockProvider:
    name = "mock"

    async def complete_json(
        self, *, system: str, user: str, schema: dict[str, Any], kind: str
    ) -> str:
        data = MOCK_CHUNK_NOTES if kind == "chunk_notes" else MOCK_MATERIALS
        return json.dumps(data, ensure_ascii=False)
