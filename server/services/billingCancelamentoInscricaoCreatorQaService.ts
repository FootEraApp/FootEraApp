import type {
  Pagamento,
  Prisma,
} from "@prisma/client";
import {
  validarBancoReal,
} from "./billingCancelamentoRecursoAmbienteService.js";

type PagamentoVenda = Pick<
  Pagamento,
  | "id"
  | "usuarioId"
  | "plano"
  | "valor"
  | "moeda"
  | "meta"
  | "pagoEm"
  | "provider"
  | "providerRef"
>;

async function buscarVendaCreatorInternaTx(
  tx: Prisma.TransactionClient,
  pagamento: PagamentoVenda,
  statusEsperado:
    | "CONFIRMADA"
    | "REEMBOLSADA" = "CONFIRMADA",
  fluxo:
    | "INDIVIDUAL"
    | "COLETIVO" = "INDIVIDUAL",
  ambiente: "QA" | "REAL" = "QA",
) {
  if (ambiente === "REAL") {
    if (
        process.env.NODE_ENV !== "production" ||
        process.env.BILLING_CREATOR_RECURSO_QA === "true" ||
        process.env.BILLING_CANCELAMENTO_INSCRICAO_QA === "true"
    ) {
        return undefined;
    }

    await validarBancoReal(tx);

    const metaReal = pagamento.meta;

    if (
    metaReal &&
    typeof metaReal === "object" &&
    !Array.isArray(metaReal) &&
    (
        metaReal.testeCancelamentoGrupo2 === true ||
        metaReal.testeCancelamentoIndividualGrupo3 === true ||
        metaReal.testeCancelamentoColetivoGrupo3 === true ||
        metaReal.testeExecutorIntegradoGrupo2 === true
    )
    ) {
    return undefined;
    }

    if (
        pagamento.provider !== "MERCADOPAGO" ||
        !pagamento.providerRef ||
        !/^\d+$/.test(pagamento.providerRef)
    ) {
        return undefined;
    }
    }

  const vendas = await tx.creatorVenda.findMany({
    where: {
      pagamentoId: pagamento.id,
    },
  });

  const metaPagamento = pagamento.meta;

  const possuiSnapshotComissao =
    metaPagamento !== null &&
    typeof metaPagamento === "object" &&
    !Array.isArray(metaPagamento) &&
    "creatorVendaRecursoV1" in metaPagamento;

    // Uma compra que deveria possuir comissão,
    // mas não possui venda registrada, exige revisão.
  if (vendas.length === 0) {
    return possuiSnapshotComissao
        ? undefined
        : null;
  }

  if (ambiente === "QA") {
    const url = new URL(
        process.env.DATABASE_URL ?? ""
    );

    const flagsDesativadas = [
        "ENABLE_BILLING_SCHEDULER",
        "ENABLE_MP_CONCILIACAO_SCHEDULER",
        "ENABLE_EVENT_REFUNDS_REAL",
        "ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED",
        "BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED",
        "BILLING_CANCELAMENTO_REAL_HABILITADO",
        "BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO",
        "IVS_OPERACOES_REAIS_HABILITADAS",
        "ENABLE_ACCOUNT_PURGE",
    ];

    // undefined significa que a venda exige
    // análise manual.
    if (
        process.env.NODE_ENV !== "test" ||
        (
        fluxo === "INDIVIDUAL"
            ? process.env.BILLING_CANCELAMENTO_INSCRICAO_QA
                !== "true"
            : (
                process.env.BILLING_CREATOR_RECURSO_QA
                !== "true" ||
                process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA
                !== "true" ||
                process.env.BILLING_CUPOM_RESERVA_QA
                !== "true"
            )
        ) ||
        Boolean(process.env.MP_ACCESS_TOKEN) ||
        flagsDesativadas.some(
        flag => process.env[flag] !== "false"
        ) ||
        url.protocol !== "postgresql:" ||
        !["localhost", "127.0.0.1"].includes(
        url.hostname
        ) ||
        url.port !== "5433" ||
        url.pathname !== "/footera_billing_qa"
    ) {
        return undefined;
    }

    const banco = await tx.$queryRaw<
        Array<{ nome: string }>
    >`
        SELECT current_database() AS nome
    `;

    if (
        banco[0]?.nome !== "footera_billing_qa"
    ) {
        return undefined;
    }
  }

  const meta = pagamento.meta;

    if (
    !meta ||
    typeof meta !== "object" ||
    Array.isArray(meta)
    ) {
    return undefined;
    }

    if (ambiente === "QA") {
    const fixtureValida =
        fluxo === "INDIVIDUAL"
        ? meta.testeCancelamentoIndividualGrupo3 === true
        : (
            meta.testeCancelamentoGrupo2 === true &&
            meta.testeCancelamentoColetivoGrupo3 === true &&
            meta.testeCancelamentoIndividualGrupo3 !== true
            );

    if (!fixtureValida) {
        return undefined;
    }
    } else {
    if (
        meta.testeCancelamentoGrupo2 === true ||
        meta.testeCancelamentoIndividualGrupo3 === true ||
        meta.testeCancelamentoColetivoGrupo3 === true ||
        meta.testeExecutorIntegradoGrupo2 === true
    ) {
        return undefined;
    }
    }

  if (vendas.length !== 1) {
    return undefined;
  }

  const venda = vendas[0];

  const metaVenda = venda.meta;

  if (
    !metaVenda ||
    typeof metaVenda !== "object" ||
    Array.isArray(metaVenda)
    ) {
    return undefined;
    }

    if (ambiente === "QA") {
    if (
        metaVenda.testeVendaCreatorGrupo3 !== true ||
        metaVenda.ambienteCreatorRecurso === "REAL"
    ) {
        return undefined;
    }
    } else {
    if (
        metaVenda.ambienteCreatorRecurso !== "REAL" ||
        metaVenda.testeVendaCreatorGrupo3 === true
    ) {
        return undefined;
    }
    }

  const evento =
    pagamento.plano.startsWith("EVENTO:");

  const live =
    pagamento.plano.startsWith("AULA_AO_VIVO:");

  if (!evento && !live) {
    return undefined;
  }

  const [tipo, recursoId, ...restante] =
    pagamento.plano.split(":");

  if (!recursoId || restante.length > 0) {
    return undefined;
  }

  if (
    venda.pagamentoId !== pagamento.id ||
    venda.compradorId !== pagamento.usuarioId ||
    venda.status !== statusEsperado ||
    venda.provider !== "PAGAMENTO" ||
    venda.providerRef !== pagamento.id ||
    venda.metodologiaId !== null ||
    venda.metodologiaAvulsaId !== null ||
    !venda.pagoEm ||
    !pagamento.pagoEm ||
    !venda.tituloRecurso ||
    pagamento.moeda !== "BRL" ||
    !pagamento.valor.isFinite() ||
    pagamento.valor.lessThanOrEqualTo(0) ||
    !pagamento.valor.mul(100).isInteger() ||
    !venda.valorBruto.equals(pagamento.valor)
  ) {
    return undefined;
  }

  if (
    tipo === "EVENTO" &&
    (
      venda.eventoId !== recursoId ||
      venda.aulaAoVivoId !== null
    )
  ) {
    return undefined;
  }

  if (
    tipo === "AULA_AO_VIVO" &&
    (
      venda.aulaAoVivoId !== recursoId ||
      venda.eventoId !== null
    )
  ) {
    return undefined;
  }

  if (
    !venda.percentualFootera.isFinite() ||
    venda.percentualFootera.lessThan(0) ||
    venda.percentualFootera.greaterThan(1)
  ) {
    return undefined;
  }

  const valorFooteraEsperado =
    venda.valorBruto
      .mul(venda.percentualFootera)
      .toDecimalPlaces(2, 4);

  const valorCreatorEsperado =
    venda.valorBruto.minus(
      valorFooteraEsperado
    );

  if (
    !venda.valorFootera.equals(
      valorFooteraEsperado
    ) ||

    !venda.valorCreator.equals(
      valorCreatorEsperado
    )
  ) {
    return undefined;
  }

  // A venda precisa corresponder exatamente
    // à comissão registrada na compra.
    if (
    !meta ||
    typeof meta !== "object" ||
    Array.isArray(meta)
    ) {
    return undefined;
    }

    const snapshot = meta.creatorVendaRecursoV1;

    if (
    !snapshot ||
    typeof snapshot !== "object" ||
    Array.isArray(snapshot) ||
    snapshot.versao !== 1 ||
    snapshot.tipo !== tipo ||
    snapshot.recursoId !== recursoId ||
    snapshot.creatorId !== venda.creatorId ||
    snapshot.tituloRecurso !== venda.tituloRecurso ||
    typeof snapshot.percentualFootera !== "string" ||
    snapshot.percentualFootera !==
        venda.percentualFootera.toFixed(4) ||
    typeof snapshot.valorCentavos !== "number" ||
    !Number.isSafeInteger(snapshot.valorCentavos) ||
    snapshot.valorCentavos <= 0 ||
    !pagamento.valor.mul(100).equals(
        snapshot.valorCentavos
    )
    ) {
    return undefined;
    }

    if (ambiente === "REAL") {
    const snapshotVenda = metaVenda.comissaoRecursoV1;

    if (
        snapshot.ambiente !== "REAL" ||
        !snapshotVenda ||
        typeof snapshotVenda !== "object" ||
        Array.isArray(snapshotVenda) ||
        !Object.entries(snapshot).every(
        ([chave, valor]) => snapshotVenda[chave] === valor
        ) ||
        venda.pagoEm?.getTime() !== pagamento.pagoEm?.getTime()
    ) {
        return undefined;
    }
    } else if (snapshot.ambiente === "REAL") {
    return undefined;
    }

  return venda;
}

