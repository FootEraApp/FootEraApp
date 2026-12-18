import { Request, Response } from "express";
import { TipoMensagem, TipoMembro } from "@prisma/client";
import { AuthenticatedRequest } from "server/middlewares/auth.js";
import { recomputePontuacaoAtleta } from "server/services/recomputePontuacao.js";
import { prisma } from "../prisma.js";

type AuthedRequest = Request & { userId?: string };

export async function assignDesafioAoGrupo(req: AuthedRequest, res: Response) {
  try {
    const grupoId: string =
      (req.params as any)?.grupoId ?? (req.body as any)?.grupoId;
    const { desafioOficialId, prazo } = req.body as {
      desafioOficialId: string;
      prazo?: string;
    };

    const userId = req.userId;
    if (!userId) return res.status(401).json({ message: "unauthorized" });
    if (!grupoId || !desafioOficialId) {
      return res.status(400).json({ message: "grupoId e desafioOficialId são obrigatórios" });
    }

    const membro = await prisma.membroGrupo.findUnique({
      where: { grupoId_usuarioId: { grupoId, usuarioId: userId } },
    });
    if (!membro || membro.tipo !== TipoMembro.ADMIN) {
      return res.status(403).json({
        code: "SEM_PERMISSAO",
        message:
          "Somente administradores do grupo podem atribuir desafios.",
      });
    }

    const desafio = await prisma.desafioOficial.findUnique({
      where: { id: desafioOficialId },
    });
    if (!desafio) return res.status(404).json({ message: "Desafio não encontrado" });

    const pontosSnapshot = desafio.pontuacao ?? 0;

    const membrosAtletas = await prisma.membroGrupo.findMany({
      where: {
        grupoId,
        usuario: {
          atleta: {
            isNot: null,
          },
        },
      },
      select: {
        usuarioId: true,
      },
    });

    if (membrosAtletas.length === 0) {
      return res.status(400).json({
        code: "GRUPO_SEM_ATLETAS",
        message:
          "O grupo precisa possuir pelo menos um atleta para receber desafios.",
      });
    }

    const totalMembros = membrosAtletas.length;

    const assignment = await prisma.$transaction(async (tx) => {
      const criada = await tx.desafioEmGrupo.create({
        data: {
          membros: {
            connect: membrosAtletas.map((membro) => ({
              id: membro.usuarioId,
            })),
          },
          grupoId,
          desafioOficialId,
          criadoPorId: userId,
          dataExpiracao: prazo
            ? new Date(prazo)
            : desafio.prazoSubmissao ?? null,
          pontosSnapshot,
          bonus: pontosSnapshot * 2,
        },
        include: { desafioOficial: true },
      });

      await tx.mensagemGrupo.create({
        data: {
          grupoId,
          usuarioId: userId,
          tipo: TipoMensagem.GRUPO_DESAFIO,
          desafioEmGrupoId: criada.id,
          conteudo:
            `Desafio: ${criada.desafioOficial.titulo} • Prazo: ${
              criada.dataExpiracao
                ? criada.dataExpiracao.toISOString().slice(0, 10)
                : "sem prazo"
            } • Pontos: ${pontosSnapshot} • Enviaram: 0/${totalMembros}`,
          conteudoJson: {
            titulo: criada.desafioOficial.titulo,
            prazo: criada.dataExpiracao,
            pontos: pontosSnapshot,
            enviados: 0,
            total: totalMembros,
            linkSubmissao:
              `/submissao/grupo/${criada.grupoId}/${criada.desafioOficialId}` +
              `?deg=${encodeURIComponent(criada.id)}`,
            desafioId: criada.desafioOficialId,
          } as any,
        },
      });

      return criada;
    });

    res.json(assignment);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Falha ao criar desafio em grupo" });
  }
}

