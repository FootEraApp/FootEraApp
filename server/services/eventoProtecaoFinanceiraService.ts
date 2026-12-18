import type { Prisma } from "@prisma/client";

function extrairPlanosBundle(
  meta: Prisma.JsonValue | null,
): string[] | null {
  if (
    !meta ||
    typeof meta !== "object" ||
    Array.isArray(meta)
  ) {
    return null;
  }

  const extrair = (
    items: Prisma.JsonValue | undefined,
  ): string[] | null => {
    if (
      !Array.isArray(items) ||
      items.length === 0
    ) {
      return null;
    }

    const planos: string[] = [];

    for (const item of items) {
      if (
        !item ||
        typeof item !== "object" ||
        Array.isArray(item) ||
        typeof item.planoId !== "string" ||
        !item.planoId.trim()
      ) {
        return null;
      }

      planos.push(item.planoId.trim());
    }

    return planos;
  };

  const bundle = extrair(meta.bundleItems);

  const financeiro = meta.financeiroV1;

  if (
    financeiro === undefined ||
    financeiro === null
  ) {
    return bundle;
  }

  if (
    typeof financeiro !== "object" ||
    Array.isArray(financeiro)
  ) {
    return null;
  }

  const itensFinanceiros =
    extrair(financeiro.items);

  if (!bundle || !itensFinanceiros) {
    return null;
  }

  const a = [...bundle].sort();
  const b = [...itensFinanceiros].sort();

  if (
    a.length !== b.length ||
    a.some((plano, i) => plano !== b[i])
  ) {
    return null;
  }

  return bundle;
}

export async function consultarHistoricoFinanceiroRecurso(
  tx: Prisma.TransactionClient,
  args: {
    eventoId?: string | null;
    aulaAoVivoId?: string | null;
  },
) {
  const eventoId = args.eventoId ?? null;
  const aulaAoVivoId = args.aulaAoVivoId ?? null;

  const recursosIds: string[] = [];
  const planos: string[] = [];

  if (eventoId) {
    recursosIds.push(eventoId);
    planos.push(`EVENTO:${eventoId}`);
  }

  if (aulaAoVivoId) {
    recursosIds.push(aulaAoVivoId);
    planos.push(`AULA_AO_VIVO:${aulaAoVivoId}`);
  }

  if (planos.length === 0) {
    throw new Error(
      "RECURSO_FINANCEIRO_INVALIDO"
    );
  }

  const filtrosBundle: Prisma.PagamentoWhereInput[] =
    planos.flatMap((planoId) => [
      {
        plano: "BUNDLE",
        meta: {
          path: ["bundleItems"],
          array_contains: [{ planoId }],
        },
      },
      {
        plano: "BUNDLE",
        meta: {
          path: ["financeiroV1", "items"],
          array_contains: [{ planoId }],
        },
      },
    ]);

  const pagamentos =
    await tx.pagamento.findMany({
      where: {
        OR: [
          {
            plano: {
              in: planos,
            },
          },
          ...filtrosBundle,
          {
            beneficios: {
              some: {
                recursoId: {
                  in: recursosIds,
                },
              },
            },
          },
        ],
      },
      select: {
        id: true,
        status: true,
        plano: true,
        reembolsadoEm: true,
      },
    });

  const beneficios =
    await tx.pagamentoBeneficio.count({
      where: {
        recursoId: {
          in: recursosIds,
        },
      },
    });

  const filtrosPendencia: Prisma.BillingPendenciaEventoWhereInput[] =
    [];

  if (eventoId) {
    filtrosPendencia.push({ eventoId });
  }

  if (aulaAoVivoId) {
    filtrosPendencia.push({ aulaAoVivoId });
  }

  const pendencias =
    await tx.billingPendenciaEvento.count({
      where: {
        OR: filtrosPendencia,
      },
    });

  const cancelamentosFinanceiros =
    await tx.billingCancelamentoRecurso.count({
        where: {
        OR: [
            ...(eventoId
            ? [{ eventoId }]
            : []),

            ...(aulaAoVivoId
            ? [{ aulaAoVivoId }]
            : []),
        ],

        status: {
            not: "ESTORNO_CONFIRMADO",
        },
        },
    });

  const evento = eventoId
    ? await tx.evento.findUnique({
        where: { id: eventoId },
        select: { criadoEm: true },
        })
    : null;

    const aula = aulaAoVivoId
    ? await tx.aulaAoVivo.findUnique({
        where: { id: aulaAoVivoId },
        select: { criadoEm: true },
        })
    : null;

    const datasCriacao = [
    evento?.criadoEm,
    aula?.criadoEm,
    ].filter(
    (data): data is Date =>
        data instanceof Date
    );

    const dataCriacaoMaisAntiga =
    datasCriacao.length > 0
        ? new Date(
            Math.min(
            ...datasCriacao.map(
                data => data.getTime()
            )
            )
        )
        : null;

  const bundlesEmAberto =
    await tx.pagamento.findMany({
      where: {
        plano: "BUNDLE",
        status: {
            in: [
            "PENDENTE",
            "APROVADO",
            ],
        },
        },
        select: {
          id: true,
          meta: true,
          criadoEm: true,
        },
    });

    const bundlesSemIdentificacao =
      bundlesEmAberto.filter(
        pagamento =>
          extrairPlanosBundle(
            pagamento.meta
          ) === null &&
          (
            !dataCriacaoMaisAntiga ||
            pagamento.criadoEm >=
              dataCriacaoMaisAntiga
          )
      );

    const bundlesRelacionados =
      bundlesEmAberto.filter(
          pagamento => {
          const itens =
              extrairPlanosBundle(
              pagamento.meta
              );

        return (
            itens !== null &&
            itens.some(
            plano => planos.includes(plano)
            )
        );
        }
    );

  const pendentes = pagamentos.filter(
    pagamento =>
      pagamento.status === "PENDENTE"
  ).length;

  const aprovados = pagamentos.filter(
    pagamento =>
      pagamento.status === "APROVADO"
  ).length;

  return {
    possuiHistorico:
        pagamentos.length > 0 ||
        beneficios > 0 ||
        pendencias > 0 ||
        bundlesRelacionados.length > 0 ||
        cancelamentosFinanceiros > 0,

    possuiHistoricoIndeterminado:
        bundlesSemIdentificacao.length > 0,

    bundlesSemIdentificacao:
        bundlesSemIdentificacao.length,

    bundlesRelacionados:
        bundlesRelacionados.length,

    pagamentosRelacionados:
        pagamentos.map(pagamento => ({
        id: pagamento.id,
        plano: pagamento.plano,
        status: pagamento.status,
        reembolsadoEm: pagamento.reembolsadoEm,
        })),

    pagamentos: pagamentos.length,
    pagamentosPendentes: pendentes,
    pagamentosAprovados: aprovados,
    beneficios,
    pendencias,
    cancelamentosFinanceiros,
    };
}

export async function exigirRecursoSemHistoricoFinanceiro(
  tx: Prisma.TransactionClient,
  args: {
    eventoId?: string | null;
    aulaAoVivoId?: string | null;
  },
): Promise<void> {
  const historico =
    await consultarHistoricoFinanceiroRecurso(
      tx,
      args,
    );

  if (
    historico.possuiHistorico ||
    historico.possuiHistoricoIndeterminado
    ) {
    throw new Error(
        "RECURSO_COM_HISTORICO_FINANCEIRO"
    );
    }
}