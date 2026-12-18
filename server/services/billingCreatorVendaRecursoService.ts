import {
  Prisma,
  type Pagamento,
} from "@prisma/client";
import {
  exigirCreatorAtivoTx,
} from "./creatorMonetizacaoService.js";
import {
  validarBancoReal,
} from "./billingCancelamentoRecursoAmbienteService.js";

async function exigirAmbienteCreatorQaTx(
  tx: Prisma.TransactionClient,
) {
  const url = new URL(
    process.env.DATABASE_URL ?? ""
  );

  if (
    process.env.BILLING_CREATOR_RECURSO_QA !== "true" ||
    process.env.NODE_ENV !== "test" ||
    Boolean(process.env.MP_ACCESS_TOKEN) ||
    process.env.ENABLE_BILLING_SCHEDULER !== "false" ||
    process.env.ENABLE_MP_CONCILIACAO_SCHEDULER !== "false" ||
    process.env.ENABLE_EVENT_REFUNDS_REAL !== "false" ||
    process.env.BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED
      !== "false" ||
    process.env.BILLING_CANCELAMENTO_REAL_HABILITADO
      !== "false" ||
    process.env.BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO
      !== "false" ||
    url.protocol !== "postgresql:" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.port !== "5433" ||
    url.pathname !== "/footera_billing_qa"
  ) {
    throw new Error("BILLING_CREATOR_RECURSO_QA_DISABLED");
  }

  const banco = await tx.$queryRaw<
    Array<{ nome: string }>
  >`
    SELECT current_database() AS nome
  `;

  if (banco[0]?.nome !== "footera_billing_qa") {
    throw new Error("BILLING_CREATOR_RECURSO_BANCO_INVALIDO");
  }
}

async function resolverTitularEventoTx(
  tx: Prisma.TransactionClient,
  eventoId: string,
) {
  const evento =
    await tx.evento.findUniqueOrThrow({
      where: {
        id: eventoId,
      },

      include: {
        clube: {
          select: { organizacaoId: true },
        },

        escolinha: {
          select: { organizacaoId: true },
        },

        marca: {
          select: { organizacaoId: true },
        },

        federacao: {
          select: { organizacaoId: true },
        },
      },
    });

  const legados = [
    evento.clubeId
      ? evento.clube?.organizacaoId ?? null
      : undefined,

    evento.escolinhaId
      ? evento.escolinha?.organizacaoId ?? null
      : undefined,

    evento.marcaId
      ? evento.marca?.organizacaoId ?? null
      : undefined,

    evento.federacaoId
      ? evento.federacao?.organizacaoId ?? null
      : undefined,
  ].filter(valor => valor !== undefined);

  if (
    legados.length > 1 ||

    legados.includes(null) ||

    (
      evento.organizacaoId &&
      legados.length === 1 &&
      legados[0] !== evento.organizacaoId
    )
  ) {
    throw new Error(
      "BILLING_CREATOR_EVENTO_ORGANIZACAO_DIVERGENTE"
    );
  }

  const organizacaoId =
    evento.organizacaoId ??
    legados[0] ??
    null;

  return {
    organizacaoId,

    usuarioId: organizacaoId
      ? null
      : evento.creatorUsuarioId,

    titulo: evento.titulo,
  };
}

async function prepararComissaoRecursoInternaTx(
  tx: Prisma.TransactionClient,

  plano: string,

  valorCentavos: number,

  ambiente: "QA" | "REAL",
) {
  const [tipo, recursoId, ...restante] =
    plano.split(":");

  if (
    tipo !== "EVENTO" &&
    tipo !== "AULA_AO_VIVO"
  ) {
    return null;
  }

  if (!recursoId || restante.length > 0) {
    throw new Error(
      "BILLING_CREATOR_RECURSO_INVALIDO"
    );
  }

  if (
    !Number.isSafeInteger(valorCentavos) ||
    valorCentavos < 0
  ) {
    throw new Error(
      "BILLING_CREATOR_VALOR_INVALIDO"
    );
  }

  if (valorCentavos === 0) {
    return null;
  }

  if (ambiente === "QA") {
    if (
      process.env.BILLING_CREATOR_RECURSO_QA !== "true"
    ) {
      return null;
    }

    await exigirAmbienteCreatorQaTx(tx);

  } else {
    if (
      process.env.BILLING_CREATOR_RECURSO_REAL !== "true"
    ) {
      throw new Error(
        "BILLING_CREATOR_RECURSO_REAL_DISABLED"
      );
    }

    await validarBancoReal(tx);

    if (
      process.env.BILLING_CREATOR_RECURSO_QA === "true" ||
      process.env.BILLING_CANCELAMENTO_INSCRICAO_QA === "true" ||
      !process.env.MP_ACCESS_TOKEN?.trim()
    ) {
      throw new Error(
        "BILLING_CREATOR_RECURSO_AMBIENTE_INVALIDO"
      );
    }
  }

  const { creator, titular } =
    await resolverCreatorRecursoTx(
      tx,
      tipo,
      recursoId,
    );

  return {
    versao: 1,
    tipo,
    recursoId,
    creatorId: creator.id,
    tituloRecurso: titular.titulo,

    percentualFootera:
      creator.comissaoFootera.toFixed(4),

    valorCentavos,

    ...(ambiente === "REAL"
      ? { ambiente: "REAL" as const }
      : {}),
  };
}