export async function submeterDesafioGrupo(
  req: AuthedRequest,
  res: Response
) {
  const userId = req.userId;

  if (!userId) {
    return res.status(401).json({
      code: "NAO_AUTENTICADO",
      message: "Faça login para enviar o desafio.",
    });
  }

  const {
    desafioEmGrupoId,
    desafioId,
    videoUrl,
    observacao,
  } = req.body ?? {};

  if (
    typeof desafioEmGrupoId !== "string" ||
    !desafioEmGrupoId.trim() ||
    typeof desafioId !== "string" ||
    !desafioId.trim() ||
    typeof videoUrl !== "string" ||
    !videoUrl.trim()
  ) {
    return res.status(400).json({
      code: "DADOS_INVALIDOS",
      message:
        "Desafio, atribuição e vídeo são obrigatórios.",
    });
  }

  try {
    const resultado = await prisma.$transaction(
      async (tx) => {
        // Bloqueia alterações concorrentes nesta atribuição
        // enquanto a transação estiver aberta.
        await tx.$queryRaw`
          SELECT id
          FROM "DesafioEmGrupo"
          WHERE id = ${desafioEmGrupoId}
          FOR UPDATE
        `;

        const assignment =
          await tx.desafioEmGrupo.findUnique({
            where: { id: desafioEmGrupoId },
            include: {
              desafioOficial: true,
              membros: {
                select: {
                  id: true,
                  atleta: {
                    select: {
                      id: true,
                    },
                  },
                },
              },
            },
          });

        if (!assignment) {
          throw new Error("ATRIBUICAO_NAO_ENCONTRADA");
        }

        if (
          assignment.desafioOficialId !== desafioId
        ) {
          throw new Error("DESAFIO_DIFERENTE");
        }

        if (assignment.status !== "ativo") {
          throw new Error("DESAFIO_INATIVO");
        }

        if (
          assignment.dataExpiracao &&
          new Date() > assignment.dataExpiracao
        ) {
          throw new Error("DESAFIO_EXPIRADO");
        }

        const participante = assignment.membros.find(
          (membro) => membro.id === userId
        );

        if (!participante || !participante.atleta) {
          throw new Error("USUARIO_FORA_DO_GRUPO");
        }

        const usuario = await tx.usuario.findUnique({
          where: { id: userId },
          select: {
            atleta: {
              select: { id: true },
            },
          },
        });

        const atletaId = usuario?.atleta?.id;

        if (!atletaId) {
          throw new Error("ATLETA_NAO_ENCONTRADO");
        }

        const anterior =
          await tx.submissaoDesafioEmGrupo.findUnique({
            where: {
              desafioEmGrupoId_usuarioId: {
                desafioEmGrupoId,
                usuarioId: userId,
              },
            },
            select: { id: true },
          });

        if (anterior) {
          throw new Error("DESAFIO_JA_ENVIADO");
        }

        const agora = new Date();

        const pontos = Math.max(
          0,
          Number(
            assignment.pontosSnapshot ??
            assignment.desafioOficial.pontuacao ??
            0
          )
        );

        const submissao =
          await tx.submissaoDesafio.create({
            data: {
              atletaId,
              usuarioId: userId,
              desafioId,
              videoUrl: videoUrl.trim(),
              observacao:
                typeof observacao === "string"
                  ? observacao
                  : undefined,
              aprovado: true,
            },
          });

        const submissaoGrupo =
          await tx.submissaoDesafioEmGrupo.create({
            data: {
              submissaoDesafioId: submissao.id,
              desafioEmGrupoId,
              usuarioId: userId,
              aprovado: true,
              dentroDoPrazo: true,
              pontosGanhos: pontos,
            },
          });

        const atletasDoGrupo = assignment.membros
          .filter((membro) => Boolean(membro.atleta?.id))
          .map((membro) => ({
            usuarioId: membro.id,
            atletaId: membro.atleta!.id,
          }));

        const usuarioIds = atletasDoGrupo.map(
          (membro) => membro.usuarioId
        );

        const total = usuarioIds.length;

        const enviados =
          await tx.submissaoDesafioEmGrupo.count({
            where: {
              desafioEmGrupoId,
              usuarioId: {
                in: usuarioIds,
              },
              aprovado: true,
              dentroDoPrazo: true,
              submissaoDesafio: {
                aprovado: true,
              },
            },
          });

        await tx.mensagemGrupo.create({
          data: {
            grupoId: assignment.grupoId,
            usuarioId: userId,
            tipo: TipoMensagem.GRUPO_DESAFIO,
            desafioEmGrupoId,
            conteudo:
              `Atualização: "${assignment.desafioOficial.titulo}" ` +
              `— ${enviados}/${total} concluíram.`,
            conteudoJson: {
              titulo: assignment.desafioOficial.titulo,
              enviados,
              total,
              desafioId,
              linkSubmissao:
                `/submissao/grupo/${assignment.grupoId}` +
                `/${desafioId}` +
                `?deg=${encodeURIComponent(desafioEmGrupoId)}`,
            } as any,
          },
        });

        let bonusConcedido = false;

        if (
          total > 0 &&
          enviados === total &&
          !assignment.bonusDado
        ) {
          const atualizado =
            await tx.desafioEmGrupo.updateMany({
              where: {
                id: desafioEmGrupoId,
                bonusDado: false,
              },
              data: {
                bonusDado: true,
              },
            });

          if (atualizado.count === 1) {
            const bonus = Math.max(
              0,
              Number(assignment.bonus ?? 0)
            );

            await tx.submissaoDesafioEmGrupo.updateMany({
              where: {
                desafioEmGrupoId,
                usuarioId: {
                  in: usuarioIds,
                },
                aprovado: true,
                dentroDoPrazo: true,
                submissaoDesafio: {
                  aprovado: true,
                },
                bonusRecebido: 0,
              },
              data: {
                pontosGanhos: {
                  increment: bonus,
                },
                bonusRecebido: {
                  increment: bonus,
                },
              },
            });

            await tx.mensagemGrupo.create({
              data: {
                grupoId: assignment.grupoId,
                usuarioId: userId,
                tipo: TipoMensagem.GRUPO_DESAFIO_BONUS,
                desafioEmGrupoId,
                conteudo:
                  `BÔNUS liberado! Todos concluíram ` +
                  `"${assignment.desafioOficial.titulo}". ` +
                  `+${bonus} pts por atleta.`,
                conteudoJson: {
                  titulo: assignment.desafioOficial.titulo,
                  bonus,
                } as any,
              },
            });

            bonusConcedido = true;
          }
        }

        const atletaIdsParaRecalcular =
          bonusConcedido
            ? atletasDoGrupo.map((membro) => membro.atletaId)
            : [atletaId];

        return {
          submissaoGrupo,
          bonusConcedido,
          atletaIdsParaRecalcular,
        };
      },
      {
        maxWait: 10000,
        timeout: 20000,
      }
    );

    // Recalcula depois de confirmar a transação.
    // Uma falha no recálculo não desfaz a submissão.
    const falhas: string[] = [];

    for (const atletaId of new Set(
      resultado.atletaIdsParaRecalcular
    )) {
      try {
        await recomputePontuacaoAtleta(atletaId);
      } catch (error) {
        console.error(
          "[submeterDesafioGrupo] Erro ao recalcular:",
          atletaId,
          error
        );

        falhas.push(atletaId);
      }
    }

    return res.status(201).json({
      ok: true,
      message: "Desafio enviado com sucesso.",
      submissao: resultado.submissaoGrupo,
      bonusConcedido: resultado.bonusConcedido,
      pontuacaoPendente: falhas.length > 0,
    });
  } catch (error: any) {
    const codigo = error?.message;

    if (
      codigo === "DESAFIO_JA_ENVIADO" ||
      error?.code === "P2002"
    ) {
      return res.status(409).json({
        code: "DESAFIO_JA_ENVIADO",
        message: "Você já enviou este desafio.",
      });
    }

    if (codigo === "USUARIO_FORA_DO_GRUPO") {
      return res.status(403).json({
        code: codigo,
        message: "Você não participa desta atribuição de desafio.",
      });
    }

    if (
      codigo === "DESAFIO_EXPIRADO" ||
      codigo === "DESAFIO_INATIVO"
    ) {
      return res.status(409).json({
        code: codigo,
        message:
          codigo === "DESAFIO_EXPIRADO"
            ? "O prazo deste desafio terminou."
            : "Este desafio não está ativo.",
      });
    }

    if (
      codigo === "ATRIBUICAO_NAO_ENCONTRADA" ||
      codigo === "DESAFIO_DIFERENTE" ||
      codigo === "ATLETA_NAO_ENCONTRADO"
    ) {
      return res.status(400).json({
        code: codigo,
        message:
          "Desafio ou atribuição inválidos.",
      });
    }

    console.error(
      "[submeterDesafioGrupo]",
      error
    );

    return res.status(500).json({
      code: "ERRO_SUBMISSAO",
      message:
        "Não foi possível enviar o desafio.",
    });
  }
}

