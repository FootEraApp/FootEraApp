import { prisma } from "../prisma.js";
import {
  consultarPagamentoMercadoPago,
} from "./billingConciliacaoMercadoPagoService.js";
import {
  obterPagamentoMercadoPago,
} from "./billingMercadoPagoGateway.js";
import {
  avaliarCompensacaoEvento,
} from "./billingCompensacaoEventoService.js";
import {
  prepararCompensacaoEvento,
} from "./billingCompensacaoEventoRegistroService.js";
import {
  identificarRecursoCompensavel,
  consultarImpedimentosCompensacao,
} from "./billingCompensacaoRecursoService.js";
import {
  exigirAusenciaVendaCreatorCompensacaoTx,
} from "./billingCancelamentoInscricaoProtecaoService.js";

export async function prepararCompensacaoEventoVerificada(
  pagamentoId: string
) {
  const id = String(pagamentoId ?? "").trim();

  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      id
    )
  ) {
    throw new Error(
      "BILLING_COMPENSACAO_ID_INVALIDO"
    );
  }

  const pendencia =
    await prisma.billingPendenciaEvento.findUnique({
      where: {
        pagamentoId: id,
      },
      include: {
        pagamento: true,
      },
    });

  if (!pendencia) {
    throw new Error(
      "BILLING_COMPENSACAO_PENDENCIA_NOT_FOUND"
    );
  }

  const pg = pendencia.pagamento;

  await exigirAusenciaVendaCreatorCompensacaoTx(
    prisma,
    id
  );

  const recurso =
    identificarRecursoCompensavel(
      pendencia,
      pg.plano,
    );

  if (
    !recurso ||
    pg.provider !== "MERCADOPAGO" ||
    pg.status !== "PENDENTE" ||
    pg.reembolsadoEm !== null ||
    pg.moeda !== "BRL" ||
    pendencia.moeda !== "BRL" ||
    pg.providerRef !== pendencia.providerRef ||
    !/^\d+$/.test(pendencia.providerRef) ||
    !pg.valor.equals(pendencia.valor) ||
    !pg.valor.isFinite() ||
    pg.valor.lessThanOrEqualTo(0) ||
    !pg.valor.mul(100).isInteger() ||
    pendencia.resolvidoEm !== null ||
    ![
      "PENDENTE_ANALISE",
      "EM_ANALISE",
    ].includes(pendencia.status)
  ) {
    throw new Error(
      "BILLING_COMPENSACAO_DADOS_INVALIDOS"
    );
  }

  const acessos =
    await consultarImpedimentosCompensacao(
      prisma,
      {
        pagamentoId: id,
        usuarioId: pg.usuarioId,
        recurso,
      },
    );

  const mp = await obterPagamentoMercadoPago(
    pendencia.providerRef,
    consultarPagamentoMercadoPago
  );

  const avaliacao = avaliarCompensacaoEvento({
    pagamento: {
      id: pg.id,
      plano: pg.plano,
      provider: pg.provider,
      providerRef: pg.providerRef,
      valor: pg.valor,
      moeda: pg.moeda,
      status: pg.status,
    },
    recurso,
    statusPendencia: pendencia.status,
    mp,
    possuiInscricao: acessos.possuiAcesso,
    possuiBeneficio: acessos.possuiBeneficio,
  });

  if (!avaliacao.candidataAnalise) {
    const erro = new Error(
      `BILLING_COMPENSACAO_NAO_ELEGIVEL:${avaliacao.motivo}`
    );

    throw erro;
  }

  // A função existente confere novamente o
  // estado local sob bloqueio FOR UPDATE
  // e cria somente um registro por pagamento.
  const resultado =
    await prepararCompensacaoEvento(id);

  return {
    ...resultado,
    verificacao: {
      statusMp: avaliacao.statusMp,
      motivo: avaliacao.motivo,
      acaoConciliacao:
        avaliacao.acaoConciliacao,
      consultadoEm: new Date().toISOString(),
      estornoExecutado: false,
    },
  };
}