export async function prepararComissaoRecursoQaTx(
  tx: Prisma.TransactionClient,
  plano: string,
  valorCentavos: number,
) {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "BILLING_CREATOR_RECURSO_QA_DISABLED"
    );
  }

  return prepararComissaoRecursoInternaTx(
    tx,
    plano,
    valorCentavos,
    "QA"
  );
}

export async function prepararComissaoRecursoTx(
  tx: Prisma.TransactionClient,
  plano: string,
  valorCentavos: number,
) {
  return prepararComissaoRecursoInternaTx(
    tx,
    plano,
    valorCentavos,

    process.env.NODE_ENV === "production"
      ? "REAL"
      : "QA"
  );
}

export async function resolverCreatorRecursoTx(
    tx: Prisma.TransactionClient,
    tipo: "EVENTO" | "AULA_AO_VIVO",
    recursoId: string,
    ) {
    let titular: {
        organizacaoId: string | null;
        usuarioId: string | null;
        titulo: string;
    };

  if (tipo === "EVENTO") {
    titular =
      await resolverTitularEventoTx(
        tx,
        recursoId
      );
  } else {
    const aula =
        await tx.aulaAoVivo.findUniqueOrThrow({
            where: {
            id: recursoId,
            },
        });

        const eventosVinculados =
        await tx.evento.findMany({
            where: {
            aulaAoVivoId: aula.id,
            },

            select: {
            id: true,
            },

            take: 2,
        });

    if (
      aula.metodologiaId ||
      aula.metodologiaAvulsaId
    ) {
      throw new Error(
        "BILLING_CREATOR_LIVE_METODOLOGIA_REQUER_ANALISE"
      );
    }

    if (aula.contextoKind === "ORGANIZATION") {
      if (!aula.contextoOrganizacaoId) {
        throw new Error(
          "BILLING_CREATOR_LIVE_CONTEXTO_INVALIDO"
        );
      }

      titular = {
        organizacaoId:
          aula.contextoOrganizacaoId,

        usuarioId: null,

        titulo: aula.titulo,
      };
    } else if (
      aula.contextoKind === "PERSONAL" &&
      !aula.contextoOrganizacaoId
    ) {
      titular = {
        organizacaoId: null,

        usuarioId: aula.criadorUsuarioId,

        titulo: aula.titulo,
      };
    } else {
      throw new Error(
        "BILLING_CREATOR_LIVE_CONTEXTO_INVALIDO"
      );
    }

    if (eventosVinculados.length > 1) {
        throw new Error(
            "BILLING_CREATOR_LIVE_VINCULO_AMBIGUO"
        );
        }

        if (eventosVinculados.length === 1) {
        const titularEvento =
            await resolverTitularEventoTx(
            tx,
            eventosVinculados[0].id
            );

      if (
        titularEvento.organizacaoId !==
          titular.organizacaoId ||

        titularEvento.usuarioId !==
          titular.usuarioId
      ) {
        throw new Error(
          "BILLING_CREATOR_LIVE_TITULAR_DIVERGENTE"
        );
      }
    }
  }

  const creator = await exigirCreatorAtivoTx(
    tx,

    titular.organizacaoId
        ? {
            kind: "ORGANIZATION",
            organizacaoId: titular.organizacaoId,
        }
        : {
            kind: "PERSONAL",
            usuarioId: titular.usuarioId,
        },
    );

    return {
    creator,
    titular,
    };
}