export async function getDesafioEmGrupo(
  req: AuthedRequest,
  res: Response
) {
  try {
    const id = String(req.params.id ?? "");
    const usuarioId = req.userId;

    if (!usuarioId) {
      return res.status(401).json({
        code: "NAO_AUTENTICADO",
        message: "Faça login para acessar este desafio.",
      });
    }

    if (!id) {
      return res.status(400).json({
        code: "ID_OBRIGATORIO",
        message: "Informe a atribuição do desafio.",
      });
    }

    const atribuicao = await prisma.desafioEmGrupo.findUnique({
      where: { id },
      include: {
        membros: {
          select: {
            id: true,
          },
        },
        desafioOficial: true,
      },
    });

    if (!atribuicao) {
      return res.status(404).json({
        code: "DESAFIO_NAO_ENCONTRADO",
        message: "Desafio em grupo não encontrado.",
      });
    }

    const participante = atribuicao.membros.some(
      (membro) => membro.id === usuarioId
    );

    if (!participante) {
      return res.status(403).json({
        code: "NAO_PARTICIPANTE",
        message: "Você não participa desta atribuição de desafio.",
      });
    }

    const [enviados, total, minhaSubmissao] =
      await Promise.all([
        prisma.submissaoDesafioEmGrupo.count({
          where: {
            desafioEmGrupoId: id,
            usuarioId: {
              in: atribuicao.membros.map((membro) => membro.id),
            },
            aprovado: true,
            dentroDoPrazo: true,
            submissaoDesafio: { aprovado: true },
          },
        }),

        Promise.resolve(atribuicao.membros.length),

        prisma.submissaoDesafioEmGrupo.findUnique({
          where: {
            desafioEmGrupoId_usuarioId: {
              desafioEmGrupoId: id,
              usuarioId,
            },
          },
          select: {
            id: true,
            dataEnvio: true,
          },
        }),
      ]);

    return res.json({
      id: atribuicao.id,
      grupoId: atribuicao.grupoId,
      desafioId: atribuicao.desafioOficialId,
      titulo: atribuicao.desafioOficial.titulo,
      status: atribuicao.status,
      pontos:
        atribuicao.pontosSnapshot ??
        atribuicao.desafioOficial.pontuacao ??
        0,
      prazo: atribuicao.dataExpiracao,
      enviados,
      total,
      jaEnviado: Boolean(minhaSubmissao),
      minhaSubmissao,
    });
  } catch (error) {
    console.error(
      "[getDesafioEmGrupo] Erro:",
      error
    );

    return res.status(500).json({
      code: "ERRO_BUSCAR_DESAFIO",
      message: "Não foi possível carregar o desafio.",
    });
  }
}