export async function buscarVendaCreatorInscricaoQaTx(
  tx: Prisma.TransactionClient,
  pagamento: PagamentoVenda,
  statusEsperado:
    | "CONFIRMADA"
    | "REEMBOLSADA" = "CONFIRMADA",
  fluxo:
    | "INDIVIDUAL"
    | "COLETIVO" = "INDIVIDUAL",
) {
  return buscarVendaCreatorInternaTx(
    tx,
    pagamento,
    statusEsperado,
    fluxo,
    "QA"
  );
}

export async function buscarVendaCreatorInscricaoTx(
  tx: Prisma.TransactionClient,
  pagamento: PagamentoVenda,
  statusEsperado:
    | "CONFIRMADA"
    | "REEMBOLSADA" = "CONFIRMADA",
  ambiente: "QA" | "REAL" =
    process.env.NODE_ENV === "production"
      ? "REAL"
      : "QA",
) {
  return buscarVendaCreatorInternaTx(
    tx,
    pagamento,
    statusEsperado,
    "INDIVIDUAL",
    ambiente
  );
}

export async function buscarVendaCreatorCancelamentoColetivoTx(
  tx: Prisma.TransactionClient,
  pagamento: PagamentoVenda,
  statusEsperado:
    | "CONFIRMADA"
    | "REEMBOLSADA" = "CONFIRMADA",
  ambiente: "QA" | "REAL" =
    process.env.NODE_ENV === "production"
      ? "REAL"
      : "QA",
) {
  return buscarVendaCreatorInternaTx(
    tx,
    pagamento,
    statusEsperado,
    "COLETIVO",
    ambiente
  );
}