async function registrarComissaoRecursoInternaTx(
  tx: Prisma.TransactionClient,
  pagamento: Pagamento,
  ambiente: "QA" | "REAL",
) {
  const meta = pagamento.meta;

  if (
    !meta ||
    typeof meta !== "object" ||
    Array.isArray(meta) ||
    !("creatorVendaRecursoV1" in meta)
  ) {
    // Compra anterior à nova integração.
    return null;
  }

  const snapshot = meta.creatorVendaRecursoV1;

    if (ambiente === "QA") {
    await exigirAmbienteCreatorQaTx(tx);

    if (
        snapshot &&
        typeof snapshot === "object" &&
        !Array.isArray(snapshot) &&
        snapshot.ambiente === "REAL"
    ) {
        throw new Error(
        "BILLING_CREATOR_SNAPSHOT_AMBIENTE_INVALIDO"
        );
    }

    } else {
    await validarBancoReal(tx);

    if (
        process.env.BILLING_CREATOR_RECURSO_QA === "true" ||
        process.env.BILLING_CANCELAMENTO_INSCRICAO_QA === "true" ||
        pagamento.provider !== "MERCADOPAGO" ||
        !pagamento.providerRef ||
        !/^\d+$/.test(pagamento.providerRef) ||
        meta.testeCancelamentoGrupo2 === true ||
        meta.testeCancelamentoIndividualGrupo3 === true ||
        meta.testeCancelamentoColetivoGrupo3 === true ||
        !snapshot ||
        typeof snapshot !== "object" ||
        Array.isArray(snapshot) ||
        snapshot.ambiente !== "REAL"
    ) {
        throw new Error(
        "BILLING_CREATOR_VENDA_REAL_INVALIDA"
        );
    }
    }

  if (
    !snapshot ||

    typeof snapshot !== "object" ||

    Array.isArray(snapshot) ||

    snapshot.versao !== 1 ||

    (
      snapshot.tipo !== "EVENTO" &&
      snapshot.tipo !== "AULA_AO_VIVO"
    ) ||

    typeof snapshot.recursoId !== "string" ||

    typeof snapshot.creatorId !== "string" ||

    typeof snapshot.tituloRecurso !== "string" ||

    typeof snapshot.percentualFootera !== "string" ||

    !/^(0\.\d{4}|1\.0000)$/.test(
      snapshot.percentualFootera
    ) ||

    typeof snapshot.valorCentavos !== "number" ||

    !Number.isSafeInteger(snapshot.valorCentavos) ||

    snapshot.valorCentavos <= 0 ||

    pagamento.status !== "APROVADO" ||

    !pagamento.pagoEm ||

    pagamento.moeda !== "BRL" ||

    pagamento.plano !==
      `${snapshot.tipo}:${snapshot.recursoId}` ||

    !pagamento.valor.mul(100).equals(
      snapshot.valorCentavos
    )
  ) {
    throw new Error(
      "BILLING_CREATOR_RECURSO_SNAPSHOT_INVALIDO"
    );
  }

  const percentual =
    new Prisma.Decimal(
      snapshot.percentualFootera
    );

  const valorBruto = pagamento.valor;

  const valorFootera =
    valorBruto
      .mul(percentual)
      .toDecimalPlaces(2, 4);

  const valorCreator =
    valorBruto.minus(valorFootera);

  const eventoId =
    snapshot.tipo === "EVENTO"
      ? snapshot.recursoId
      : null;

  const aulaAoVivoId =
    snapshot.tipo === "AULA_AO_VIVO"
      ? snapshot.recursoId
      : null;

  const existentes =
    await tx.creatorVenda.findMany({
      where: {
        pagamentoId: pagamento.id,
      },
    });

  if (
    existentes.length > 1 ||

    existentes.some(
      venda =>
        venda.provider !== "PAGAMENTO" ||
        venda.providerRef !== pagamento.id
    )
  ) {
    throw new Error(
      "BILLING_CREATOR_RECURSO_VENDA_CONFLITANTE"
    );
  }

  const venda =
    await tx.creatorVenda.upsert({
      where: {
        provider_providerRef: {
          provider: "PAGAMENTO",
          providerRef: pagamento.id,
        },
      },
      update: {},
      create: {
        creatorId: snapshot.creatorId,
        compradorId: pagamento.usuarioId,
        pagamentoId: pagamento.id,
        eventoId,
        aulaAoVivoId,
        tituloRecurso:
          snapshot.tituloRecurso,
        valorBruto,
        percentualFootera: percentual,
        valorFootera,
        valorCreator,
        status: "CONFIRMADA",
        provider: "PAGAMENTO",
        providerRef: pagamento.id,
        pagoEm: pagamento.pagoEm,
        meta: {
        ...(ambiente === "QA"
            ? {
                testeVendaCreatorGrupo3: true,
            }
            : {
                ambienteCreatorRecurso: "REAL",
            }),

        comissaoRecursoV1: snapshot,
        },
      },
    });

  if (
    venda.creatorId !== snapshot.creatorId ||

    venda.compradorId !== pagamento.usuarioId ||

    venda.pagamentoId !== pagamento.id ||

    venda.eventoId !== eventoId ||

    venda.aulaAoVivoId !== aulaAoVivoId ||

    venda.metodologiaId !== null ||

    venda.metodologiaAvulsaId !== null ||

    venda.tituloRecurso !== snapshot.tituloRecurso ||

    venda.status !== "CONFIRMADA" ||

    !venda.valorBruto.equals(valorBruto) ||

    !venda.percentualFootera.equals(percentual) ||

    !venda.valorFootera.equals(valorFootera) ||

    !venda.valorCreator.equals(valorCreator)
  ) {
    throw new Error(
      "BILLING_CREATOR_RECURSO_VENDA_DIVERGENTE"
    );
  }

  return venda;
}

export async function registrarComissaoRecursoQaTx(
  tx: Prisma.TransactionClient,
  pagamento: Pagamento,
) {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "BILLING_CREATOR_RECURSO_QA_DISABLED"
    );
  }

  return registrarComissaoRecursoInternaTx(
    tx,
    pagamento,
    "QA"
  );
}

export async function registrarComissaoRecursoTx(
  tx: Prisma.TransactionClient,
  pagamento: Pagamento,
) {
  return registrarComissaoRecursoInternaTx(
    tx,
    pagamento,

    process.env.NODE_ENV === "production"
      ? "REAL"
      : "QA"
  );
}