export const progressoDesafioEmGrupo = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  try {
    const { desafioEmGrupoId } = req.params;

    const usuarioId = req.userId;

    if (!usuarioId) {
      return res.status(401).json({
        code: "NAO_AUTENTICADO",
        message: "Faça login para continuar.",
      });
    }

    if (!desafioEmGrupoId) {
      return res.status(400).json({
        code: "ID_OBRIGATORIO",
        message: "Informe o desafio.",
      });
    }

    const desafio = await prisma.desafioEmGrupo.findUnique({
      where: {
        id: desafioEmGrupoId,
      },
      select: {
        membros: {
          select: {
            id: true,
          },
        },
        id: true,
        grupoId: true,
      },
    });

    if (!desafio) {
      return res.status(404).json({
        code: "DESAFIO_NAO_ENCONTRADO",
        message: "Desafio em grupo não encontrado.",
      });
    }

    const participante = desafio.membros.some(
      (membro) => membro.id === usuarioId
    );

    if (!participante) {
      return res.status(403).json({
        code: "NAO_PARTICIPANTE",
        message: "Você não participa desta atribuição de desafio.",
      });
    }

    const participantes = desafio.membros.map((membro) => membro.id);
    const total = participantes.length;

    const enviados = await prisma.submissaoDesafioEmGrupo.count({
      where: {
        desafioEmGrupoId,
        usuarioId: { in: participantes },
        aprovado: true,
        dentroDoPrazo: true,
        submissaoDesafio: { aprovado: true },
      },
    });

    return res.json({
      enviados,
      total,
    });
  } catch (error) {
    console.error(
      "[progressoDesafioEmGrupo]",
      error
    );

    return res.status(500).json({
      code: "ERRO_BUSCAR_PROGRESSO",
      message:
        "Não foi possível carregar o progresso.",
    });
  }
};

