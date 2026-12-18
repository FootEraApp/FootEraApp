import type { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import {
  identificarAlteracoesEvento,
  montarMensagemAlteracoesEvento,
} from "./eventoAlteracoesService.js";
import {
  distribuirNotificacaoPersistida,
} from "../controllers/notificacoesController.js";

type DadosEvento =
  Parameters<
    typeof identificarAlteracoesEvento
  >[0];

type Params = {
  eventoId?: string | null;
  aulaId?: string | null;

  actorId: string;

  titulo: string;
  organizador: string;

  anterior: DadosEvento;
  atual: DadosEvento;
};

// Regra compartilhada: alterações, lembretes e início da live.
export async function listarDestinatariosNotificacaoEventoTx(
  tx: Prisma.TransactionClient,
  params: Pick<Params, "eventoId" | "aulaId"> & {
    actorId?: string;
    incluirOrganizadores?: boolean;
  },
) {
  if (!params.eventoId && !params.aulaId) {
    throw new Error("NOTIFICACAO_EVENTO_RECURSO_INVALIDO");
  }
  const eventoVinculado = params.aulaId
    ? await tx.evento.findUnique({
        where: {
            aulaAoVivoId: params.aulaId,
        },

        select: {
            id: true,
        },
        })
    : null;

  const eventoIdEfetivo =
    params.eventoId ??
    eventoVinculado?.id ??
    null;

  const eventoComAula =
    !params.aulaId && eventoIdEfetivo
      ? await tx.evento.findUnique({
          where: {
            id: eventoIdEfetivo,
          },

          select: {
            aulaAoVivoId: true,
          },
        })
      : null;

  const aulaIdEfetivo =
    params.aulaId ??
    eventoComAula?.aulaAoVivoId ??
    null;

  const destinatarios = new Set<string>();

  let nomeOrganizadorLive: string | null = null;
  let criadorLiveId: string | null = null;

  if (eventoIdEfetivo) {
    const inscritos =
      await tx.inscricaoEvento.findMany({
        where: {
          eventoId: eventoIdEfetivo,

          status: {
            in: [
              "CONFIRMADA",
              "PENDENTE",
            ],
          },
        },

        select: {
          usuarioId: true,
        },
      });

    for (const inscrito of inscritos) {
      destinatarios.add(
        inscrito.usuarioId
      );
    }

    const convocacoes =
        await tx.eventoConvocado.findMany({
            where: {
            eventoId: eventoIdEfetivo,

            status: {
                in: [
                "PENDENTE",
                "CONFIRMADO",
                ],
            },
            },

            select: {
            atletaId: true,
            },
        });

        const atletasConvocadosIds = [
        ...new Set(
            convocacoes.map(
            convocacao => convocacao.atletaId
            )
        ),
        ];

        if (atletasConvocadosIds.length > 0) {
        const atletas =
            await tx.atleta.findMany({
            where: {
                id: {
                in: atletasConvocadosIds,
                },

                usuario: {
                deletedAt: null,
                blockedAt: null,
                status: "ATIVO",
                },
            },

            select: {
                usuarioId: true,
            },
            });

        for (const atleta of atletas) {
            destinatarios.add(
            atleta.usuarioId
            );
        }

        const responsaveis =
            await tx.responsavelAtleta.findMany({
            where: {
                atletaId: {
                in: atletasConvocadosIds,
                },

                status: "ATIVO",

                principal: true,

                revogadoEm: null,

                responsavel: {
                deletedAt: null,
                blockedAt: null,
                verified: true,
                status: "ATIVO",

                papeis: {
                    some: {
                    papel: "Responsavel",
                    status: "ATIVO",
                    },
                },
                },
            },

            select: {
                responsavelUsuarioId: true,
            },
            });

        for (const responsavel of responsaveis) {
            destinatarios.add(
            responsavel.responsavelUsuarioId
            );
        }
        }
  }

  if (aulaIdEfetivo) {
    const respostasRecusadas =
      await tx.aulaAoVivoConviteResposta.findMany({
        where: {
          aulaAoVivoId: aulaIdEfetivo,

          status: "RECUSADO",
        },

        select: {
          usuarioId: true,
        },
      });

    const convidadosRecusados = new Set(
      respostasRecusadas.map(
        resposta => resposta.usuarioId
      )
    );

    const acessosAtivos =
        await tx.aulaAoVivoAcesso.findMany({
        where: {
            aulaAoVivoId: aulaIdEfetivo,

            status: "ATIVO",

            OR: [
            {
                expiraEm: null,
            },

            {
                expiraEm: {
                gt: new Date(),
                },
            },
            ],
        },

        select: {
            usuarioId: true,
        },
        });

    for (const acesso of acessosAtivos) {
        destinatarios.add(
        acesso.usuarioId
        );
    }

    const convidados =
      await tx.aulaAoVivoConvidado.findMany({
        where: {
          aulaAoVivoId: aulaIdEfetivo,

          usuarioId: {
            not: null,
          },
        },

        select: {
          usuarioId: true,
        },
      });

    for (const convidado of convidados) {
      if (
        convidado.usuarioId &&
        !convidadosRecusados.has(
          convidado.usuarioId
        )
      ) {
        destinatarios.add(
          convidado.usuarioId
        );
      }
    }

    const aula =
      await tx.aulaAoVivo.findUnique({
        where: {
          id: aulaIdEfetivo,
        },

        select: {
            convidadoUsuarioId: true,
            criadorUsuarioId: true,
            contextoOrganizacaoId: true,
            metodologiaId: true,
            metodologiaAvulsaId: true,
            metodologia: { select: { criadorUsuarioId: true } },
            metodologiaAvulsa: { select: { criadorUsuarioId: true } },
            criadorUsuario: {
                select: {
                nome: true,
                },
            },
        },
      });

    criadorLiveId =
    aula?.criadorUsuarioId ?? null;

    if (aula?.contextoOrganizacaoId) {
    const organizacao =
        await tx.organizacao.findUnique({
        where: {
            id: aula.contextoOrganizacaoId,
        },

        select: {
            nome: true,
        },
        });

    nomeOrganizadorLive =
        organizacao?.nome ?? null;
    }

    if (!nomeOrganizadorLive) {
    nomeOrganizadorLive =
        aula?.criadorUsuario?.nome ?? null;
    }

    if (
    aula?.metodologiaAvulsaId ||
    aula?.metodologiaId
    ) {
    const assinantes =
        await tx.metodologiaAssinante.findMany({
        where: {
            ...(aula.metodologiaAvulsaId
            ? {
                metodologiaAvulsaId:
                    aula.metodologiaAvulsaId,
                }
            : {
                metodologiaId:
                    aula.metodologiaId!,
                }),

            status: {
            in: [
                "ATIVA",
                "CONCLUIDA",
            ],
            },

            OR: [
            {
                expiraEm: null,
            },

            {
                expiraEm: {
                gt: new Date(),
                },
            },
            ],
        },

        select: {
            usuarioId: true,
        },
        });

    for (const assinante of assinantes) {
        destinatarios.add(
        assinante.usuarioId
        );
    }
    }

    if (
      aula?.convidadoUsuarioId &&
      !convidadosRecusados.has(
        aula.convidadoUsuarioId
      )
    ) {
      destinatarios.add(
        aula.convidadoUsuarioId
      );
    }

    if (params.incluirOrganizadores) {
      for (const id of [
        aula?.criadorUsuarioId,
        aula?.metodologia?.criadorUsuarioId,
        aula?.metodologiaAvulsa?.criadorUsuarioId,
      ]) {
        if (id) destinatarios.add(id);
      }
    }
  }

  const planos = [
    ...(eventoIdEfetivo
      ? [`EVENTO:${eventoIdEfetivo}`]
      : []),

    ...(aulaIdEfetivo
      ? [`AULA_AO_VIVO:${aulaIdEfetivo}`]
      : []),
  ];

  const filtrosBeneficios: Prisma.PagamentoBeneficioWhereInput[] = [
    ...(eventoIdEfetivo
        ? [{
            tipo: "EVENTO" as const,

            recursoId: eventoIdEfetivo,

            itemKey: `EVENTO:${eventoIdEfetivo}`,
        }]
        : []),

    ...(aulaIdEfetivo
        ? [{
            tipo: "AULA_AO_VIVO" as const,

            recursoId: aulaIdEfetivo,

            itemKey: `AULA_AO_VIVO:${aulaIdEfetivo}`,
        }]
        : []),
    ];

    const compradores =
    await tx.pagamento.findMany({
        where: {
        status: "APROVADO",

        reembolsadoEm: null,

        canceladoEm: null,

        OR: [
            // Compras com benefício financeiro válido.
            {
            beneficios: {
                some: {
                revogadoEm: null,

                OR: filtrosBeneficios,
                },
            },
            },

            // Compatibilidade com compras diretas
            // antigas que ainda não possuem benefício.
            {
            plano: {
                in: planos,
            },

            beneficios: {
                none: {},
            },
            },
        ],
        },

        select: {
        id: true,

        usuarioId: true,

        beneficios: {
            where: {
            revogadoEm: null,

            OR: filtrosBeneficios,
            },

            select: {
            usuarioId: true,
            },
        },
        },
    });

  const cancelamentosFinanceiros =
    compradores.length > 0
        ? await tx.billingCancelamentoRecurso.findMany({
            where: {
            pagamentoId: {
                in: compradores.map(
                comprador => comprador.id
                ),
            },
            },

            select: {
            pagamentoId: true,
            },
        })
        : [];

    const pagamentosEmCancelamento =
    new Set(
        cancelamentosFinanceiros.map(
        cancelamento =>
            cancelamento.pagamentoId
        )
    );

    for (const comprador of compradores) {
        if (
            pagamentosEmCancelamento.has(
            comprador.id
            )
        ) {
            continue;
        }

        const possuiBeneficios =
            comprador.beneficios.length > 0;

        const possuiBeneficioProprio =
            comprador.beneficios.some(
            beneficio =>
                beneficio.usuarioId ===
                comprador.usuarioId
            );

        if (
            possuiBeneficios &&
            !possuiBeneficioProprio
        ) {
            continue;
        }

        destinatarios.add(
            comprador.usuarioId
        );
        }

  if (eventoIdEfetivo) {
    const eventoResponsavel = await tx.evento.findUnique({
      where: { id: eventoIdEfetivo },
      select: {
        creatorUsuarioId: true,
        clube: { select: { usuarioId: true } },
        escolinha: { select: { usuarioId: true } },
      },
    });

    if (params.incluirOrganizadores) {
      for (const id of [
        eventoResponsavel?.creatorUsuarioId,
        eventoResponsavel?.clube?.usuarioId,
        eventoResponsavel?.escolinha?.usuarioId,
      ]) {
        if (id) destinatarios.add(id);
      }
    } else if (eventoResponsavel?.creatorUsuarioId) {
      destinatarios.delete(eventoResponsavel.creatorUsuarioId);
    }
  }

  if (!params.incluirOrganizadores && criadorLiveId) {
    destinatarios.delete(criadorLiveId);
  }
  if (params.actorId) destinatarios.delete(params.actorId);

  const usuariosValidos =
    await tx.usuario.findMany({
      where: {
        id: {
          in: [...destinatarios],
        },

        status: "ATIVO",
        deletedAt: null,
        blockedAt: null,
      },

      select: {
        id: true,
      },
    });

  return { eventoIdEfetivo, nomeOrganizadorLive, usuariosValidos };
}

export async function registrarNotificacoesAlteracaoTx(
  tx: Prisma.TransactionClient,
  params: Params,
): Promise<string[]> {
  const alteracoes =
    identificarAlteracoesEvento(
      params.anterior,
      params.atual
    );

  if (alteracoes.length === 0) {
    return [];
  }

  if (!params.eventoId && !params.aulaId) {
    throw new Error(
      "NOTIFICACAO_EVENTO_RECURSO_INVALIDO"
    );
  }

  const {
    eventoIdEfetivo,
    nomeOrganizadorLive,
    usuariosValidos,
  } = await listarDestinatariosNotificacaoEventoTx(tx, params);

  if (usuariosValidos.length === 0) return [];

  const eventoOrganizador =
    eventoIdEfetivo
        ? await tx.evento.findUnique({
            where: {
            id: eventoIdEfetivo,
            },

            select: {
            clube: {
                select: {
                nome: true,
                },
            },

            escolinha: {
                select: {
                nome: true,
                },
            },

            federacao: {
                select: {
                nome: true,
                },
            },

            marca: {
                select: {
                nome: true,
                },
            },

            organizacao: {
            select: {
                nome: true,
            },
            },

            creatorUsuarioId: true,
            },
        })
        : null;

    const creatorEvento =
        eventoOrganizador?.creatorUsuarioId
            ? await tx.usuario.findUnique({
                where: {
                id: eventoOrganizador.creatorUsuarioId,
                },

                select: {
                nome: true,
                },
            })
            : null;

  const nomeOrganizador =
    eventoOrganizador?.organizacao?.nome ||
    eventoOrganizador?.clube?.nome ||
    eventoOrganizador?.escolinha?.nome ||
    eventoOrganizador?.federacao?.nome ||
    eventoOrganizador?.marca?.nome ||
    nomeOrganizadorLive ||
    creatorEvento?.nome ||
    params.organizador;

  const mensagem =
    montarMensagemAlteracoesEvento({
      titulo: params.titulo,
      organizador: nomeOrganizador,
      ehLive: Boolean(params.aulaId),
      alteracoes,
    });

  const tituloNotificacao =
    params.aulaId
      ? "Live atualizada"
      : "Evento atualizado";

  const link = eventoIdEfetivo
    ? `/eventos/${encodeURIComponent(
        eventoIdEfetivo
        )}`
    : `/learning/live?aulaId=${encodeURIComponent(
        params.aulaId!
        )}`;

  const edicaoId = randomUUID();

  const notificacoes =
    usuariosValidos.map(usuario => ({
      id: randomUUID(),

      usuarioId: usuario.id,

      actorId: params.actorId,

      titulo: tituloNotificacao,

      mensagem,

      tipo: "EVENTO" as const,

      link,

      lida: false,

      agrupamentoKey:
        `EVENTO_ALTERADO:${edicaoId}:${usuario.id}`,
    }));

  await tx.notificacao.createMany({
    data: notificacoes,
  });

  return notificacoes.map(
    notificacao => notificacao.id
  );
}

export async function distribuirNotificacoesAlteracao(
  ids: string[],
): Promise<void> {
  const tamanhoLote = 10;

  for (
    let inicio = 0;
    inicio < ids.length;
    inicio += tamanhoLote
  ) {
    const lote = ids.slice(
      inicio,
      inicio + tamanhoLote
    );

    const resultados =
        await Promise.allSettled(
            lote.map(id =>
            distribuirNotificacaoPersistida(id)
            )
        );

        resultados.forEach((resultado, indice) => {
        if (resultado.status === "rejected") {
            console.error(
            "[EVENTO_NOTIFICACAO_DISTRIBUICAO]",

            {
                notificacaoId: lote[indice],

                erro:
                resultado.reason instanceof Error
                    ? resultado.reason.message
                    : "ERRO_NAO_CLASSIFICADO",
            }
            );
        }
        });
  }
}

export async function registrarNotificacoesConvocacaoResponsaveisTx(
  tx: Prisma.TransactionClient,
  params: { eventoId: string; turmaId: string; actorId: string },
): Promise<string[]> {
  const evento = await tx.evento.findUniqueOrThrow({
    where: { id: params.eventoId },
    select: { titulo: true },
  });
  const convocacoes = await tx.eventoConvocado.findMany({
    where: {
      eventoId: params.eventoId,
      turmaId: params.turmaId,
      status: { in: ["PENDENTE", "CONFIRMADO"] },
    },
    select: { id: true, atletaId: true },
  });
  if (!convocacoes.length) return [];
  const responsaveis = await tx.responsavelAtleta.findMany({
    where: {
      atletaId: { in: convocacoes.map(c => c.atletaId) },
      status: "ATIVO",
      principal: true,
      revogadoEm: null,
      responsavel: {
        status: "ATIVO", verified: true, deletedAt: null, blockedAt: null,
        papeis: { some: { papel: "Responsavel", status: "ATIVO" } },
      },
      atleta: {
        usuario: { status: "ATIVO", deletedAt: null, blockedAt: null },
      },
    },
    select: {
      atletaId: true,
      responsavelUsuarioId: true,
      atleta: { select: { usuario: { select: { nome: true } } } },
    },
  });
  const dados = convocacoes.flatMap(c =>
    responsaveis.filter(r =>
      r.atletaId === c.atletaId && r.responsavelUsuarioId !== params.actorId
    ).map(r => ({
      id: randomUUID(),
      usuarioId: r.responsavelUsuarioId,
      actorId: params.actorId,
      tipo: "CONVOCACAO" as const,
      titulo: `Convocação: ${evento.titulo}`,
      mensagem: `${r.atleta.usuario.nome} foi convocado(a) para "${evento.titulo}". Acesse o evento para responder.`,
      link: `/evento/${encodeURIComponent(params.eventoId)}`,
      lida: false,
      agrupamentoKey: `CONVOCACAO_RESPONSAVEL:${c.id}:${r.responsavelUsuarioId}`,
    }))
  );
  if (!dados.length) return [];
  await tx.notificacao.createMany({ data: dados, skipDuplicates: true });
  const novas = await tx.notificacao.findMany({
    where: { id: { in: dados.map(n => n.id) } },
    select: { id: true },
  });
  return novas.map(n => n.id);
}
