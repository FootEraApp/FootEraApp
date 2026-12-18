import type { Prisma } from "@prisma/client";
import {
  identificarRecursoPendencia,
  type DadosRecursoPendencia,
  type RecursoPendencia,
} from "./billingRecursoPendenciaService.js";

const MOTIVOS_COMPENSACAO_PERMITIDOS =
  new Set<string>([
    "BILLING_EVENT_CAPACITY_EXCEEDED",
    "BILLING_EVENT_UNAVAILABLE",
    "BILLING_LIVE_CAPACITY_EXCEEDED",
    "BILLING_LIVE_UNAVAILABLE",
    "BILLING_EVENT_DUPLICATE_ACCESS",
    "BILLING_LIVE_DUPLICATE_ACCESS",
  ]);

const MOTIVOS_COMPRA_DUPLICADA =
  new Set<string>([
    "BILLING_EVENT_DUPLICATE_ACCESS",
    "BILLING_LIVE_DUPLICATE_ACCESS",
  ]);

export function identificarRecursoCompensavel(
  pendencia: DadosRecursoPendencia,
  plano: string,
): RecursoPendencia | null {
  const recurso =
    identificarRecursoPendencia(pendencia);

  if (
    !recurso ||
    recurso.plano !== plano ||
    !MOTIVOS_COMPENSACAO_PERMITIDOS.has(
      recurso.motivo
    )
  ) {
    return null;
  }

  return recurso;
}

async function possuiOutraCompraValida(
  db: Prisma.TransactionClient,
  args: {
    pagamentoId: string;
    usuarioId: string;
    recurso: RecursoPendencia;
  },
): Promise<boolean> {
  const beneficio =
    await db.pagamentoBeneficio.findFirst({
      where: {
        pagamentoId: {
          not: args.pagamentoId,
        },
        usuarioId: args.usuarioId,
        tipo: args.recurso.tipo,
        recursoId: args.recurso.id,
        itemKey: args.recurso.plano,
        revogadoEm: null,
        pagamento: {
            usuarioId: args.usuarioId,
            plano: args.recurso.plano,
            status: "APROVADO",
            reembolsadoEm: null,
            canceladoEm: null,
        },
      },

      select: {
        id: true,
      },
    });

  return beneficio !== null;
}

export async function consultarAcessosCompensacao(
  db: Prisma.TransactionClient,
  args: {
    pagamentoId: string;
    usuarioId: string;
    recurso: RecursoPendencia;
  },
): Promise<{
  possuiBeneficio: boolean;
  possuiAcesso: boolean;
}> {
  const {
    pagamentoId,
    usuarioId,
    recurso,
  } = args;

  const beneficios =
    await db.pagamentoBeneficio.count({
      where: {
        pagamentoId,
      },
    });

  let eventoId: string | null = null;
  let aulaAoVivoId: string | null = null;

  if (recurso.tipo === "EVENTO") {
    eventoId = recurso.id;

    const evento =
      await db.evento.findUnique({
        where: {
          id: eventoId,
        },
        select: {
          aulaAoVivoId: true,
        },
      });

    aulaAoVivoId =
      evento?.aulaAoVivoId ?? null;
  } else {
    aulaAoVivoId = recurso.id;

    const evento =
      await db.evento.findUnique({
        where: {
          aulaAoVivoId,
        },
        select: {
          id: true,
        },
      });

    eventoId = evento?.id ?? null;
  }

  const inscricoes = eventoId
    ? await db.inscricaoEvento.count({
        where: {
          eventoId,
          usuarioId,
          status: {
            not: "CANCELADA",
          },
        },
      })
    : 0;

  const acessos = aulaAoVivoId
    ? await db.aulaAoVivoAcesso.count({
        where: {
          aulaAoVivoId,
          usuarioId,
          status: "ATIVO",
        },
      })
    : 0;

  return {
    possuiBeneficio: beneficios > 0,
    possuiAcesso:
      inscricoes > 0 || acessos > 0,
  };
}

export async function consultarImpedimentosCompensacao(
  db: Prisma.TransactionClient,
  args: {
    pagamentoId: string;
    usuarioId: string;
    recurso: RecursoPendencia;
  },
): Promise<{
  possuiBeneficio: boolean;
  possuiAcesso: boolean;
}> {
  const acessos =
    await consultarAcessosCompensacao(
      db,
      args,
    );

  // O próprio pagamento nunca poderá ter
  // concedido benefício neste fluxo.
  if (acessos.possuiBeneficio) {
    return acessos;
  }

  const duplicado =
    MOTIVOS_COMPRA_DUPLICADA.has(
      args.recurso.motivo
    );

  if (!duplicado) {
    return acessos;
  }

  const outraCompraValida =
    await possuiOutraCompraValida(
      db,
      args,
    );

  return {
    possuiBeneficio: false,

    // Uma compra duplicada exige comprovação
    // da compra original.
    possuiAcesso: !outraCompraValida,
  };
}