// ============================================================
// MODERAÇÃO DE SUBMISSÕES DE DESAFIOS EM GRUPO
// ============================================================

type AcaoModeracaoDesafio =
  | "INVALIDAR"
  | "REVALIDAR";

async function moderarSubmissaoDesafioGrupo(
  req: AuthedRequest,
  res: Response,
  acao: AcaoModeracaoDesafio
) {
  const usuarioId = req.userId;
  const submissaoId = String(
    req.params.submissaoId ?? ""
  );

  if (!usuarioId) {
    return res.status(401).json({
      code: "NAO_AUTENTICADO",
      message: "Faça login para continuar.",
    });
  }

  if (!submissaoId) {
    return res.status(400).json({
      code: "SUBMISSAO_OBRIGATORIA",
      message: "Informe a submissão.",
    });
  }

  const motivo =
    typeof req.body?.motivo === "string"
      ? req.body.motivo.trim()
      : "";

  if (
    acao === "INVALIDAR" &&
    motivo.length < 5
  ) {
    return res.status(400).json({
      code: "MOTIVO_OBRIGATORIO",
      message:
        "Informe o motivo da invalidação " +
        "com pelo menos 5 caracteres.",
    });
  }

  if (motivo.length > 1000) {
    return res.status(400).json({
      code: "MOTIVO_MUITO_LONGO",
      message:
        "O motivo deve ter no máximo 1000 caracteres.",
    });
  }

  try {
    // Consulta inicial para descobrir qual atribuição bloquear.
    const referencia =
      await prisma.submissaoDesafioEmGrupo.findUnique({
        where: {
          id: submissaoId,
        },
        select: {
          desafioEmGrupoId: true,
        },
      });

    if (!referencia) {
      return res.status(404).json({
        code: "SUBMISSAO_NAO_ENCONTRADA",
        message: "Submissão não encontrada.",
      });
    }

    const resultado = await prisma.$transaction(
      async (tx) => {
        // Todas as operações de envio e moderação devem
        // utilizar este mesmo bloqueio da atribuição.
        await tx.$queryRaw`
          SELECT id
          FROM "DesafioEmGrupo"
          WHERE id = ${referencia.desafioEmGrupoId}
          FOR UPDATE
        `;

        const submissao =
          await tx.submissaoDesafioEmGrupo.findUnique({
            where: {
              id: submissaoId,
            },
            include: {
              submissaoDesafio: {
                select: {
                  id: true,
                  atletaId: true,
                  aprovado: true,
                },
              },
              desafioEmGrupo: {
                select: {
                  id: true,
                  grupoId: true,
                  bonus: true,
                  bonusDado: true,
                },
              },
            },
          });

        if (!submissao) {
          throw new Error("SUBMISSAO_NAO_ENCONTRADA");
        }

        const grupoId =
          submissao.desafioEmGrupo.grupoId;

        // A autorização é específica para este grupo.
        const administrador =
          await tx.membroGrupo.findUnique({
            where: {
              grupoId_usuarioId: {
                grupoId,
                usuarioId,
              },
            },
            select: {
              tipo: true,
            },
          });

        if (
          !administrador ||
          administrador.tipo !== TipoMembro.ADMIN
        ) {
          throw new Error("SEM_PERMISSAO");
        }

        const atualmenteValida =
          submissao.aprovado === true &&
          submissao.submissaoDesafio.aprovado === true;

        const tornarValida =
          acao === "REVALIDAR";

        // Repetir a mesma operação não modifica os pontos.
        if (atualmenteValida === tornarValida) {
          return {
            alterado: false,
            aprovado: tornarValida,
            bonusAlterado: false,
            atletaIds: [] as string[],
          };
        }

        await tx.submissaoDesafioEmGrupo.update({
          where: {
            id: submissao.id,
          },
          data: tornarValida
            ? {
                aprovado: true,
                invalidadoEm: null,
                invalidadoPorId: null,
                motivoInvalidacao: null,
              }
            : {
                aprovado: false,
                invalidadoEm: new Date(),
                invalidadoPorId: usuarioId,
                motivoInvalidacao: motivo,
              },
        });

        await tx.submissaoDesafio.update({
          where: {
            id: submissao.submissaoDesafioId,
          },
          data: {
            aprovado: tornarValida,
          },
        });

        const atribuicaoParticipantes =
          await tx.desafioEmGrupo.findUniqueOrThrow({
            where: { id: submissao.desafioEmGrupoId },
            select: {
              membros: { select: { id: true } },
            },
          });

        const usuarioIds = atribuicaoParticipantes.membros.map(
          (membro) => membro.id
        );
        const total = usuarioIds.length;

        const enviadosValidos =
          await tx.submissaoDesafioEmGrupo.count({
            where: {
              desafioEmGrupoId:
                submissao.desafioEmGrupoId,
              usuarioId: {
                in: usuarioIds,
              },
              aprovado: true,
              dentroDoPrazo: true,
              submissaoDesafio: {
                aprovado: true,
              },
            },
          });

        const todosConcluiram =
          total > 0 &&
          enviadosValidos === total;

        const atribuicao =
          await tx.desafioEmGrupo.findUniqueOrThrow({
            where: {
              id: submissao.desafioEmGrupoId,
            },
            select: {
              bonus: true,
              bonusDado: true,
            },
          });

        const bonus = Math.max(
          0,
          Number(atribuicao.bonus ?? 0)
        );

        let bonusAlterado = false;

        // ----------------------------------------------
        // RETIRAR BÔNUS
        // ----------------------------------------------
        if (
          atribuicao.bonusDado &&
          !todosConcluiram
        ) {
          const submissoesComBonus =
            await tx.submissaoDesafioEmGrupo.findMany({
              where: {
                desafioEmGrupoId:
                  submissao.desafioEmGrupoId,
                bonusRecebido: {
                  gt: 0,
                },
              },
              select: {
                id: true,
                bonusRecebido: true,
              },
            });

          for (const registro of submissoesComBonus) {
            await tx.submissaoDesafioEmGrupo.update({
              where: {
                id: registro.id,
              },
              data: {
                pontosGanhos: {
                  decrement: registro.bonusRecebido,
                },
                bonusRecebido: 0,
              },
            });
          }

          await tx.desafioEmGrupo.update({
            where: {
              id: submissao.desafioEmGrupoId,
            },
            data: {
              bonusDado: false,
            },
          });

          bonusAlterado = true;
        }

        // ----------------------------------------------
        // RESTAURAR BÔNUS
        // ----------------------------------------------
        if (
          !atribuicao.bonusDado &&
          todosConcluiram
        ) {
          await tx.submissaoDesafioEmGrupo.updateMany({
            where: {
              desafioEmGrupoId:
                submissao.desafioEmGrupoId,
              usuarioId: {
                in: usuarioIds,
              },
              aprovado: true,
              dentroDoPrazo: true,
              bonusRecebido: 0,
              submissaoDesafio: {
                aprovado: true,
              },
            },
            data: {
              pontosGanhos: {
                increment: bonus,
              },
              bonusRecebido: {
                increment: bonus,
              },
            },
          });

          await tx.desafioEmGrupo.update({
            where: {
              id: submissao.desafioEmGrupoId,
            },
            data: {
              bonusDado: true,
            },
          });

          bonusAlterado = true;
        }

        // Descobre todos os atletas cuja pontuação
        // pode ter sido afetada, inclusive antigos membros.
        const participacoes =
          await tx.submissaoDesafioEmGrupo.findMany({
            where: {
              desafioEmGrupoId:
                submissao.desafioEmGrupoId,
            },
            select: {
              submissaoDesafio: {
                select: {
                  atletaId: true,
                },
              },
            },
          });

        const atletaIds = Array.from(
          new Set([
            submissao.submissaoDesafio.atletaId,
            ...participacoes.map(
              (p) => p.submissaoDesafio.atletaId
            ),
          ])
        );

        return {
          alterado: true,
          aprovado: tornarValida,
          bonusAlterado,
          atletaIds,
        };
      },
      {
        maxWait: 10000,
        timeout: 20000,
      }
    );

    // O recálculo acontece após a confirmação da transação.
    const falhas: string[] = [];

    for (const atletaId of resultado.atletaIds) {
      try {
        await recomputePontuacaoAtleta(atletaId);
      } catch (error) {
        console.error(
          "[moderacaoDesafioGrupo] Erro ao recalcular:",
          atletaId,
          error
        );

        falhas.push(atletaId);
      }
    }

    return res.json({
      ok: true,
      alterado: resultado.alterado,
      aprovado: resultado.aprovado,
      bonusAlterado: resultado.bonusAlterado,
      pontuacaoPendente: falhas.length > 0,
      message:
        !resultado.alterado
          ? "A submissão já estava neste estado."
          : tornarMensagemModeracao(
              resultado.aprovado
            ),
    });
  } catch (error: any) {
    const codigo = error?.message;

    if (codigo === "SEM_PERMISSAO") {
      return res.status(403).json({
        code: codigo,
        message:
          "Somente administradores deste grupo " +
          "podem moderar submissões.",
      });
    }

    if (
      codigo === "SUBMISSAO_NAO_ENCONTRADA"
    ) {
      return res.status(404).json({
        code: codigo,
        message: "Submissão não encontrada.",
      });
    }

    console.error(
      "[moderacaoDesafioGrupo]",
      error
    );

    return res.status(500).json({
      code: "ERRO_MODERACAO",
      message:
        "Não foi possível atualizar a submissão.",
    });
  }
}

function tornarMensagemModeracao(
  aprovado: boolean
): string {
  return aprovado
    ? "Submissão revalidada com sucesso."
    : "Submissão invalidada com sucesso.";
}

export async function invalidarSubmissaoDesafioGrupo(
  req: AuthedRequest,
  res: Response
) {
  return moderarSubmissaoDesafioGrupo(
    req,
    res,
    "INVALIDAR"
  );
}

export async function revalidarSubmissaoDesafioGrupo(
  req: AuthedRequest,
  res: Response
) {
  return moderarSubmissaoDesafioGrupo(
    req,
    res,
    "REVALIDAR"
  );
}