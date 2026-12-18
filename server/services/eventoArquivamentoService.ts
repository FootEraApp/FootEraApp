import { EventoStatus, Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import {
  getActiveContext,
} from "./activeContext.js";
import {
  canPermission,
} from "./permissions.js";
import {
  consultarHistoricoFinanceiroRecurso,
} from "./eventoProtecaoFinanceiraService.js";
import {
  solicitarRevogacaoTransmissaoTx,
} from "./liveTransmissaoSessaoService.js";
import { podeArquivarCancelamentoFinanceiroQaTx, podeArquivarCancelamentoFinanceiroRealTx } from "./eventoArquivamentoFinanceiroQaService.js";

export class EventoArquivamentoError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode = 409
  ) {
    super(message);
    this.name = "EventoArquivamentoError";
  }
}

type ArquivarParams = {
  usuarioId: string;
} & (
  | {
      eventoId: string;
      aulaAoVivoId?: never;
    }
  | {
      eventoId?: never;
      aulaAoVivoId: string;
    }
);

export async function arquivarEventoOuLive(
  params: ArquivarParams
) {
  const { usuarioId } = params;

  if (!usuarioId) {
    throw new EventoArquivamentoError(
      "AUTH_REQUIRED",
      "Usuário não autenticado.",
      401
    );
  }

  try {
    return await prisma.$transaction(
      async (tx) => {
        let eventoId = params.eventoId ?? null;
        let aulaId = params.aulaAoVivoId ?? null;

        // Lives vinculadas devem ser arquivadas
        // pelo fluxo autorizado de eventos.
        if (aulaId && !eventoId) {
        const vinculado = await tx.evento.findUnique({
            where: {
            aulaAoVivoId: aulaId,
            },
            select: {
            id: true,
            },
        });

        if (vinculado) {
            throw new EventoArquivamentoError(
            "LIVE_VINCULADA_A_EVENTO",
            "Apague esta live pelo gerenciamento do evento vinculado."
            );
        }
        }

        // Bloquear o evento antes de verificar inscrições.
        if (eventoId) {
          await tx.$queryRaw`
            SELECT "id"
            FROM "Evento"
            WHERE "id" = ${eventoId}
            FOR UPDATE
          `;
        }

        const evento = eventoId
          ? await tx.evento.findUnique({
              where: {
                id: eventoId,
              },
            })
          : null;

        if (eventoId && !evento) {
          throw new EventoArquivamentoError(
            "EVENTO_NOT_FOUND",
            "Evento não encontrado.",
            404
          );
        }

        if (evento?.aulaAoVivoId) {
          aulaId = evento.aulaAoVivoId;
        }

        // Bloquear a live antes de verificar seu estado.
        if (aulaId) {
          await tx.$queryRaw`
            SELECT "id"
            FROM "AulaAoVivo"
            WHERE "id" = ${aulaId}
            FOR UPDATE
          `;
        }

        const aula = aulaId
          ? await tx.aulaAoVivo.findUnique({
              where: {
                id: aulaId,
              },
            })
          : null;

        if (aulaId && !aula) {
          throw new EventoArquivamentoError(
            "AULA_AO_VIVO_NOT_FOUND",
            "Live não encontrada.",
            404
          );
        }

        if (!evento && !aula) {
          throw new EventoArquivamentoError(
            "RECURSO_NOT_FOUND",
            "Evento ou live não encontrado.",
            404
          );
        }

        const contexto =
          await getActiveContext(
            usuarioId,
            tx,
          );

        const negar = () => {
          throw new EventoArquivamentoError(
            "ARQUIVAMENTO_PERMISSAO_NEGADA",
            "Seu perfil ativo não possui mais permissão para apagar este conteúdo.",
            403,
          );
        };

        if (!contexto) {
          return negar();
        }

        if (evento) {
          if (
            !(await canPermission(
              usuarioId,
              "CRIAR_EVENTO",
              tx,
            ))
          ) {
            negar();
          }

          if (contexto.kind === "ORGANIZATION") {
            if (
              !contexto.organizationId ||
              evento.organizacaoId !==
                contexto.organizationId
            ) {
              negar();
            }

            const legacyId =
              contexto.legacyOrganizationId;

            const tipo =
              String(contexto.organizationType);

            const mesmoLegado =
              Boolean(legacyId) &&
              (
                (tipo === "CLUBE" &&
                  evento.clubeId === legacyId) ||
                (tipo === "ESCOLA" &&
                  evento.escolinhaId === legacyId) ||
                (tipo === "MARCA" &&
                  evento.marcaId === legacyId) ||
                (tipo === "FEDERACAO" &&
                  evento.federacaoId === legacyId)
              );

            if (!mesmoLegado) {
              negar();
            }
          } else {
            if (
              evento.organizacaoId ||
              evento.creatorUsuarioId !== usuarioId ||
              String(evento.creatorTipo ?? "").toLowerCase() !==
                String(contexto.tipoUsuario).toLowerCase()
            ) {
              negar();
            }
          }
        }

        if (aula) {
          if (
            !(await canPermission(
              usuarioId,
              "CRIAR_AULA_AO_VIVO",
              tx,
            ))
          ) {
            negar();
          }

          if (contexto.kind === "ORGANIZATION") {
            if (
              aula.contextoKind !== "ORGANIZATION" ||
              !contexto.organizationId ||
              aula.contextoOrganizacaoId !==
                contexto.organizationId ||
              !contexto.legacyOrganizationId ||
              aula.contextoLegacyOrganizationId !==
                contexto.legacyOrganizationId ||
              String(aula.contextoTipo) !==
                String(contexto.organizationType)
            ) {
              negar();
            }
          } else {
            const perfilId =
              contexto.profileId ??
              contexto.tipoUsuarioId;

            if (
              !perfilId ||
              aula.criadorUsuarioId !== usuarioId ||
              aula.contextoKind !== "PERSONAL" ||
              aula.contextoPerfilId !== perfilId ||
              String(aula.contextoTipo ?? "").toLowerCase() !==
                String(contexto.tipoUsuario).toLowerCase()
            ) {
              negar();
            }
          }
        }

        const agora = new Date();

        const jaArquivado =
          (!evento || evento.arquivadoEm !== null) &&
          (!aula || aula.arquivadoEm !== null);

        if (jaArquivado) {
          return {
            ok: true,
            jaArquivado: true,
            eventoId: evento?.id ?? null,
            aulaAoVivoId: aula?.id ?? null,
            clubeId: evento?.clubeId ?? null,
            escolinhaId: evento?.escolinhaId ?? null,
          };
        }

        if (aula?.status === "AO_VIVO") {
          throw new EventoArquivamentoError(
            "LIVE_EM_ANDAMENTO",
            "Finalize a transmissão antes de apagar a live."
          );
        }

        // Não arquivar conteúdos de metodologias
        // sem coordenar o acesso dos alunos.
        if (
          aula &&
          (
            aula.metodologiaId ||
            aula.metodologiaAvulsaId ||
            aula.estruturaId ||
            aula.estruturaAvulsaId ||
            aula.itemId ||
            aula.itemAvulsaId
          )
        ) {
          throw new EventoArquivamentoError(
            "LIVE_VINCULADA_METODOLOGIA",
            "Esta live pertence a uma metodologia."
          );
        }

        const historicoFinanceiro =
          await consultarHistoricoFinanceiroRecurso(
            tx,
            {
              eventoId: evento?.id ?? null,
              aulaAoVivoId: aula?.id ?? null,
            },
          );

        const possuiHistoricoFinanceiro =
          historicoFinanceiro.possuiHistorico ||
          historicoFinanceiro.possuiHistoricoIndeterminado;

        const argsFinanceiro = { eventoId: evento?.id ?? null, aulaAoVivoId: aula?.id ?? null };
        const financeiroResolvido = possuiHistoricoFinanceiro && (
          await podeArquivarCancelamentoFinanceiroQaTx(tx, argsFinanceiro, historicoFinanceiro) ||
          await podeArquivarCancelamentoFinanceiroRealTx(tx, argsFinanceiro, historicoFinanceiro)
        );

        if (possuiHistoricoFinanceiro && !financeiroResolvido) {
          throw new EventoArquivamentoError(
            "RECURSO_COM_HISTORICO_FINANCEIRO",
            "Existem pagamentos, benefícios ou pendências financeiras associados a este conteúdo. Conclua a análise financeira antes de apagá-lo."
          );
        }

        if (evento) {
          const inscricoes =
            await tx.inscricaoEvento.count({
              where: {
                eventoId: evento.id,
                status: {
                  not: "CANCELADA",
                },
              },
            });

          if (inscricoes > 0) {
            throw new EventoArquivamentoError(
              "EVENTO_COM_INSCRICOES",
              "Este evento possui inscrições que precisam ser tratadas antes do arquivamento."
            );
          }
        }

        if (aula) {
          const acessos =
            await tx.aulaAoVivoAcesso.count({
              where: {
                aulaAoVivoId: aula.id,
                ...(financeiroResolvido
                  ? { status: { not: "REVOGADO" } }
                  : !possuiHistoricoFinanceiro && aula.status === "CANCELADA" &&
                    !aula.iniciouEm && !aula.acessoPago && Number(aula.precoAcesso ?? 0) === 0
                    ? { NOT: { status: "REVOGADO", origem: "GRATUITO", OR: [{ valorPago: null }, { valorPago: 0 }] } }
                    : {}),
              },
            });

          if (acessos > 0) {
            throw new EventoArquivamentoError(
              "LIVE_COM_ACESSOS",
              "Esta live possui acessos concedidos."
            );
          }
        }

        // Uma live agendada passa a cancelada.
        // Uma live finalizada mantém seu histórico.
        if (aula && !aula.arquivadoEm) {
          if (
            aula.status === "AGENDADA" &&
            aula.iniciouEm
          ) {
            throw new EventoArquivamentoError(
              "LIVE_ESTADO_INCONSISTENTE",
              "A live possui registro de início."
            );
          }

          const aulaAlterada =
            await tx.aulaAoVivo.updateMany({
              where: {
                id: aula.id,
                arquivadoEm: null,
                status: aula.status,
              },
              data: {
                arquivadoEm: agora,
                arquivadoPorId: usuarioId,
                chatAtivo: false,

                ...(aula.status === "AGENDADA"
                  ? {
                      status: "CANCELADA" as const,
                      cancelouEm: agora,
                    }
                  : {}),
              },
            });

          if (aulaAlterada.count !== 1) {
            throw new EventoArquivamentoError(
              "LIVE_ESTADO_ALTERADO",
              "O estado da live foi alterado. Atualize a página."
            );
          }

          await solicitarRevogacaoTransmissaoTx(
            tx,
            aula.id,
            "LIVE_ARQUIVADA",
          );
        }

        // Evento aberto passa a cancelado.
        // Evento cancelado ou encerrado mantém o status.
        if (evento && !evento.arquivadoEm) {
          const eventoAlterado =
            await tx.evento.updateMany({
              where: {
                id: evento.id,
                arquivadoEm: null,
                status: evento.status,
              },
              data: {
                arquivadoEm: agora,
                arquivadoPorId: usuarioId,

                ...(evento.status === EventoStatus.ABERTO
                  ? {
                      status: EventoStatus.CANCELADO,
                    }
                  : {}),
              },
            });

          if (eventoAlterado.count !== 1) {
            throw new EventoArquivamentoError(
              "EVENTO_ESTADO_ALTERADO",
              "O estado do evento foi alterado. Atualize a página."
            );
          }
        }

        return {
          ok: true,
          jaArquivado: false,
          arquivadoEm: agora,
          eventoId: evento?.id ?? null,
          aulaAoVivoId: aula?.id ?? null,
          clubeId: evento?.clubeId ?? null,
          escolinhaId: evento?.escolinhaId ?? null,
        };
      },
      {
        isolationLevel:
          Prisma.TransactionIsolationLevel.Serializable,
      }
    );
  } catch (erro) {
    if (
      erro instanceof
        Prisma.PrismaClientKnownRequestError &&
      (erro.code === "P2034" ||
          (erro.code === "P2010" && String(erro.meta?.code ?? "") === "55P03"))
    ) {
      throw new EventoArquivamentoError(
        "ARQUIVAMENTO_CONCORRENTE",
        "Outra operação está modificando este conteúdo. Tente novamente."
      );
    }

    throw erro;
  }
}