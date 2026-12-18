import assert from "node:assert/strict";

import {
  identificarAlteracoesEvento,
  montarMensagemAlteracoesEvento,
} from "../services/eventoAlteracoesService.js";

let total = 0;

function teste(
  nome: string,
  executar: () => void
) {
  executar();

  total++;

  console.log(`[PASS] ${nome}`);
}

function main() {
  teste(
    "Salvar sem alteracoes nao notifica",
    () => {
      const anterior = {
        titulo: "Treino de futebol",
        vagas: 20,
      };

      assert.equal(
        identificarAlteracoesEvento(
          anterior,
          { ...anterior }
        ).length,
        0
      );
    }
  );

  teste(
    "Mudanca de titulo identificada",
    () => {
      const alteracoes =
        identificarAlteracoesEvento(
          {
            titulo: "Treino A",
          },
          {
            titulo: "Treino B",
          }
        );

      assert.equal(alteracoes.length, 1);

      assert.equal(
        alteracoes[0].campo,
        "titulo"
      );

      assert.equal(
        alteracoes[0].anterior,
        "Treino A"
      );

      assert.equal(
        alteracoes[0].atual,
        "Treino B"
      );
    }
  );

  teste(
    "Adicao de limite de vagas",
    () => {
      const alteracoes =
        identificarAlteracoesEvento(
          { vagas: null },
          { vagas: 20 }
        );

      assert.equal(alteracoes.length, 1);

      assert.equal(
        alteracoes[0].anterior,
        "Sem limite"
      );

      assert.equal(
        alteracoes[0].atual,
        "20"
      );
    }
  );

  teste(
    "Remocao do limite de vagas",
    () => {
      const alteracoes =
        identificarAlteracoesEvento(
          { vagas: 20 },
          { vagas: null }
        );

      assert.equal(alteracoes.length, 1);

      assert.equal(
        alteracoes[0].atual,
        "Sem limite"
      );
    }
  );

  teste(
    "Mudanca de horario identificada",
    () => {
      const alteracoes =
        identificarAlteracoesEvento(
          {
            dataInicio:
              new Date("2030-01-10T18:00:00Z"),
          },
          {
            dataInicio:
              new Date("2030-01-10T20:00:00Z"),
          }
        );

      assert.equal(alteracoes.length, 1);

      assert.equal(
        alteracoes[0].campo,
        "dataInicio"
      );
    }
  );

  teste(
    "Datas equivalentes nao notificam",
    () => {
      const alteracoes =
        identificarAlteracoesEvento(
          {
            dataInicio:
              new Date("2030-01-10T18:00:00Z"),
          },
          {
            dataInicio:
              "2030-01-10T15:00:00-03:00",
          }
        );

      assert.equal(alteracoes.length, 0);
    }
  );

  teste(
    "Mudanca de local identificada",
    () => {
      const alteracoes =
        identificarAlteracoesEvento(
          { local: "Campo A" },
          { local: "Campo B" }
        );

      assert.equal(alteracoes.length, 1);

      assert.equal(
        alteracoes[0].atual,
        "Campo B"
      );
    }
  );

  teste(
    "Varias alteracoes em uma mensagem",
    () => {
      const alteracoes =
        identificarAlteracoesEvento(
          {
            titulo: "Treino A",
            vagas: 10,
            local: "Campo A",
          },
          {
            titulo: "Treino B",
            vagas: 20,
            local: "Campo B",
          }
        );

      assert.equal(alteracoes.length, 3);

      const mensagem =
        montarMensagemAlteracoesEvento({
          titulo: "Treino B",
          organizador: "Clube QA",
          ehLive: false,
          alteracoes,
        });

      assert.ok(
        mensagem.includes("Clube QA")
      );

      assert.ok(
        mensagem.includes("Treino A")
      );

      assert.ok(
        mensagem.includes("Treino B")
      );

      assert.ok(
        mensagem.includes("Campo B")
      );

      assert.ok(
        mensagem.includes("20")
      );
    }
  );

  teste(
    "Link alterado sem expor seu conteudo",
    () => {
      const alteracoes =
        identificarAlteracoesEvento(
          {
            linkInscricao:
              "https://example.com/antigo",
          },
          {
            linkInscricao:
              "https://example.com/novo",
          }
        );

      const mensagem =
        montarMensagemAlteracoesEvento({
          titulo: "Evento QA",
          organizador: "Clube QA",
          ehLive: false,
          alteracoes,
        });

      assert.equal(alteracoes.length, 1);

      assert.ok(
        !mensagem.includes("https://")
      );
    }
  );

  teste(
    "Campo ausente nao gera alteracao falsa",
    () => {
      const alteracoes =
        identificarAlteracoesEvento(
          {
            titulo: "Evento QA",
            vagas: 20,
          },
          {
            titulo: "Evento QA",
          }
        );

      assert.equal(alteracoes.length, 0);
    }
  );

  console.log(
    `\nTOTAL APROVADO: ${total}`
  );

  console.log(
    "ALTERACOES EVENTOS GRUPO 3 QA OK"
  );
}

try {
  main();
} catch (erro) {
  console.error("[FAIL]", erro);

  process.exitCode = 1;
}