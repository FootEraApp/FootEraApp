import assert from "node:assert/strict";

import { prisma } from "../lib/prisma.js";

async function main() {
  assert.equal(process.env.NODE_ENV, "test");

  assert.equal(
    process.env.FOOTERA_QA_EVENTOS,
    "true",
  );

  assert.equal(
    process.env.IVS_OPERACOES_REAIS_HABILITADAS,
    "false",
  );

  assert.equal(
    process.env.ENABLE_LIVE_TRANSMISSAO_SCHEDULER,
    "false",
  );

  const url = new URL(
    process.env.DATABASE_URL ?? "",
  );

  assert.equal(url.protocol, "postgresql:");

  assert.ok(
    ["localhost", "127.0.0.1"]
      .includes(url.hostname),
  );

  assert.equal(url.port, "5433");

  assert.equal(
    url.pathname,
    "/footera_billing_qa",
  );

  const bancos =
    await prisma.$queryRaw<
      Array<{ nome: string }>
    >`
      SELECT current_database() AS nome
    `;

  assert.equal(
    bancos[0]?.nome,
    "footera_billing_qa",
  );

  const aulaId =
    "2e153489-62b7-4b03-9d82-44b95dfd7d49";

  const channelArn =
    `QA-CHANNEL-${aulaId}`;

  const streamKeyArn =
    `QA-KEY-${aulaId}`;

  const novaChaveArn =
    `QA-KEY-NOVA-${aulaId}`;

  function canalSeguro(valor: string | null) {
    return (
      valor === null ||
      valor === channelArn
    );
  }

  function chaveSegura(valor: string | null) {
    return (
      valor === null ||
      valor === streamKeyArn ||
      valor === novaChaveArn
    );
  }

  const removida =
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "AulaAoVivo"
        WHERE "id" = ${aulaId}
        FOR UPDATE
      `;

      const aula =
        await tx.aulaAoVivo.findUnique({
          where: {
            id: aulaId,
          },
        });

      if (!aula) {
        return false;
      }

      assert.equal(
        aula.titulo,
        `[QA-GRUPO3] Sessao ${aulaId}`,
      );

      assert.equal(
        aula.criadorUsuarioId,
        "c9454413-d35c-4730-af10-9b3badf8b71f",
      );

      assert.equal(aula.status, "AGENDADA");

      assert.equal(aula.streamKey, null);
      assert.equal(aula.acessoPago, false);
      assert.equal(aula.gravacaoAtiva, false);

      assert.ok(
        canalSeguro(aula.ivsChannelArn),
      );

      assert.ok(
        chaveSegura(aula.ivsStreamKeyArn),
      );

      const sessao =
        await tx.liveTransmissaoSessao.findUnique({
          where: {
            aulaAoVivoId: aulaId,
          },
        });

      if (sessao) {
        assert.equal(
          sessao.usuarioId,
          aula.criadorUsuarioId,
        );

        assert.ok(
          canalSeguro(sessao.ivsChannelArn),
        );

        assert.ok(
          chaveSegura(sessao.ivsStreamKeyArn),
        );

        assert.equal(
          sessao.status,
          "REVOGACAO_PENDENTE",
        );
      }

      const eventos =
        await tx.evento.count({
          where: {
            aulaAoVivoId: aulaId,
          },
        });

      assert.equal(eventos, 0);

      await tx.liveTransmissaoSessao.deleteMany({
        where: {
          aulaAoVivoId: aulaId,
        },
      });

      await tx.aulaAoVivo.delete({
        where: {
          id: aulaId,
        },
      });

      return true;
    });

  console.log(
    removida
      ? "[PASS] Fixture antiga removida com seguranca."
      : "[PASS] Fixture antiga ja nao existe.",
  );
}

main()
  .catch(error => {
    console.error("[FAIL]", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());