export async function buscarVendaCreatorCancelamentoColetivoQaTx(
  tx: Prisma.TransactionClient,

  pagamento: PagamentoVenda,

  statusEsperado:
    | "CONFIRMADA"
    | "REEMBOLSADA" = "CONFIRMADA",
) {
  return buscarVendaCreatorInscricaoQaTx(
    tx,
    pagamento,
    statusEsperado,
    "COLETIVO"
  );
}

export async function finalizarVendaCreatorColetivoTx(
  tx: Prisma.TransactionClient,
  pagamento: PagamentoVenda,
  ambiente: "QA" | "REAL",
) {
  const venda =
    await buscarVendaCreatorCancelamentoColetivoTx(
        tx,
        pagamento,
        "CONFIRMADA",
        ambiente
    );

  if (venda === undefined) {
    throw new Error(
      "BILLING_CANCELAMENTO_COLETIVO_CREATOR_REQUER_ANALISE"
    );
  }

  // Pagamento antigo sem comissão.
  if (venda === null) {
    return null;
  }

  const atualizada =
    await tx.creatorVenda.updateMany({
      where: {
        id: venda.id,
        pagamentoId: pagamento.id,
        compradorId: pagamento.usuarioId,
        creatorId: venda.creatorId,
        status: "CONFIRMADA",
      },

      data: {
        status: "REEMBOLSADA",
      },
    });

  if (atualizada.count !== 1) {
    throw new Error(
      "BILLING_CANCELAMENTO_COLETIVO_CREATOR_CONFLITO"
    );
  }

  const confirmada =
    await buscarVendaCreatorCancelamentoColetivoTx(
        tx,
        pagamento,
        "REEMBOLSADA",
        ambiente
    );

  if (!confirmada || confirmada.id !== venda.id) {
    throw new Error(
      "BILLING_CANCELAMENTO_COLETIVO_CREATOR_INCONSISTENTE"
    );
  }

  return confirmada;
}

export async function finalizarVendaCreatorColetivoQaTx(
  tx: Prisma.TransactionClient,
  pagamento: PagamentoVenda,
) {
  return finalizarVendaCreatorColetivoTx(
    tx,
    pagamento,
    "QA"
  );
}