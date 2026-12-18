import type { Prisma } from "@prisma/client";
import {
  consultarHistoricoFinanceiroRecurso,
} from "./eventoProtecaoFinanceiraService.js";

export async function validarLiveVinculadaCancelamentoTx(
  tx: Prisma.TransactionClient,
  aulaAoVivoId: string,
  usuarioId: string,
  fase: "REGISTRO" | "PENDENTE" | "CONFIRMADO",
) {
  const vinculo = await tx.evento.findUnique({ where: { aulaAoVivoId }, select: { id: true } });
  if (!vinculo) return null;
  await tx.$queryRaw`SELECT "id" FROM "Evento" WHERE "id" = ${vinculo.id} FOR UPDATE NOWAIT`;
  const evento = await tx.evento.findUniqueOrThrow({ where: { id: vinculo.id } });
  if (evento.aulaAoVivoId !== aulaAoVivoId || evento.tipo !== "AULA_AO_VIVO" ||
      evento.status !== (fase === "REGISTRO" ? "ABERTO" : "CANCELADO") ||
      (fase !== "CONFIRMADO" && evento.arquivadoEm !== null)) {
    throw new Error("BILLING_CANCELAMENTO_LIVE_VINCULADA_REQUER_ANALISE");
  }
  // Uma compra independente do evento não
  // pertence à devolução financeira da live.
  const historicoEvento =
    await consultarHistoricoFinanceiroRecurso(
      tx,
      {
        eventoId: evento.id,
        aulaAoVivoId: null,
      },
    );

  if (
    historicoEvento.possuiHistorico ||
    historicoEvento.possuiHistoricoIndeterminado
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_LIVE_VINCULADA_REQUER_ANALISE"
    );
  }
  const inscricao = await tx.inscricaoEvento.findUnique({
    where: { eventoId_usuarioId: { eventoId: evento.id, usuarioId } },
  });
  if (inscricao && (inscricao.convidadoPorId !== null ||
      (fase === "CONFIRMADO" ? inscricao.status !== "CANCELADA" :
       !["CONFIRMADA", "CANCELADA"].some(status => status === inscricao.status)))) {
    throw new Error("BILLING_CANCELAMENTO_INSCRICAO_INCONSISTENTE");
  }
  return { eventoId: evento.id, inscricao };
}
