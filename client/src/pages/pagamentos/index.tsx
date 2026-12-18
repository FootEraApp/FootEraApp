// client/src/pages/pagamentos/index.tsx
import { toast } from "@/lib/toast";
import { useEffect, useMemo, useState, useRef, useContext } from "react";
import {
  ArrowLeft,
  BadgeCheck,
  CreditCard,
  Radio,
  Gift,
  Landmark,
  QrCode,
  XCircle,
  Layers,
  Receipt,
} from "lucide-react";
import { API, FLAGS } from "../../config.js";
import { Link } from "wouter";
import { useAuthGate } from "../../context/AuthGateContext.js";
import { UserContext } from "../../context/UserContext.js";

type Periodicidade = "Mensal" | "Anual";
type MetodoPagamento = "PIX" | "CREDITO" | "DEBITO" | "BOLETO";

type Plan = {
  id: string;
  title: string;
  monthly: number;
  annual: number | null;
  benefits: string[];
};

type AssinaturaStatus = "TRIAL" | "ATIVA" | "BLOQUEADA" | "CANCELADA" | "PENDENTE" | string;

type Assinatura = {
  id: string;
  usuarioId: string;
  plano: string;
  planoId: string | null;
  periodicidade?: Periodicidade;
  startsAt: string;
  renovaEm?: string | null;
  status?: AssinaturaStatus;
  trialStartsAt?: string | null;
  trialEndsAt?: string | null;
  metodoPreferido?: MetodoPagamento | null;
  canceledAt: string | null;
  ativo: boolean;
};

type Pagamento = {
  id: string;
  plano: string;
  periodicidade: Periodicidade;
  metodo: MetodoPagamento;
  status: "PENDENTE" | "APROVADO" | "FALHOU" | "CANCELADO" | "REEMBOLSADO";
  valor: string;
  moeda: string;
  criadoEm: string;
  pagoEm?: string | null;
  cupomId?: string | null;
};

type CancelamentoInscricao = {
  id: string;
  pagamentoId: string;
  plano: string;

  eventoId?: string | null;
  aulaAoVivoId?: string | null;

  status:
    | "SOLICITADO"
    | "EM_ANALISE"
    | "AGUARDANDO_CONCILIACAO"
    | "AGUARDANDO_ESTORNO"
    | "CONCLUIDO"
    | "RECUSADO"
    | "REVISAO_MANUAL";

  solicitadoEm: string;
  resolvidoEm?: string | null;
  valorSolicitado?: string | null;
  valorReembolsado?: string | null;
};

const STATUS_CANCELAMENTO_INSCRICAO:
  Record<CancelamentoInscricao["status"], string> = {

    SOLICITADO:
      "Cancelamento solicitado",

    EM_ANALISE:
      "Cancelamento em análise",

    AGUARDANDO_CONCILIACAO:
      "Aguardando confirmação financeira",

    AGUARDANDO_ESTORNO:
      "Aguardando reembolso",

    CONCLUIDO:
      "Cancelamento concluído",

    RECUSADO:
      "Cancelamento não aprovado",

    REVISAO_MANUAL:
      "Cancelamento em análise pela equipe",
  };

type Pagador = { nome: string; email: string; cpf?: string; telefone?: string };

type BillingState = {
  status: "TRIAL" | "ATIVA" | "BLOQUEADA" | string;
  trialAtivo: boolean;
  trialEndsAt: string | null;
  diasRestantes: number | null;
  precisaEscolherPagamento: boolean;
  metodoPreferido: MetodoPagamento | null;
  bloqueado: boolean;
  trialJaUsado?: boolean;
};

type UsuarioResumoPagamento = {
  id: string;
  nome?: string | null;
  nomeDeUsuario?: string | null;
  email?: string | null;
  tipo?: string | null;
};

type ConvidadoAulaPagamento = {
  id?: string;
  usuarioId?: string | null;
  nome?: string | null;
  descricao?: string | null;
  usuario?: UsuarioResumoPagamento | null;
};

type MetodologiaAvulsa = {
  id: string;
  titulo: string;
  descricao: string | null;
  nivel: string | null;
  totalSemanas: number | null;
  _count: { itens: number; assinantes: number };
  videoCount: number;
  treinoCount: number;
  aulaAoVivoCount?: number;
  precoAssinaturaMensal: number;
  pontosTotal?: number | null;
  publicoAlvo?: "ATLETAS" | "PROFISSIONAIS" | "AMBOS" | string | null;
  planoId: string;

  criadorUsuarioId?: string | null;
  criadorUsuario?: UsuarioResumoPagamento | null;
};

type AulaAoVivoPaga = {
  id: string;
  titulo: string;
  descricao?: string | null;
  dataInicio: string;
  dataFim?: string | null;
  finalizouEm?:
    string | null;
  replayDisponivel?:
    boolean;
  ehReplay?:
    boolean;
  replayExpiraEm?:
    string | null;
  segundosRestantes?:
    number | null;
  inscricaoInicio?: string | null;
  inscricaoFim?: string | null;
  precoAcesso: number;
  acessoPago: boolean;
  status: "AGENDADA" | "AO_VIVO" | "FINALIZADA" | "CANCELADA";
  totalParticipantes?: number | null;

  criadorUsuarioId?: string | null;
  criadorUsuario?: UsuarioResumoPagamento | null;
  convidadoUsuarioId?: string | null;
  convidadoNome?: string | null;
  convidadoDescricao?: string | null;
  convidadoUsuario?: UsuarioResumoPagamento | null;
  convidados?: ConvidadoAulaPagamento[];

  planoId: string;
};

function PagamentoModal({
  open,
  onClose,
  method,
  setMethod,
  pagador,
  setPagador,
  total,
  mostrarMsgTrial,
  bloquearCheckoutPorTrial,
  canFinalize,
  checkoutError,
  checkoutBloqueado,
  checkoutInconclusivo,
  onFinalize,
  pixQrUrl,
  pixCopiaECola,
  boletoLinha,
  boletoPdf,
  sanitizeEmail,
  sanitizeCpf,
  onlyNameChars,
  brl,
}: {
  open: boolean;
  onClose: () => void;
  method: MetodoPagamento;
  setMethod: (m: MetodoPagamento) => void;
  pagador: Pagador;
  setPagador: React.Dispatch<React.SetStateAction<Pagador>>;
  total: number;
  mostrarMsgTrial: boolean;
  bloquearCheckoutPorTrial: boolean;
  canFinalize: boolean;
  checkoutError: string | null;
  checkoutBloqueado: boolean;
  checkoutInconclusivo: string | null;
  onFinalize: () => void;
  pixQrUrl: string | null;
  pixCopiaECola: string | null;
  setPixCopiaECola: React.Dispatch<React.SetStateAction<string | null>>;
  boletoLinha: string | null;
  boletoPdf: string | null;
  sanitizeEmail: (v: string) => string;
  sanitizeCpf: (v: string) => string;
  onlyNameChars: (v: string) => string;
  brl: (n: number | string) => string;
}) {
  if (!open) return null;
  return (
  <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center">
    <div
      className="absolute inset-0 bg-black/40"
      onMouseDown={onClose}
      role="presentation"
    />

    <div
      className="relative w-full sm:max-w-xl bg-white rounded-t-2xl sm:rounded-2xl shadow-xl border max-h-[85vh] overflow-y-auto"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="sticky top-0 z-10 bg-white border-b px-4 py-3 flex items-center justify-between">
        <div className="font-semibold">Pagamento</div>
        <button
          type="button"
          onClick={onClose}
          className="h-9 w-9 inline-flex items-center justify-center rounded-full hover:bg-gray-100"
          aria-label="Fechar"
          title="Fechar"
        >
          ✕
        </button>
      </div>

      <div className="p-4">
        {bloquearCheckoutPorTrial ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            <div className="font-semibold">Seu mês grátis está ativo ✅</div>
            <div className="mt-1">
              Quando faltar 7 dias, você poderá escolher a forma de pagamento.
            </div>
          </div>
        ) : (
          <>
            <div className="mb-2">
              <div className="font-semibold mb-2">Método de pagamento</div>
              <div className="flex flex-wrap gap-3">
                <label className={`px-3 py-2 border rounded-lg cursor-pointer flex items-center gap-2 ${method==="PIX"?"bg-green-50 border-green-300":""}`}>
                  <input type="radio" className="hidden" checked={method==="PIX"} onChange={() => setMethod("PIX")} />
                  PIX
                </label>
                <label className={`px-3 py-2 border rounded-lg cursor-pointer flex items-center gap-2 ${method==="CREDITO"?"bg-green-50 border-green-300":""}`}>
                  <input type="radio" className="hidden" checked={method==="CREDITO"} onChange={() => setMethod("CREDITO")} />
                  Crédito
                </label>
                <label className={`px-3 py-2 border rounded-lg cursor-pointer flex items-center gap-2 ${method==="DEBITO"?"bg-green-50 border-green-300":""}`}>
                  <input type="radio" className="hidden" checked={method==="DEBITO"} onChange={() => setMethod("DEBITO")} />
                  Débito
                </label>
                <label className={`px-3 py-2 border rounded-lg cursor-pointer flex items-center gap-2 ${method==="BOLETO"?"bg-green-50 border-green-300":""}`}>
                  <input type="radio" className="hidden" checked={method==="BOLETO"} onChange={() => setMethod("BOLETO")} />
                  Boleto
                </label>
              </div>
            </div>

            <div className="mt-4 p-4 rounded-lg border bg-transparent">
              {method === "PIX" && (
                <div>
                  <div className="font-semibold mb-2">Pagar com PIX</div>

                  {mostrarMsgTrial && (
                    <p className="text-xs text-emerald-700 mt-1">
                      Seu mês grátis está ativo. A cobrança só começa após o fim do trial.
                    </p>
                  )}

                  <p className="text-sm text-gray-700 mb-3">
                    Total: <b>{brl(total)}</b>. Clique em <b>Finalizar</b> para gerar o QR Code e o “copia e cola”.
                  </p>

                  {pixQrUrl && (
                    <div className="mb-3">
                      <img src={pixQrUrl} alt="QR Code PIX" className="w-56 border rounded-lg" />
                    </div>
                  )}

                  {pixCopiaECola && (
                    <div className="mb-2">
                      <div className="text-xs text-gray-600 mb-1">Copia e cola:</div>
                      <textarea className="w-full border rounded-lg p-2 text-xs" rows={3} readOnly value={pixCopiaECola} />
                      <div className="flex justify-end">
                        <button
                          className="mt-2 px-3 py-2 border rounded-lg"
                          onClick={async () => {
                            await navigator.clipboard.writeText(pixCopiaECola);
                            toast.success("Código PIX copiado!");
                          }}
                        >
                          Copiar
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="grid gap-2 sm:grid-cols-2 mt-3">
                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="Seu nome completo"
                      value={pagador.nome}
                      onChange={(e) => setPagador((p) => ({ ...p, nome: e.target.value }))}
                    />
                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="E-mail do titular"
                      value={pagador.email}
                      onChange={(e) => setPagador((p) => ({ ...p, email: sanitizeEmail(e.target.value) }))}
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                    />
                  </div>
                </div>
              )}

              {(
                method === "CREDITO" ||
                method === "DEBITO"
              ) && (
                <div>
                  <div className="font-semibold mb-2">
                    Pagar com{" "}
                    {method === "CREDITO"
                      ? "Cartão de Crédito"
                      : "Cartão de Débito"}
                  </div>

                  <p className="text-sm text-gray-700 mb-3">
                    Total:{" "}
                    <b>
                      {brl(
                        total
                      )}
                    </b>
                  </p>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="Nome do titular"
                      value={pagador.nome}
                      onChange={(e) =>
                        setPagador((p) => ({
                          ...p,
                          nome:
                            onlyNameChars(
                              e.target.value
                            ),
                        }))
                      }
                      autoComplete="name"
                    />

                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="E-mail do titular"
                      value={pagador.email}
                      onChange={(e) =>
                        setPagador((p) => ({
                          ...p,
                          email:
                            sanitizeEmail(
                              e.target.value
                            ),
                        }))
                      }
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                    />
                  </div>

                  <div className="mt-3 rounded-lg border bg-gray-50 p-3 text-sm text-gray-600">
                    Os dados do cartão serão informados
                    com segurança no Mercado Pago após
                    continuar.
                  </div>
                </div>
              )}

              {method === "BOLETO" && (
                <div>
                  <div className="font-semibold mb-2">Pagar com Boleto</div>

                  <p className="text-sm text-gray-700 mb-3">
                    Total: <b>{brl(total)}</b>
                  </p>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="Seu nome completo"
                      value={pagador.nome}
                      onChange={(e) => setPagador((p) => ({ ...p, nome: e.target.value }))}
                    />
                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="E-mail do titular"
                      value={pagador.email}
                      onChange={(e) => setPagador((p) => ({ ...p, email: sanitizeEmail(e.target.value) }))}
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                    />

                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="CPF"
                      value={pagador.cpf || ""}
                      onChange={(e) => setPagador((p) => ({ ...p, cpf: sanitizeCpf(e.target.value) }))}
                      inputMode="numeric"
                      maxLength={11}
                    />
                  </div>

                  {boletoLinha && (
                    <div className="mt-3">
                      <div className="text-xs text-gray-600 mb-1">Linha digitável:</div>
                      <input className="w-full border rounded-lg p-2 text-sm" readOnly value={boletoLinha} />
                    </div>
                  )}
                  {boletoPdf && (
                    <div className="mt-2">
                      <a className="text-green-800 underline" href={boletoPdf} target="_blank" rel="noreferrer">
                        Abrir boleto (PDF)
                      </a>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t pt-3 mt-4">
              <div className="text-sm text-gray-600">
                Total: <b className="text-gray-900">{brl(total)}</b>
                {mostrarMsgTrial ? (
                  <span className="block text-xs text-emerald-700">
                    Trial ativo. Você só paga se escolher pagar agora.
                  </span>
                ) : null}
              </div>

              <button
                onClick={onFinalize}
                className="px-4 py-2 rounded-lg bg-green-800 text-white disabled:opacity-60"
                disabled={!canFinalize}
                title={checkoutError ?? ""}
              >
                Finalizar pagamento
              </button>
            </div>

            {checkoutError ? (
              <div className="mt-2 text-xs text-red-700">
                {checkoutError}
              </div>
            ) : null}
            {checkoutBloqueado && (
              <div
                role="alert"
                className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
              >
                <strong>Pagamento aguardando verificação.</strong>

                <p className="mt-1">
                  A cobrança pode ter sido criada no Mercado Pago.
                  Por segurança, não gere outro pagamento antes
                  da conciliação.
                </p>

                {checkoutInconclusivo && (
                  <p className="mt-2 break-all text-xs">
                    Identificação: {checkoutInconclusivo}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  </div>
);

}

function brl(n: number | string) {
  const v = typeof n === "string" ? Number(n) : n;
  const safe = Number.isFinite(v) ? v : 0;
  return safe.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function diasRestantesIso(dateIso?: string | null) {
  if (!dateIso) return null;
  const d = new Date(dateIso).getTime();
  const diff = d - Date.now();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

function toTs(iso?: string | null) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : null;
}

const TIMEZONE_BR = "America/Sao_Paulo";

function formatDateBR(iso?: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;

  return d.toLocaleDateString("pt-BR", {
    timeZone: TIMEZONE_BR,
  });
}

function formatDateTimeBR(iso?: string | null) {
  if (!iso) return null;

  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;

  return d.toLocaleString("pt-BR", {
    timeZone: TIMEZONE_BR,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatarTempoRestanteReplay(
  replayExpiraEm?: string | null,
  agora = Date.now()
) {
  const expiraTs =
    toTs(replayExpiraEm);

  if (expiraTs === null) {
    return "";
  }

  const diferenca =
    expiraTs - agora;

  if (diferenca <= 0) {
    return "Replay expirado";
  }

  const MINUTO_MS =
    60 * 1000;

  const HORA_MS =
    60 * MINUTO_MS;

  const DIA_MS =
    24 * HORA_MS;

  const dias =
    Math.floor(
      diferenca / DIA_MS
    );

  if (dias >= 1) {
    return `Expira em ${dias} dia${
      dias === 1 ? "" : "s"
    }`;
  }

  const horas =
    Math.floor(
      diferenca / HORA_MS
    );

  if (horas >= 1) {
    return `Expira em ${horas} hora${
      horas === 1 ? "" : "s"
    }`;
  }

  const minutos =
    Math.max(
      1,
      Math.ceil(
        diferenca / MINUTO_MS
      )
    );

  return `Expira em ${minutos} minuto${
    minutos === 1 ? "" : "s"
  }`;
}

function getNomeUsuarioPagamento(usuario?: UsuarioResumoPagamento | null) {
  if (!usuario) return "";

  return (
    usuario.nome ||
    usuario.nomeDeUsuario ||
    usuario.email ||
    ""
  );
}

function getCriadorLabel(item: any) {
  const nome =
    getNomeUsuarioPagamento(item?.criadorUsuario) ||
    item?.criadorNome ||
    item?.criadorEmail ||
    "";

  if (nome) return nome;

  if (item?.criadorUsuarioId) {
    return `Usuário ${String(item.criadorUsuarioId).slice(0, 8)}...`;
  }

  return "";
}

function getConvidadosLabel(aula: AulaAoVivoPaga) {
  const convidadosArray = Array.isArray(aula.convidados)
    ? aula.convidados
        .map((c) => {
          const nome =
            c.nome ||
            getNomeUsuarioPagamento(c.usuario) ||
            "";

          const descricao = c.descricao || "";

          if (!nome) return "";

          return descricao ? `${nome} — ${descricao}` : nome;
        })
        .filter(Boolean)
    : [];

  if (convidadosArray.length > 0) {
    return convidadosArray.join(" • ");
  }

  const convidadoUnico =
    aula.convidadoNome ||
    getNomeUsuarioPagamento(aula.convidadoUsuario);

  if (convidadoUnico) {
    return aula.convidadoDescricao
      ? `${convidadoUnico} — ${aula.convidadoDescricao}`
      : convidadoUnico;
  }

  return "";
}

type RoleUI =
  | "Atleta"
  | "Olheiro"
  | "Professor"
  | "Organizações"
  | "Learning";

function normalizeTipo(
  raw?: unknown
) {
  return String(
    raw ?? ""
  )
    .trim()
    .toLowerCase();
}

function normalizarTipoPagamento(
  tipo?: string | null
) {
  return String(
    tipo || ""
  )
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(
      /[\u0300-\u036f]/g,
      ""
    );
}

function rolePagamentoPorTipo(
  tipoRaw?:
    | string
    | null
): RoleUI {
  const tipo =
    normalizarTipoPagamento(
      tipoRaw
    );

  if (
    tipo === "learning" ||
    tipo === "marca" ||
    tipo === "federacao"
  ) {
    return "Learning";
  }

  if (
    tipo === "atleta"
  ) {
    return "Atleta";
  }

  if (
    tipo === "professor"
  ) {
    return "Professor";
  }

  if (
    tipo === "olheiro"
  ) {
    return "Olheiro";
  }

  if (
    tipo === "clube" ||
    tipo === "escolinha" ||
    tipo === "escola"
  ) {
    return "Organizações";
  }

  return "Atleta";
}

function tipoCatalogoPorRole(
  role: RoleUI
) {
  switch (role) {
    case "Professor":
      return "professor";

    case "Olheiro":
      return "olheiro";

    case "Organizações":
      return "clube";

    case "Learning":
      return "learning";

    case "Atleta":
    default:
      return "atleta";
  }
}

type MainTier =
  | "PRO"
  | "LEARNING_1"
  | "LEARNING_3";

function planId(
  role: RoleUI,
  tier: MainTier
) {
  if (
    role === "Learning"
  ) {
    return "LEARNING_3";
  }

  const r =
    role === "Atleta"
      ? "ATLETA"
      : role === "Olheiro"
        ? "OLHEIRO"
        : role === "Professor"
          ? "PROFESSOR"
          : "ORGANIZACOES";

  return `${r}_${tier}`;
}

const storageRoleToUIRole:
  Record<
    string,
    RoleUI
  > = {
    atleta:
      "Atleta",

    olheiro:
      "Olheiro",

    professor:
      "Professor",

    escolinha:
      "Organizações",

    escola:
      "Organizações",

    clube:
      "Organizações",

    organizacoes:
      "Organizações",

    organizações:
      "Organizações",

    learning:
      "Learning",

    marca:
      "Learning",

    federacao:
      "Learning",

    federação:
      "Learning",

    admin:
      "Atleta",
  };

const FALLBACK_PLANS: Record<string, Plan> = {
  ATLETA_PRO: {
    id: "ATLETA_PRO",
    title: "Atleta Pro",
    monthly: 19.9,
    annual: null,
    benefits: ["Sem anúncios", "Poder agendar treinos dos professores FootEra", "Mais limites operacionais", "Quantidade ilimitada de treinos agendados por semana"],
  },
  ATLETA_LEARNING_1: {
    id: "ATLETA_LEARNING_1",
    title: "Atleta Learning 1",
    monthly: 44.9,
    annual: null,
    benefits: ["Sem anúncios", "Recursos Pro do atleta", "Mais limites operacionais", "Escolher 1 metodologia por mês"],
  },
  ATLETA_LEARNING_3: {
    id: "ATLETA_LEARNING_3",
    title: "Atleta Learning 3",
    monthly: 64.9,
    annual: null,
    benefits: ["Sem anúncios", "Recursos Pro do atleta", "Mais limites operacionais", "Escolher até 3 metodologias por mês"],
  },
  PROFESSOR_PRO: {
    id: "PROFESSOR_PRO",
    title: "Professor Pro",
    monthly: 39.9,
    annual: null,
    benefits: ["Sem anúncios", "Poder criar mais de 5 treinos", "Poder criar treino para daqui a mais de 30 dias", "Mais limites operacionais", "Você pode criar metodologias e disponibilizar para os alunos"],
  },
  PROFESSOR_LEARNING_1: {
    id: "PROFESSOR_LEARNING_1",
    title: "Professor Learning 1",
    monthly: 59.9,
    annual: null,
    benefits: ["Sem anúncios", "Recursos Pro do professor", "Mais limites operacionais", "Escolher 1 metodologia por mês", "Você pode criar metodologias e disponibilizar para os alunos"],
  },
  PROFESSOR_LEARNING_3: {
    id: "PROFESSOR_LEARNING_3",
    title: "Professor Learning 3",
    monthly: 79.9,
    annual: null,
    benefits: ["Sem anúncios", "Recursos Pro do professor", "Mais limites operacionais", "Escolher até 3 metodologias por mês", "Você pode criar metodologias e disponibilizar para os alunos"],
  },
  ORGANIZACOES_PRO: {
    id: "ORGANIZACOES_PRO",
    title: "Organizações Pro",
    monthly: 79.9,
    annual: null,
    benefits: ["Sem anúncios", "Poder criar mais de 5 treinos", "Poder criar treino para daqui a mais de 30 dias", "Mais limites operacionais", "Você pode criar metodologias e disponibilizar para os membros da organização"],
  },
  ORGANIZACOES_LEARNING_3: {
    id: "ORGANIZACOES_LEARNING_3",
    title: "Organizações Learning",
    monthly: 149.9,
    annual: null,
    benefits: ["Sem anúncios", "Recursos Pro da organização", "Mais capacidade operacional", "Escolher até 3 metodologias por mês", "Você pode criar metodologias e disponibilizar para os membros da organização"],
  },
  LEARNING_3: {
    id: "LEARNING_3",
    title: "Learning",
    monthly: 79.9,
    annual: null,
    benefits: ["Escolher até 3 metodologias Learning diferentes por mês"],
  },
  OLHEIRO_PRO: {
    id: "OLHEIRO_PRO",
    title: "Olheiro Pro",
    monthly: 24.9,
    annual: null,
    benefits: ["Sem anúncios", "Ferramentas Pro do olheiro", "Mais limites operacionais"],
  },
};

type CartItem = {
  planoId: string;
  periodicidade: Periodicidade;
  label: string;
  price: number;
  categoria:
    | "PRO"
    | "LEARNING"
    | "PLUS"
    | "METODOLOGIA"
    | "METODOLOGIA_AVULSA"
    | "AULA_AO_VIVO"
    | "EVENTO";
};

type EventoPagamento = {
  id: string;
  titulo: string;
  valorInscricao:
    number | string | null;
  dataEvento?: string;
  vagasDisponiveis?:
    number | null;
};

function uniqueCart(items: CartItem[]) {
  const map = new Map<string, CartItem>();
  for (const it of items) {
    const key = `${it.planoId}::${it.periodicidade}`;
    map.set(key, it);
  }
  return Array.from(map.values());
}

const LS_KEY = "footera:pagamentos:selecao:v1";

type PersistState = {
  roleSelected: RoleUI;
  periodPro: Periodicidade;
  periodLearning: Periodicidade;
  periodPlus: Periodicidade;
  pickPro: boolean;
  pickLearning: boolean;
  pickPlus: boolean;
  pickMetods: Record<string, boolean>;
  pickAulasAoVivo: Record<string, boolean>;
  cupomInput: string;
  method: MetodoPagamento;
  selectedMain: string | null;
};

function readPersist(): PersistState | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writePersist(s: PersistState) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(s));
  } catch {}
}

type CheckoutIntencaoSalva = {
  chaveCliente: string;
  assinatura: string;
};

function obterChaveCheckout(
  storageKey: string,
  assinatura: string
): string {
  const salvo = localStorage.getItem(storageKey);

  if (salvo) {
    let anterior: CheckoutIntencaoSalva;

    try {
      anterior = JSON.parse(salvo);
    } catch {
      throw new Error(
        "CHECKOUT_INTENCAO_ARMAZENADA_INVALIDA"
      );
    }

    if (
      typeof anterior.chaveCliente !== "string" ||
      typeof anterior.assinatura !== "string"
    ) {
      throw new Error(
        "CHECKOUT_INTENCAO_ARMAZENADA_INVALIDA"
      );
    }

    if (anterior.assinatura !== assinatura) {
      throw new Error(
        "CHECKOUT_INTENCAO_ANTERIOR_PENDENTE"
      );
    }

    return anterior.chaveCliente;
  }

  const chaveCliente = crypto.randomUUID();

  localStorage.setItem(
    storageKey,
    JSON.stringify({
      chaveCliente,
      assinatura,
    } satisfies CheckoutIntencaoSalva)
  );

  return chaveCliente;
}

function normalizarReturnToLocal(
  valor: string | null
) {
  const path =
    String(valor || "").trim();

  if (
    !path ||
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("\\")
  ) {
    return "";
  }

  return path;
}

export default function PagamentosPage() {
  const token =
    localStorage.getItem("token") ||
    sessionStorage.getItem("token") ||
    "";

  const userContext =
    useContext(
      UserContext
    );

  const activeContextKey =
    userContext?.activeContext
      ?.key ??
    null;

  const checkoutOperacaoStorageKey =
    userContext?.user?.id && activeContextKey
      ? `footera:billing:checkout-operacao:${userContext.user.id}:${activeContextKey}`
      : null;

  const isAuthenticated =
    Boolean(token);

  const [tipoBackend, setTipoBackend] = useState<string | null>(null);

  const tipoPagamentoAtual = useMemo(
    () =>
      normalizarTipoPagamento(
        tipoBackend ?? ""
      ),
    [tipoBackend]
  );

  const {
    requireAuth,
  } = useAuthGate();

  const isPerfilLearningEspecial =
    tipoPagamentoAtual ===
      "marca" ||
    tipoPagamentoAtual ===
      "federacao" ||
    tipoPagamentoAtual ===
      "learning";

  const roleUI: RoleUI =
    useMemo(
      () => {
        const key =
          normalizeTipo(
            tipoBackend ?? ""
          );

        return (
          storageRoleToUIRole[
            key
          ] ??
          "Atleta"
        );
      },
      [tipoBackend]
    );

  const [roleSelected, setRoleSelected] = useState<RoleUI>(roleUI);
  const contextoLearningEspecial =
    isPerfilLearningEspecial ||
    (
      !isAuthenticated &&
      roleSelected === "Learning"
    );
  const [metodologiasAvulsas, setMetodologiasAvulsas] = useState<MetodologiaAvulsa[]>([]);
  const [buscaMetod, setBuscaMetod] = useState("");
  const [aulasAoVivoPagas, setAulasAoVivoPagas] = useState<AulaAoVivoPaga[]>([]);
  const [
    agoraPagamentos,
    setAgoraPagamentos,
  ] = useState(
    () => Date.now()
  );
  const [pickAulasAoVivo, setPickAulasAoVivo] = useState<Record<string, boolean>>({});
  const [buscaAulaAoVivo, setBuscaAulaAoVivo] = useState("");
  const [limiteMetodologias, setLimiteMetodologias] = useState(3);
  const [limiteAulas, setLimiteAulas] = useState(3);
  const [filtroNivelMetod, setFiltroNivelMetod] = useState<"TODOS" | "Base" | "Avancado" | "Performance">("TODOS");
  const [filtroConteudoMetod, setFiltroConteudoMetod] = useState<"TODOS" | "VIDEOS" | "TREINOS" | "AMBOS">("TODOS");
  const [filtroPublicoMetod, setFiltroPublicoMetod] = useState<
    "TODOS" | "ATLETAS" | "PROFISSIONAIS" | "AMBOS"
  >("TODOS");
  type FaixaPrecoMetodologia =
    | "TODOS"
    | "GRATUITO"
    | "ATE_20"
    | "20_40"
    | "40_60"
    | "60_80"
    | "80_100"
    | "ACIMA_100";

  const [filtroPrecoMetod, setFiltroPrecoMetod] =
    useState<FaixaPrecoMetodologia>("TODOS");

  useEffect(() => {
    if (hadPersistRef.current) return;

    setRoleSelected(roleUI);
  }, [roleUI]);

  const [loading, setLoading] = useState(true);
  const [apiPlans, setApiPlans] = useState<Plan[]>([]);
  const [assinaturaSingle, setAssinaturaSingle] = useState<Assinatura | null>(null);
  const [assinaturas, setAssinaturas] = useState<Assinatura[]>([]);
  const [pagamentos, setPagamentos] = useState<Pagamento[]>([]);
  const [
    cancelamentosInscricao,
    setCancelamentosInscricao,
  ] = useState<CancelamentoInscricao[]>([]);
  const [billingState, setBillingState] = useState<BillingState | null>(null);
  const [openPagamentoModal, setOpenPagamentoModal] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [
    eventoPagamento,
    setEventoPagamento,
  ] =
    useState<EventoPagamento | null>(
      null
    );

  const hadPersistRef = useRef(false);
  const appliedUrlPlanRef = useRef(false);
  const isOlheiro = roleSelected === "Olheiro";
  const allowLearning =
    FLAGS
      .PAGAMENTOS_SHOW_LEARNING_PLANS &&
    !isOlheiro;

  const allowMetodologias =
    contextoLearningEspecial ||
    (
      FLAGS
        .PAGAMENTOS_SHOW_METODOLOGIAS_AVULSAS &&
      !isOlheiro
    );

  const [periodPro, setPeriodPro] = useState<Periodicidade>("Mensal");
  const [periodLearning, setPeriodLearning] = useState<Periodicidade>("Mensal");
  const [periodPlus, setPeriodPlus] = useState<Periodicidade>("Mensal");
  const [pickPro, setPickPro] = useState(false);
  const [pickLearning, setPickLearning] = useState(false);
  const [pickPlus, setPickPlus] = useState(false);
  const [pickMetods, setPickMetods] = useState<Record<string, boolean>>({});
  const [selectedMain, setSelectedMain] = useState<string | null>(null);
  const [cupomInput, setCupomInput] = useState("");
  const [cupomPreview, setCupomPreview] = useState<{ total: number; base: number; desconto: number; codigo: string; tipo: string } | null>(null);
  const [method, setMethod] = useState<MetodoPagamento>("PIX");
  const [pagador, setPagador] = useState<Pagador>({ nome: "", email: "", cpf: "", telefone: "" });
  const [pixCopiaECola, setPixCopiaECola] = useState<string | null>(null);
  const [pixQrUrl, setPixQrUrl] = useState<string | null>(null);
  const [boletoLinha, setBoletoLinha] = useState<string | null>(null);
  const [boletoPdf, setBoletoPdf] = useState<string | null>(null);
  const [pendingPaymentId, setPendingPaymentId] = useState<string | null>(null);
  const [polling, setPolling] = useState(false);
  const checkoutEmAndamentoRef = useRef(false);

  const [checkoutEmAndamento, setCheckoutEmAndamento] =
    useState(false);

  const [checkoutInconclusivo, setCheckoutInconclusivo] =
    useState<string | null>(null);

  const [checkoutBloqueado, setCheckoutBloqueado] =
    useState(false);

  const bloquearCheckoutInconclusivo = (
    pagamentoId?: string | null
  ) => {
    if (pagamentoId) {
      setPendingPaymentId(pagamentoId);
      setCheckoutInconclusivo(pagamentoId);
    }

    setCheckoutBloqueado(true);

    toast.error(
      "Não foi possível confirmar a criação da cobrança. " +
      "Por segurança, não tente pagar novamente antes da verificação."
    );
  };

  const headers =
    useMemo(
      () => ({
        "Content-Type":
          "application/json",

        ...(token
          ? {
              Authorization:
                `Bearer ${token}`,
            }
          : {}),
      }),
      [token]
    );

  useEffect(() => {
    if (!isAuthenticated || !checkoutOperacaoStorageKey) {
      return;
    }

    const salvo = localStorage.getItem(
      checkoutOperacaoStorageKey
    );

    if (!salvo) {
      return;
    }

    // Bloqueia antes de qualquer consulta assíncrona.
    setCheckoutBloqueado(true);

    let chaveCliente: string;

    try {
      const intencao = JSON.parse(salvo);

      if (
        typeof intencao.chaveCliente !== "string" ||
        !/^[0-9a-f-]{36}$/i.test(intencao.chaveCliente)
      ) {
        throw new Error("CHECKOUT_STORAGE_INVALID");
      }

      chaveCliente = intencao.chaveCliente;
    } catch {
      console.error(
        "[billing] Intenção armazenada inválida; revisão necessária."
      );
      return;
    }

    let cancelado = false;

    void (async () => {
      try {
        const resposta = await fetch(
          `${API.BASE_URL}/api/billing/checkout-operacao/${encodeURIComponent(chaveCliente)}`,
          {
            method: "GET",
            headers,
          }
        );

        if (!resposta.ok) {
          if (resposta.status === 401) {
            setCheckoutBloqueado(true);

            if (!cancelado) {
              toast.error(
                "Sua sessão expirou. Faça login novamente " +
                "para recuperar o pagamento anterior."
              );
            }

            return;
          }

          if (resposta.status === 403) {
            setCheckoutBloqueado(true);

            if (!cancelado) {
              toast.error(
                "Selecione o perfil usado para iniciar " +
                "este pagamento."
              );
            }

            return;
          }

    console.warn(
      "[billing] Checkout anterior exige verificação:",
      resposta.status
    );

    setCheckoutBloqueado(true);
    return;
  }

        const dados = await resposta.json();
        if (cancelado) return;

        const operacao = dados?.operacao;

        if (!operacao) return;

        if (
          operacao.requerConciliacaoExterna === true
        ) {
          setCheckoutBloqueado(true);

          setCheckoutInconclusivo(
            operacao.pagamentoId ?? chaveCliente
          );

          if (operacao.pagamentoId) {
            setPendingPaymentId(
              operacao.pagamentoId
            );
          }

          console.warn(
            "[billing] Operação externa não confirmada:",
            {
              pagamentoId: operacao.pagamentoId,
              status: operacao.status,
            }
          );

          return;
        }

        if (
          operacao.status === "CONFIRMADA" &&
          operacao.statusPagamento === "PENDENTE" &&
          operacao.modalidade?.startsWith("PREFERENCIA_") &&
          typeof operacao.checkoutUrlRecuperada === "string"
        ) {
          const url = new URL(operacao.checkoutUrlRecuperada);

          if (
            url.protocol === "https:" &&
            (
              url.hostname === "mercadopago.com" ||
              url.hostname.endsWith(".mercadopago.com")
            )
          ) {
            setCheckoutInconclusivo(
              operacao.pagamentoId ?? chaveCliente
            );

            setCheckoutBloqueado(true);

            // Redirecionamento para a preferência
            // existente; não cria outra cobrança.
            window.location.assign(url.href);
            return;
          }
        }

        if (operacao.statusPagamento === "APROVADO") {
        localStorage.removeItem(
          checkoutOperacaoStorageKey
        );

        setCheckoutBloqueado(false);
        setCheckoutInconclusivo(null);
        setPendingPaymentId(null);
        setPixCopiaECola(null);
        setPixQrUrl(null);

        return;
      }

        setCheckoutInconclusivo(
          operacao.pagamentoId ?? chaveCliente
        );

        if (operacao.pagamentoId) {
          setPendingPaymentId(operacao.pagamentoId);
        }

        if (
          operacao.status === "CONFIRMADA" &&
          operacao.statusPagamento === "PENDENTE" &&
          operacao.podeRecuperarPix === true &&
          typeof operacao.pixCopiaECola === "string" &&
          operacao.pixCopiaECola.trim().length > 0
        ) {
          setPixCopiaECola(operacao.pixCopiaECola);
          setPixQrUrl(null);
          setOpenPagamentoModal(true);
          setCheckoutBloqueado(true);

          if (operacao.pagamentoId) {
            void pollPaymentStatus(
              operacao.pagamentoId
            ).catch((erro) => {
              console.error(
                "[billing] Falha ao acompanhar PIX recuperado:",
                erro
              );
            });
          }

          toast.success(
            "Seu PIX anterior foi recuperado. " +
            "Utilize o mesmo código para pagar."
          );
        }
        // Não libera uma nova cobrança automaticamente.
        // A confirmação da criação não equivale ao pagamento.
        setCheckoutBloqueado(true);
      } catch (erro) {
        console.error(
          "[billing] Falha ao consultar operação anterior:",
          erro
        );
      }
    })();

    return () => {
      cancelado = true;
    };
  }, [
    isAuthenticated,
    checkoutOperacaoStorageKey,
    headers,
  ]);

  const redirectAfterPayment =
    useMemo(() => {
      const params =
        new URLSearchParams(
          window.location.search
        );

      return normalizarReturnToLocal(
        params.get("returnTo") ||
        params.get("redirect")
      );
    }, []);

  const retornoMercadoPago =
    useMemo(() => {
      const params =
        new URLSearchParams(
          window.location.search
        );

      return {
        status:
          String(
            params.get(
              "mpReturn"
            ) || ""
          )
            .trim()
            .toLowerCase(),

        pagamentoId:
          String(
            params.get(
              "pagamentoId"
            ) || ""
          ).trim(),
      };
    }, []);

  const produtoFromUrl =
    useMemo(() => {
      const params =
        new URLSearchParams(
          window.location.search
        );

      return String(
        params.get("produto") ||
          ""
      )
        .trim()
        .toLowerCase();
    }, []);

  const planoIdFromUrl =
    useMemo(() => {
      const params =
        new URLSearchParams(
          window.location.search
        );

      const raw =
        params.get("planoId") ||
        params.get("planId") ||
        "";

      if (
        raw.trim()
      ) {
        return decodeURIComponent(
          raw
        ).trim();
      }

      if (
        produtoFromUrl ===
        "learning"
      ) {
        if (
          roleSelected ===
          "Learning"
        ) {
          return "LEARNING_3";
        }

        if (
          roleSelected ===
          "Professor"
        ) {
          return "PROFESSOR_LEARNING_1";
        }

        if (
          roleSelected ===
          "Organizações"
        ) {
          return "ORGANIZACOES_LEARNING_3";
        }

        if (
          roleSelected ===
          "Atleta"
        ) {
          return "ATLETA_LEARNING_1";
        }
      }

      return "";
    }, [
      produtoFromUrl,
      roleSelected,
    ]);

  const eventoIdFromUrl =
    useMemo(() => {
      const plano =
        String(
          planoIdFromUrl ||
            ""
        ).trim();

      if (
        plano
          .toUpperCase()
          .startsWith(
            "EVENTO:"
          )
      ) {
        return plano
          .split(":")
          .slice(1)
          .join(":")
          .trim();
      }

      const params =
        new URLSearchParams(
          window.location.search
        );

      return String(
        params.get(
          "eventoId"
        ) || ""
      ).trim();
    }, [
      planoIdFromUrl,
    ]);

  useEffect(() => {
    if (
      !eventoIdFromUrl
    ) {
      setEventoPagamento(
        null
      );

      return;
    }

    let ativo =
      true;

    void (async () => {
      try {
        const response =
          await fetch(
            `${API.BASE_URL}/api/eventos/${encodeURIComponent(
              eventoIdFromUrl
            )}`,
            {
              headers:
                token
                  ? {
                      Authorization:
                        `Bearer ${token}`,
                    }
                  : undefined,
            }
          );

        const data =
          await response
            .json()
            .catch(() => ({}));

        if (
          !response.ok
        ) {
          throw new Error(
            data?.message ||
              data?.error ||
              "Evento não encontrado."
          );
        }

        if (ativo) {
          setEventoPagamento(
            data
          );
        }
      } catch (error) {
        console.error(
          "Erro ao carregar evento para pagamento:",
          error
        );

        if (ativo) {
          setEventoPagamento(
            null
          );
        }
      }
    })();

    return () => {
      ativo = false;
    };
  }, [
    eventoIdFromUrl,
    token,
  ]);

  useEffect(() => {
    if (!billingState?.precisaEscolherPagamento) return;
    setPickMetods({});
  }, [billingState?.precisaEscolherPagamento]);

  useEffect(() => {
    if (!hydrated) return;

    const validIdsForRole =
      (() => {
        if (
          roleSelected ===
          "Learning"
        ) {
          return [
            "LEARNING_3",
          ];
        }

        if (
          roleSelected ===
          "Olheiro"
        ) {
          return [
            "OLHEIRO_PRO",
          ];
        }

        if (
          roleSelected ===
          "Professor"
        ) {
          return [
            planId(
              "Professor",
              "PRO"
            ),
            planId(
              "Professor",
              "LEARNING_1"
            ),
            planId(
              "Professor",
              "LEARNING_3"
            ),
          ];
        }

        if (
          roleSelected ===
          "Organizações"
        ) {
          return [
            planId(
              "Organizações",
              "PRO"
            ),
            planId(
              "Organizações",
              "LEARNING_3"
            ),
          ];
        }

        return [
          planId(
            "Atleta",
            "PRO"
          ),
          planId(
            "Atleta",
            "LEARNING_1"
          ),
          planId(
            "Atleta",
            "LEARNING_3"
          ),
        ];
      })();

    if (
      selectedMain &&
      !validIdsForRole.includes(
        selectedMain
      )
    ) {
      setSelectedMain(
        null
      );
    }
  }, [
    roleSelected,
    hydrated,
    selectedMain,
  ]);

  useEffect(() => {
    if (
      !hydrated ||
      isAuthenticated
    ) {
      return;
    }

    let ativo = true;

    void (async () => {
      try {
        const tipoCatalogo =
          tipoCatalogoPorRole(
            roleSelected
          );

        const tipoQuery =
          encodeURIComponent(
            tipoCatalogo
          );

        const [
          respostaPlanos,
          respostaMetodologias,
        ] =
          await Promise.all([
            fetch(
              `${API.BASE_URL}/api/billing/plans?tipo=${tipoQuery}`
            ),

            fetch(
              `${API.BASE_URL}/api/billing/metodologias-avulsas?tipo=${tipoQuery}`
            ),
          ]);

        const jsonPlanos =
          await respostaPlanos
            .json()
            .catch(() => ({}));

        const jsonMetodologias =
          await respostaMetodologias
            .json()
            .catch(() => ({}));

        if (!ativo) {
          return;
        }

        setApiPlans(
          respostaPlanos.ok
            ? jsonPlanos?.plans || []
            : []
        );

        setMetodologiasAvulsas(
          respostaMetodologias.ok
            ? jsonMetodologias?.items || []
            : []
        );
      } catch (error) {
        console.error(
          "Erro ao atualizar catálogo público:",
          error
        );
      }
    })();

    return () => {
      ativo = false;
    };
  }, [
    hydrated,
    isAuthenticated,
    roleSelected,
  ]);

  useEffect(() => {
    setCupomPreview(null);
  }, [
    cupomInput,
    pickPro,
    pickLearning,
    pickPlus,
    periodPro,
    periodLearning,
    periodPlus,
    pickMetods,
    pickAulasAoVivo,
    roleSelected,
    selectedMain,
  ]);

  function findApiPlan(planoId: string) {
    return apiPlans.find((p) => p.id === planoId);
  }

  function getPlan(planoId: string): Plan | undefined {
    const pApi = findApiPlan(planoId);
    const pFallback = FALLBACK_PLANS[planoId];

    if (pApi) {

      return {
        ...(pFallback ?? {}),
        ...pApi,
        benefits: pFallback?.benefits ?? pApi.benefits ?? [],
      } as Plan;
    }

    if (pFallback) return pFallback;

    return undefined;
  }

  function getPrice(planoId: string, periodicidade: Periodicidade) {
    const p = getPlan(planoId);
    if (!p) return 0;
    if (periodicidade === "Mensal") return p.monthly ?? 0;
    return p.annual ?? 0;
  }

  function buildCart(): CartItem[] {
    const items: CartItem[] = [];

    if (
      eventoPagamento
    ) {
      const valor =
        Number(
          eventoPagamento
            .valorInscricao ??
            0
        );

      return [
        {
          planoId:
            `EVENTO:${eventoPagamento.id}`,

          periodicidade:
            "Mensal",

          label:
            `Inscrição: ${eventoPagamento.titulo}`,

          price:
            valor,

          categoria:
            "EVENTO",
        },
      ];
    }

    if (selectedMain) {
      const price = getPrice(selectedMain, "Mensal");
      items.push({
        planoId: selectedMain,
        periodicidade: "Mensal",
        label: getPlan(selectedMain)?.title ?? selectedMain,
        price,
        categoria:
          selectedMain
            .toUpperCase()
            .includes(
              "LEARNING"
            )
            ? "LEARNING"
            : "PRO",
              });
    }

    if (allowMetodologias) {
      Object.entries(pickMetods).forEach(([methId, checked]) => {
        if (!checked) return;

        const meth = metodologiasAvulsas.find((x) => x.id === methId);
        if (!meth) return;

        items.push({
          planoId: meth.planoId || `METODOLOGIA_AVULSA:${meth.id}`,
          periodicidade: "Mensal",
          label: `Metodologia Avulsa: ${meth.titulo}`,
          price: Number(meth.precoAssinaturaMensal ?? 0),
          categoria: "METODOLOGIA_AVULSA",
        });
      });
    }

    Object.entries(pickAulasAoVivo).forEach(([aulaId, checked]) => {
      if (!checked) return;

      const aula = aulasAoVivoPagas.find((x) => x.id === aulaId);
      if (!aula) return;

      items.push({
        planoId: aula.planoId || `AULA_AO_VIVO:${aula.id}`,
        periodicidade: "Mensal",
        label:
          aula.status ===
          "FINALIZADA"
            ? `Replay: ${aula.titulo}`
            : `Evento ao vivo: ${aula.titulo}`,
        price: Number(aula.precoAcesso ?? 0),
        categoria: "AULA_AO_VIVO",
      });
    });

    return uniqueCart(items);
  }

  const cart =
    useMemo(
      () =>
        buildCart(),
      [
        selectedMain,
        pickPro,
        pickLearning,
        pickPlus,
        pickMetods,
        roleSelected,
        periodPro,
        periodLearning,
        periodPlus,
        apiPlans,
        metodologiasAvulsas,
        aulasAoVivoPagas,
        pickAulasAoVivo,
        isPerfilLearningEspecial,
        allowMetodologias,
        eventoPagamento,
      ]
    );

  const cartTotalBase = useMemo(() => cart.reduce((s, it) => s + (it.price || 0), 0), [cart]);

  function totalComCupomLocal() {
    return cupomPreview ? cupomPreview.total : cartTotalBase;
  }

  const statusAssinatura = billingState?.status ?? assinaturaSingle?.status ?? "SEM_ASSINATURA";
  const nowTs = Date.now();

  const normStatus = (s?: unknown) => String(s ?? "").toUpperCase();

  const assinaturasAtivasDeVerdade = useMemo(() => {
    return (assinaturas || []).filter((a) => {
      const st = normStatus(a.status);
      return (st === "ATIVA" || st === "TRIAL") && a.ativo === true;
    });
  }, [assinaturas]);

  const canceladasComAcesso = useMemo(() => {
    return (assinaturas || []).filter((a) => {
      const st = normStatus(a.status);
      if (st !== "CANCELADA") return false;

      const renovaTs = toTs(a.renovaEm);
      return renovaTs != null && renovaTs > nowTs;
    });
  }, [assinaturas, nowTs]);

  const canceladaComAcessoMaisProxima = useMemo(() => {
    const arr = [...canceladasComAcesso];
    arr.sort((a, b) => (toTs(a.renovaEm) ?? Infinity) - (toTs(b.renovaEm) ?? Infinity));
    return arr[0] ?? null;
  }, [canceladasComAcesso]);

  const canceladasFinalizadas = useMemo(() => {
    return (assinaturas || []).filter((a) => {
      const st = normStatus(a.status);
      if (st !== "CANCELADA") return false;

      const renovaTs = toTs(a.renovaEm);
      if (renovaTs == null) return true;
      return renovaTs <= nowTs;
    });
  }, [assinaturas, nowTs]);

  const showCanceladoUI =
    canceladasFinalizadas.length > 0 &&
    assinaturasAtivasDeVerdade.length === 0 &&
    canceladasComAcesso.length === 0;

  const hasTrialFlag =
  Boolean(billingState?.trialAtivo) || String(statusAssinatura).toUpperCase() === "TRIAL";

  const trialAtivoAgora =
    hasTrialFlag &&
    !showCanceladoUI;

  const bloquearCheckoutPorTrial =
    trialAtivoAgora &&
    (billingState?.diasRestantes ?? 0) > 7;

  const carrinhoSomenteAvulso =
    cart.length > 0 &&
    cart.every(
      (item) =>
        item.categoria ===
          "METODOLOGIA_AVULSA" ||
        item.categoria ===
          "AULA_AO_VIVO" ||
        item.categoria ===
          "EVENTO"
    );

  const carrinhoTemEvento =
    cart.some(
      (item) =>
        item.categoria ===
        "EVENTO"
    );

  const carrinhoTemLive =
    cart.some(
      item =>
        item.categoria === "AULA_AO_VIVO"
    );

  const carrinhoTemCompraIndividual =
    carrinhoTemEvento ||
    carrinhoTemLive;

  const carrinhoIndividualInvalido =
    carrinhoTemCompraIndividual &&
    cart.length > 1;

  const bloquearCheckoutEfetivo =
    bloquearCheckoutPorTrial &&
    !carrinhoSomenteAvulso;

  const isTrial = trialAtivoAgora;
  const isBloqueada = billingState?.bloqueado || statusAssinatura === "BLOQUEADA";

  const trialJaUsado = Boolean(billingState?.trialJaUsado)
    || assinaturas.some((a) => Boolean(a.trialStartsAt || a.trialEndsAt))
    || Boolean(assinaturaSingle?.trialStartsAt || assinaturaSingle?.trialEndsAt);

  const trialDisponivel =
    !carrinhoTemCompraIndividual &&
    !trialAtivoAgora &&
    !trialJaUsado &&
    !isBloqueada;

  async function loadMe() {
    if (!isAuthenticated) {
      return;
    }

    const me =
      await fetch(
        `${API.BASE_URL}/api/billing/me`,
        {
          headers,
        }
      );
    const data = await me.json();

    const arr = Array.isArray(data.assinaturas)
      ? data.assinaturas
      : (data.assinatura ? [data.assinatura] : []);

    const dedup = Array.from(
      new Map<string, Assinatura>(
        arr.map((a: Assinatura) => [a.id, a])
      ).values()
    );

    setTipoBackend(data.tipoUsuario ?? null)
    const roleByBackend = rolePagamentoPorTipo(data.tipoUsuario ?? null);
    setRoleSelected(roleByBackend as any);
    setAssinaturaSingle(data.assinatura || null);
    setAssinaturas(dedup);
    setPagamentos(data.pagamentos || []);
    setCancelamentosInscricao(
      Array.isArray(data.cancelamentosInscricao)
        ? data.cancelamentosInscricao
        : []
    );
    setBillingState(data.billingState || null);

    if (data.billingState?.metodoPreferido) setMethod(data.billingState.metodoPreferido);
  }

  useEffect(() => {
    (async () => {
      const saved = readPersist();
      hadPersistRef.current = !!saved;

      if (saved) {
        setRoleSelected(saved.roleSelected);
        setPeriodPro(saved.periodPro);
        setPeriodLearning(saved.periodLearning);
        setPeriodPlus(saved.periodPlus);
        setPickPro(saved.pickPro);
        setPickLearning(saved.pickLearning);
        setPickPlus(saved.pickPlus);
        setPickMetods(saved.pickMetods || {});
        setPickAulasAoVivo(saved.pickAulasAoVivo || {});
        setCupomInput(saved.cupomInput || "");
        setMethod(saved.method || "PIX");
        setSelectedMain(saved.selectedMain ?? null);
      } else {
        setPickPro(true);
        setPickLearning(false);
        setPickPlus(false);
        setSelectedMain(null);
        setPickMetods({});
        setPickAulasAoVivo({});
      }
      setHydrated(true);

      try {
        if (isAuthenticated) {
          const cat =
            await fetch(
              `${API.BASE_URL}/api/billing/plans`,
              { headers }
            );

          const json =
            await cat
              .json()
              .catch(() => ({}));

          setApiPlans(
            json?.plans || []
          );

          await loadMe();

          const rMet =
            await fetch(
              `${API.BASE_URL}/api/billing/metodologias-avulsas`,
              { headers }
            );

          const jMet =
            await rMet
              .json()
              .catch(() => ({}));

          setMetodologiasAvulsas(
            rMet.ok
              ? jMet.items || []
              : []
          );
        }

        // este catálogo é igual para
        // visitante e usuário logado
        const rAulas =
          await fetch(
            `${API.BASE_URL}/api/billing/aulas-ao-vivo`,
            { headers }
          );

        const jAulas =
          await rAulas
            .json()
            .catch(() => ({}));

        setAulasAoVivoPagas(
          rAulas.ok
            ? jAulas.items || []
            : []
        );
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    headers,
    activeContextKey,
  ]);

  useEffect(() => {
    if (!hydrated) return;
    if (loading) return;
    if (appliedUrlPlanRef.current) return;
    if (!planoIdFromUrl) return;

    const plano = planoIdFromUrl.trim();
    const planoUpper = plano.toUpperCase();

    if (
    isPerfilLearningEspecial &&
    !planoUpper.startsWith(
      "METODOLOGIA_AVULSA:"
    ) &&
    !planoUpper.startsWith(
      "AULA_AO_VIVO:"
    ) &&
    !planoUpper.startsWith(
      "METODOLOGIA:"
    ) &&
    !planoUpper.startsWith(
      "EVENTO:"
    ) &&
    planoUpper !==
      "LEARNING_3"
  ) {
    setSelectedMain(
      null
    );

    setOpenPagamentoModal(
      false
    );

    toast.error(
      "Para este perfil, o único plano principal disponível é o Learning."
    );

    return;
  }

    setSelectedMain(null);
    setPickPro(false);
    setPickLearning(false);
    setPickPlus(false);
    setPickMetods({});
    setPickAulasAoVivo({});
    setCupomPreview(null);

    if (
      planoUpper.startsWith(
        "EVENTO:"
      )
    ) {
      if (
        !eventoPagamento
      ) {
        return;
      }

      appliedUrlPlanRef.current =
        true;

      setSelectedMain(
        null
      );

      setPickPro(false);
      setPickLearning(false);
      setPickPlus(false);
      setPickMetods({});
      setPickAulasAoVivo({});
      setCupomInput("");
      setCupomPreview(null);

      if (
        isAuthenticated
      ) {
        setOpenPagamentoModal(
          true
        );
      }

      return;
    }

    appliedUrlPlanRef.current = true;

    if (plano.startsWith("METODOLOGIA_AVULSA:")) {
      const metodologiaId = plano.replace("METODOLOGIA_AVULSA:", "").trim();

      if (metodologiaId) {
        setPickMetods({ [metodologiaId]: true });
        setBuscaMetod("");

        setFiltroNivelMetod("TODOS");
        setFiltroConteudoMetod("TODOS");
        setFiltroPublicoMetod("TODOS");

        if (isAuthenticated) {
          setOpenPagamentoModal(
            true
          );
        }
      }

      setTimeout(() => {
        document
          .getElementById(`metodologia-avulsa-${metodologiaId}`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 250);

      return;
    }

    if (plano.startsWith("AULA_AO_VIVO:")) {
      const aulaId = plano.replace("AULA_AO_VIVO:", "").trim();

      const aulaDisponivel = aulasAoVivoPagas.find(
        (aula) => String(aula.id) === String(aulaId)
      );

      if (!aulaDisponivel) {
        setPickAulasAoVivo({});
        setOpenPagamentoModal(false);

        toast.error(
          "Este evento ao vivo não está mais disponível para compra."
        );

        return;
      }

      setPickAulasAoVivo({
        [aulaId]: true,
      });

      setBuscaAulaAoVivo("");
      if (isAuthenticated) {
        setOpenPagamentoModal(
          true
        );
      }

      setTimeout(() => {
        document
          .getElementById(`aula-ao-vivo-${aulaId}`)
          ?.scrollIntoView({
            behavior: "smooth",
            block: "center",
          });
      }, 250);

      return;
    }

    if (plano.startsWith("METODOLOGIA:")) {
      const preferredLearningPlan =
        roleSelected ===
          "Learning"
          ? "LEARNING_3"
          : roleSelected ===
              "Professor"
            ? "PROFESSOR_LEARNING_1"
            : roleSelected ===
                "Organizações"
              ? "ORGANIZACOES_LEARNING_3"
              : "ATLETA_LEARNING_1";

      setSelectedMain(preferredLearningPlan);
      setPickLearning(true);
      if (isAuthenticated) {
        setOpenPagamentoModal(
          true
        );
      }

      setTimeout(() => {
        document
          .getElementById(`plano-principal-${preferredLearningPlan}`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 250);

      return;
    }

    setSelectedMain(plano);
    if (isAuthenticated) {
      setOpenPagamentoModal(
        true
      );
    }

    setTimeout(() => {
      document
        .getElementById(`plano-principal-${plano}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 250);
  }, [
    hydrated,
    loading,
    planoIdFromUrl,
    roleSelected,
    metodologiasAvulsas,
    aulasAoVivoPagas,
    isPerfilLearningEspecial,
    eventoPagamento,
    isAuthenticated,
  ]);

  useEffect(() => {
    const intervalo =
      window.setInterval(
        () => {
          setAgoraPagamentos(
            Date.now()
          );
        },
        60_000
      );

    return () => {
      window.clearInterval(
        intervalo
      );
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;

    writePersist({
      roleSelected,
      periodPro,
      periodLearning,
      periodPlus,
      pickPro,
      pickLearning,
      pickPlus,
      pickMetods,
      pickAulasAoVivo,
      cupomInput,
      method,
      selectedMain,
    });
  }, [
    hydrated,
    roleSelected,
    periodPro,
    periodLearning,
    periodPlus,
    pickPro,
    pickLearning,
    pickPlus,
    pickMetods,
    pickAulasAoVivo,
    cupomInput,
    method,
    selectedMain,
  ]);

  function validarCamposAntesDoCheckout(): string | null {
    if (cart.length === 0) {
      return "Selecione pelo menos um produto.";
    }

    if (carrinhoIndividualInvalido) {
      return "Eventos, aulas ao vivo e replays devem ser adquiridos individualmente. Deixe somente um desses produtos no carrinho.";
    }

    const zero = cart.find((c) => !c.price || c.price <= 0);
    if (zero) return `O item "${zero.label}" está sem preço (R$ 0,00). Ajuste o fallback ou crie o plano no backend.`;

    if (method === "PIX") {
      if (!pagador.nome || !pagador.email) return "Informe seu nome e e-mail para gerar o PIX.";
    }
    if (method === "BOLETO") {
      if (!pagador.nome || !pagador.email || !pagador.cpf) return "Informe nome, e-mail e CPF para gerar o boleto.";
    }
    if (
      method === "CREDITO" ||
      method === "DEBITO"
    ) {
      if (
        !pagador.nome ||
        !pagador.email
      ) {
        return "Informe nome e e-mail para continuar.";
      }
    }
    if (pagador.nome && !isValidName(pagador.nome)) return "Nome inválido (não use números).";
    if (pagador.email && !isValidEmail(pagador.email)) return "E-mail inválido.";

    if (method === "BOLETO") {
      if (!pagador.cpf || sanitizeCpf(pagador.cpf).length !== 11) return "CPF inválido (11 dígitos).";
    }

    return null;
  }

  const metodologiasFiltradas = useMemo(() => {
    const q = buscaMetod.trim().toLowerCase();

    return metodologiasAvulsas.filter((m) => {
      const okBusca =
        !q ||
        String(m.titulo).toLowerCase().includes(q) ||
        String(m.descricao ?? "").toLowerCase().includes(q) ||
        String(m.id).toLowerCase().includes(q);

      if (!okBusca) return false;

      if (filtroNivelMetod !== "TODOS") {
        if (String(m.nivel) !== filtroNivelMetod) return false;
      }

      const v = Number(m.videoCount ?? 0);
      const t = Number(m.treinoCount ?? 0);

      if (filtroConteudoMetod !== "TODOS") {
        if (filtroConteudoMetod === "VIDEOS") {
          if (!(v > 0 && t === 0)) return false;
        }
        if (filtroConteudoMetod === "TREINOS") {
          if (!(t > 0 && v === 0)) return false;
        }
        if (filtroConteudoMetod === "AMBOS") {
          if (!(v > 0 && t > 0)) return false;
        }
      }

      if (filtroPublicoMetod !== "TODOS") {
        const pub = String(m.publicoAlvo ?? "").toUpperCase();
        if (pub !== filtroPublicoMetod) return false;
      }

      const preco = Number(m.precoAssinaturaMensal);

      if (!Number.isFinite(preco) || preco < 0) return false;

      if (filtroPrecoMetod !== "TODOS") {
        const centavos = Math.round(preco * 100);

        const dentroDaFaixa: Record<FaixaPrecoMetodologia, boolean> = {
          TODOS: true,
          GRATUITO: centavos === 0,
          ATE_20: centavos >= 1 && centavos <= 2000,
          "20_40": centavos > 2000 && centavos <= 4000,
          "40_60": centavos > 4000 && centavos <= 6000,
          "60_80": centavos > 6000 && centavos <= 8000,
          "80_100": centavos > 8000 && centavos <= 10000,
          ACIMA_100: centavos > 10000,
        };

        if (!dentroDaFaixa[filtroPrecoMetod]) return false;
      }

      return true;
    });
  }, [
    metodologiasAvulsas,
    buscaMetod,
    filtroNivelMetod,
    filtroConteudoMetod,
    filtroPublicoMetod,
    filtroPrecoMetod,
  ]);

  const aulasAoVivoFiltradas =
    useMemo(() => {
      const q =
        buscaAulaAoVivo
          .trim()
          .toLowerCase();

      return aulasAoVivoPagas
        .filter((aula) => {
          const status =
            String(
              aula.status ||
                ""
            ).toUpperCase();

          const preco =
            Number(
              aula.precoAcesso ??
              0
            );

          if (
            aula.acessoPago !==
              true ||
            !Number.isFinite(
              preco
            ) ||
            preco <= 0
          ) {
            return false;
          }

          if (
            status ===
            "CANCELADA"
          ) {
            return false;
          }

          if (
            status ===
            "FINALIZADA"
          ) {
            if (
              aula
                .replayDisponivel !==
              true
            ) {
              return false;
            }

            const expiraTs =
              toTs(
                aula
                  .replayExpiraEm
              );

            if (
              expiraTs ===
                null ||
              expiraTs <=
                agoraPagamentos
            ) {
              return false;
            }
          } else if (
            status ===
            "AGENDADA"
          ) {
            const inicioTs =
              toTs(
                aula.dataInicio
              );

            if (
              inicioTs ===
                null ||
              inicioTs <
                agoraPagamentos
            ) {
              return false;
            }
          } else if (
            status !==
            "AO_VIVO"
          ) {
            return false;
          }

          if (q) {
            const encontrou =
              String(
                aula.titulo ||
                  ""
              )
                .toLowerCase()
                .includes(q) ||
              String(
                aula.descricao ||
                  ""
              )
                .toLowerCase()
                .includes(q);

            if (
              !encontrou
            ) {
              return false;
            }
          }

          return true;
        })
        .sort((a, b) => {
          const rank = (
            status: string
          ) => {
            const normalizado =
              String(
                status ||
                  ""
              ).toUpperCase();

            if (
              normalizado ===
              "AO_VIVO"
            ) {
              return 0;
            }

            if (
              normalizado ===
              "AGENDADA"
            ) {
              return 1;
            }

            return 2;
          };

          const diferencaRank =
            rank(a.status) -
            rank(b.status);

          if (
            diferencaRank !==
            0
          ) {
            return diferencaRank;
          }

          if (
            a.status ===
              "FINALIZADA" &&
            b.status ===
              "FINALIZADA"
          ) {
            return (
              (
                toTs(
                  a.replayExpiraEm
                ) ??
                Infinity
              ) -
              (
                toTs(
                  b.replayExpiraEm
                ) ??
                Infinity
              )
            );
          }

          return (
            (
              toTs(
                a.dataInicio
              ) ?? 0
            ) -
            (
              toTs(
                b.dataInicio
              ) ?? 0
            )
          );
        });
    }, [
      aulasAoVivoPagas,
      buscaAulaAoVivo,
      agoraPagamentos,
    ]);

  const checkoutError = useMemo(() => {
    if (bloquearCheckoutEfetivo) return "Trial ativo (aguarde faltar 7 dias).";
    return validarCamposAntesDoCheckout();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    bloquearCheckoutEfetivo,
    cart,
    method,
    pagador.nome,
    pagador.email,
    pagador.cpf,
    pagador.telefone,
  ]);

  const canFinalize =
    !polling &&
    !checkoutError &&
    !checkoutEmAndamento &&
    !checkoutBloqueado;

  async function previewCoupon() {
    const cupomAniversario =
      cupomInput.trim().toUpperCase() === "20PARABENS";

    if (carrinhoTemEvento && !cupomAniversario) {
      setCupomInput("");
      setCupomPreview(null);

      toast.error(
        "Cupons não são aplicados a inscrições de eventos."
      );

      return;
    }

    if (cart.length !== 1 && !cupomAniversario) {
      setCupomPreview(null);

      toast.error(
        "O cupom só pode ser usado quando houver 1 item no carrinho."
      );

      return;
    }

    if (
      !requireAuth({
        title: "Entre para usar o cupom",
        message:
          "Crie sua conta ou entre para validar e usar seu cupom.",
        returnTo:
          `${window.location.pathname}` +
          `${window.location.search}`,
      })
    ) {
      return;
    }

    if (!cupomInput) return;

    try {
      const r = await fetch(
        `${API.BASE_URL}/api/billing/coupon/apply`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            codigo: cupomInput.trim(),
            items: cart.map((c) => ({
              planoId: c.planoId,
              periodicidade: c.periodicidade,
            })),
          }),
        }
      );

      if (!r.ok) {
        const e = await r.json();

        toast.error(
          e.message || "Cupom inválido"
        );

        setCupomPreview(null);
        return;
      }

      const data = await r.json();

      setCupomPreview({
        total: data.total,
        base: data.base,
        desconto: data.desconto,
        codigo: data.cupom.codigo,
        tipo: data.cupom.tipo,
      });
    } catch {
      toast.error(
        "Erro ao validar cupom."
      );
    }
  }

  async function startTrial() {
    if (
      !requireAuth({
        title:
          "Entre para iniciar seu mês grátis",
        message:
          "Crie sua conta ou entre para ativar seu período gratuito.",
        returnTo:
          `${window.location.pathname}` +
          `${window.location.search}`,
      })
    ) {
      return;
    }

    if (carrinhoTemCompraIndividual) {
      toast.error(
        "Eventos, aulas ao vivo e replays não participam do mês grátis."
      );

      return;
    }

    if (trialAtivoAgora) {
      toast.success("Seu mês grátis já está ativo ✅");
      return;
    }

    if (trialJaUsado) {
      toast.error("Você já usou o mês grátis nesta conta.");
      return;
    }

    if (isBloqueada) {
      toast.error("Sua conta está bloqueada. Finalize um pagamento para liberar.");
      return;
    }

    if (cart.length === 0) {
      toast.error("Selecione um item para usar o mês grátis.");
      return;
    }

    if (cart.length > 1) {
      toast.error("O mês grátis só pode ser usado com 1 item no carrinho.");
      return;
    }

    const item = cart[0];

    try {
      const r = await fetch(`${API.BASE_URL}/api/billing/start-trial`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          planoId: item.planoId,
          periodicidade: item.periodicidade,
        }),
      });

      const data = await r.json().catch(() => ({}));

      if (!r.ok) {
        toast.error(data.message || "Erro ao iniciar mês grátis");
        return;
      }

      toast.success("🎉 Mês grátis iniciado com sucesso!");
      await loadMe();

      if (redirectAfterPayment) {
        window.location.href = redirectAfterPayment;
      }
    } catch (e) {
      console.error(e);
      toast.error("Erro ao iniciar mês grátis");
    }
  }

  async function pollPaymentStatus(pagamentoId: string) {
    try {
      setPolling(true);
      const start = Date.now();
      const timeoutMs = 2 * 60 * 1000;
      const intervalMs = 12000;

      while (Date.now() - start < timeoutMs) {
        const me = await fetch(`${API.BASE_URL}/api/billing/me`, { headers });
        const data = await me.json();

        const pago = (data.pagamentos || []).find(
          (p: Pagamento) => p.id === pagamentoId
        );

        if (pago?.status === "APROVADO") {
          toast.success("Pagamento aprovado com sucesso! 🎉");
          setPixCopiaECola(null);
          setPixQrUrl(null);
          setBoletoLinha(null);
          setBoletoPdf(null);
          setPendingPaymentId(null);
          setPolling(false);
          await loadMe();
          localStorage.removeItem(LS_KEY);

          if (checkoutOperacaoStorageKey) {
            localStorage.removeItem(
              checkoutOperacaoStorageKey
            );
          }

          setCheckoutBloqueado(false);
          setCheckoutInconclusivo(null);

          if (redirectAfterPayment) {
            window.location.href = redirectAfterPayment;
            return;
          }

          return;
        }

        await new Promise((r) => setTimeout(r, intervalMs));
      }
    } finally {
      setPolling(false);
    }
  }

  useEffect(() => {
    if (
      !isAuthenticated ||
      !retornoMercadoPago
        .pagamentoId
    ) {
      return;
    }

    if (
      retornoMercadoPago
        .status ===
      "failure"
    ) {
      toast.error(
        "O pagamento não foi concluído."
      );

      return;
    }

    if (
      retornoMercadoPago
        .status ===
        "approved" ||
      retornoMercadoPago
        .status ===
        "pending"
    ) {
      setPendingPaymentId(
        retornoMercadoPago
          .pagamentoId
      );

      void pollPaymentStatus(
        retornoMercadoPago
          .pagamentoId
      );
    }

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isAuthenticated,
    retornoMercadoPago.status,
    retornoMercadoPago.pagamentoId,
  ]);

  async function startCheckout() {
    if (
      checkoutEmAndamentoRef.current ||
      checkoutBloqueado
    ) {
      return;
    }
    if (
      !requireAuth({
        title:
          "Entre para comprar",
        message:
          "Crie sua conta ou entre para finalizar esta compra.",
        returnTo:
          `${window.location.pathname}` +
          `${window.location.search}`,
      })
    ) {
      return;
    }
    if (bloquearCheckoutEfetivo) {
      toast.error(
        `Seu mês grátis está ativo. Você poderá escolher a forma de pagamento quando faltarem 7 dias para terminar.\n\nDias restantes: ${billingState?.diasRestantes}`
      );
      return;
    }

    const err = validarCamposAntesDoCheckout();
    if (err) return toast.error(err);

    checkoutEmAndamentoRef.current = true;
    setCheckoutEmAndamento(true);
    setPixCopiaECola(null);
    setPixQrUrl(null);
    setBoletoLinha(null);
    setBoletoPdf(null);
    setPendingPaymentId(null);

    try {
      if (!checkoutOperacaoStorageKey) {
        throw new Error(
          "CHECKOUT_USUARIO_OU_CONTEXTO_INDISPONIVEL"
        );
      }

      const assinaturaCheckout = JSON.stringify({
        contexto: activeContextKey,
        items: cart.map((item) => ({
          planoId: item.planoId,
          periodicidade: item.periodicidade,
        })),
        metodo: method,
        cupom: cupomInput.trim().toUpperCase(),
      });

      const chaveCliente = obterChaveCheckout(
        checkoutOperacaoStorageKey,
        assinaturaCheckout
      );

      const pagamentoDeEvento =
        cart.length === 1 &&
        cart[0].categoria === "EVENTO";

      const pagamentoEmBundle =
        cart.length > 1 &&
        !pagamentoDeEvento;

      if (
        pagamentoEmBundle
      ) {
        const bundlePayload = {
          items:
            cart.map((c) => ({
              planoId:
                c.planoId,

              periodicidade:
                c.periodicidade,
            })),

          metodo:
            method,

          cupom:
            cupomInput.trim().toUpperCase() || null,

          returnTo:
            redirectAfterPayment ||
            "/pagamentos",

          pagador,

          chaveCliente,
        };

        const rBundle =
          await fetch(
            `${API.BASE_URL}/api/billing/checkout-bundle`,
            {
              method:
                "POST",

              headers,

              body:
                JSON.stringify(
                  bundlePayload
                ),
            }
          );

        const data =
          await rBundle
            .json()
            .catch(() => ({}));

        if (!rBundle.ok) {
          if (
            rBundle.status === 409 &&
            [
              "BILLING_CHECKOUT_OPERATION_EXISTS",
              "BILLING_CHECKOUT_OPERATION_ALREADY_STARTED",
              "BILLING_CHECKOUT_IDEMPOTENCY_CONFLICT",
            ].includes(data?.code)
          ) {
            bloquearCheckoutInconclusivo(
              data?.pagamentoId ?? null
            );
            return;
          }

          if (
            rBundle.status === 503 &&
            data?.code ===
              "BILLING_CHECKOUT_EXTERNAL_RECONCILIATION_REQUIRED"
          ) {
            bloquearCheckoutInconclusivo(data.pagamentoId);
            return;
          }
          if (
            rBundle.status === 403 &&
            data?.code === "TRIAL_ACTIVE"
          ) {
            toast.error(
              data?.message ||
                "Seu mês grátis ainda está ativo."
            );

            await loadMe();
            return;
          }

          toast.error(
            data?.message ||
              "Não foi possível iniciar o pagamento."
          );

          return;
        }

        if (
          data.pix?.copiaECola ||
          data.pix?.qrCodeUrl
        ) {
          setPendingPaymentId(
            data.pagamento?.id || null
          );

          setPixCopiaECola(
            data.pix?.copiaECola || null
          );

          setPixQrUrl(
            data.pix?.qrCodeUrl || null
          );

          if (data.pagamento?.id) {
            void pollPaymentStatus(
              data.pagamento.id
            );
          }

          return;
        }

        if (
          data.boleto?.pdfUrl ||
          data.boleto?.linhaDigitavel
        ) {
          setPendingPaymentId(
            data.pagamento?.id || null
          );

          setBoletoLinha(
            data.boleto?.linhaDigitavel || null
          );

          setBoletoPdf(
            data.boleto?.pdfUrl || null
          );

          if (data.pagamento?.id) {
            void pollPaymentStatus(
              data.pagamento.id
            );
          }

          return;
        }

        if (data.checkoutUrl) {
          window.location.href =
            data.checkoutUrl;

          return;
        }

        toast.success(
          data.message ||
            "Pagamento iniciado."
        );

        await loadMe();
        return;
      }

      for (const item of cart) {
        const r = await fetch(`${API.BASE_URL}/api/billing/checkout`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            planoId: item.planoId,
            periodicidade: item.periodicidade,
            metodo: method,
            cupom:
              item.categoria ===
                "EVENTO"
                ? null
                : cart.length === 1
                  ? cupomInput ||
                    null
                  : null,
            returnTo:
              redirectAfterPayment ||
              "/pagamentos",
            pagador,
            chaveCliente,
          }),
        });

        const data = await r.json();

        if (!r.ok) {
          if (
            r.status === 409 &&
            [
              "BILLING_CHECKOUT_OPERATION_EXISTS",
              "BILLING_CHECKOUT_OPERATION_ALREADY_STARTED",
              "BILLING_CHECKOUT_IDEMPOTENCY_CONFLICT",
            ].includes(data?.code)
          ) {
            bloquearCheckoutInconclusivo(
              data?.pagamentoId ?? null
            );
            return;
          }

          if (
            r.status === 503 &&
            data?.code ===
              "BILLING_CHECKOUT_EXTERNAL_RECONCILIATION_REQUIRED"
          ) {
            bloquearCheckoutInconclusivo(data.pagamentoId);
            return;
          }

          if (r.status === 403 && data.code === "TRIAL_ACTIVE") {
            toast.error(data.message || "Trial ativo. Volte quando faltarem 7 dias.");
            await loadMe();
            return;
          }
          toast.error(data.message || `Erro ao iniciar pagamento (${item.label})`);
          return;
        }

        if (data.pix?.copiaECola || data.pix?.qrCodeUrl) {
          setPendingPaymentId(data.pagamento?.id || null);
          setPixCopiaECola(data.pix?.copiaECola || null);
          setPixQrUrl(data.pix?.qrCodeUrl || null);
          if (data.pagamento?.id) pollPaymentStatus(data.pagamento.id);
          return;
        }

        if (data.boleto?.pdfUrl || data.boleto?.linhaDigitavel) {
          setPendingPaymentId(data.pagamento?.id || null);
          setBoletoLinha(data.boleto?.linhaDigitavel || null);
          setBoletoPdf(data.boleto?.pdfUrl || null);
          if (data.pagamento?.id) pollPaymentStatus(data.pagamento.id);
          return;
        }

        if (data.checkoutUrl) {
          window.location.href = data.checkoutUrl;
          return;
        }
      }

      toast.error("Pagamento(s) iniciado(s). Atualizando status...");
      await loadMe();
    } catch (e) {
      console.error(
        "[billing] Falha ao iniciar ou recuperar checkout:",
        e
      );

      const mensagem =
        e instanceof Error ? e.message : "";

      if (
        mensagem === "CHECKOUT_INTENCAO_ANTERIOR_PENDENTE"
      ) {
        setCheckoutBloqueado(true);

        toast.error(
          "Existe uma tentativa de pagamento anterior. " +
          "Verifique essa compra antes de iniciar outra."
        );
      } else if (
        mensagem === "CHECKOUT_USUARIO_OU_CONTEXTO_INDISPONIVEL"
      ) {
        toast.error(
          "Não foi possível identificar seu perfil de pagamento."
        );
      } else {
        bloquearCheckoutInconclusivo();
      }
    } finally {
      checkoutEmAndamentoRef.current = false;
      setCheckoutEmAndamento(false);
    }
  }

  async function cancelSub(planoId?: string) {
    if (
      !requireAuth({
        title:
          "Entre para iniciar seu mês grátis",
        message:
          "Crie sua conta ou entre para ativar seu período gratuito.",
        returnTo:
          `${window.location.pathname}` +
          `${window.location.search}`,
      })
    ) {
      return;
    }

    if (!confirm("Tem certeza que deseja cancelar essa assinatura?")) return;
    try {
      const r = await fetch(`${API.BASE_URL}/api/billing/cancel`, {
        method: "POST",
        headers,
        body: JSON.stringify({ planoId: planoId || null }),
      } as any);

      const data = await r.json().catch(() => ({}));
      if (!r.ok) return toast.error(data.message || "Erro ao cancelar");
      toast.success("Assinatura cancelada.");
      await loadMe();
    } catch {
      toast.error("Erro ao cancelar");
    }
  }

  if (loading) return <div className="p-6">Carregando pagamentos...</div>;

  const trialEndsAt = billingState?.trialEndsAt ?? assinaturaSingle?.trialEndsAt ?? null;
  const diasTrial = diasRestantesIso(trialEndsAt);

  const mostrarMsgTrial =
    trialAtivoAgora &&
    !isBloqueada &&
    !carrinhoSomenteAvulso;

  function onlyDigits(v: string) {
    return (v || "").replace(/\D+/g, "");
  }

  function onlyNameChars(v: string) {
    return (v || "").replace(/[^A-Za-zÀ-ÿ' -]+/g, "");
  }

  function sanitizeEmail(v: string) {
    return (v || "").replace(/\s+/g, "");
  }

  function sanitizeCpf(v: string) {
    return onlyDigits(v).slice(0, 11);
  }

  function isValidEmail(email: string) {
    const re = /^[A-Za-z][A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
    return re.test(email);
  }

  function isValidName(name: string) {
    const re = /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ' -]*$/;
    return re.test(name.trim());
  }

  return (
    <div className="max-w-6xl mx-auto p-4 md:p-8">
      <Link
        href="/perfil"
        aria-label="Voltar para perfil"
        title="Voltar para perfil"
        className="inline-flex h-10 w-10 items-center justify-center
          rounded-full border border-green-800 bg-white text-green-900
          shadow-sm hover:bg-green-50 focus:outline-none
          focus:ring-2 focus:ring-green-700/30 mt-2"
      >
        <ArrowLeft className="h-5 w-5" />
      </Link>

      <h1 className="text-2xl md:text-3xl font-bold mt-3">Assinaturas & Pagamentos</h1>
      <p className="text-sm text-gray-600 mb-6">
        {contextoLearningEspecial ? (
          <>
            Para este tipo de perfil,
            está disponível o plano{" "}
            <b>Learning</b>, que permite
            escolher até{" "}
            <b>
              3 metodologias diferentes
              por mês
            </b>
            . Metodologias avulsas e
            eventos ao vivo/replays pagos
            continuam disponíveis
            separadamente.
          </>
        ) : (
          <>
            Escolha{" "}
            <b>
              uma ou mais
            </b>{" "}
            assinaturas/metodologias.
            Você pode combinar como
            quiser: Pro, Learning, Plus e
            metodologias avulsas.
          </>
        )}
      </p>

      <div className="mb-6 rounded-lg border bg-emerald-50 text-emerald-900 p-3 text-sm">
        <ul className="list-disc pl-4 space-y-1">
          <li>Rede social aberta: posts/DMs ilimitados para todos. Vídeos ≤ 60s.</li>
          <li>Vinculação do atleta com 1 organização e 1 professor é sempre grátis.</li>
          <li>Limites valem para dados operacionais (treinos, templates, agendamentos), não para posts/DMs.</li>
        </ul>
      </div>

      <section className="mb-8 p-4 border rounded-xl bg-white shadow-sm">
        <div className="flex items-center gap-2 mb-2">
          <BadgeCheck className="w-5 h-5" />
          <h2 className="font-semibold text-lg">Suas assinaturas ativas</h2>
        </div>

        {isBloqueada && (
          <div className="mb-4 rounded-md bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
            Sua conta está <b>bloqueada</b>. Para liberar, finalize um pagamento aprovado.
          </div>
        )}

        {canceladaComAcessoMaisProxima && (
          <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <div className="font-semibold">
              Você cancelou. Permanece ativa até{" "}
              <b>{formatDateBR(canceladaComAcessoMaisProxima.renovaEm) ?? "—"}</b>.
            </div>
            <div className="mt-1 text-xs text-amber-900/80">
              Até essa data você continua com acesso normalmente.
            </div>
          </div>
        )}

        {assinaturasAtivasDeVerdade.length === 0 ? (
          <div className="text-gray-700">
            Você ainda não possui assinatura ativa.

            {showCanceladoUI && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                <div className="font-semibold">Sua assinatura foi cancelada.</div>
                <div className="mt-1">
                  Para voltar a ter acesso, escolha um plano abaixo e finalize um novo pagamento.
                </div>
              </div>
            )}

            {trialAtivoAgora ? (
              <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                Seu mês grátis já está ativo ✅
              </div>
            ) : trialJaUsado ? (
              <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
                Você já usou o mês grátis nesta conta.
              </div>
            ) : (
              <div className="mt-3">
                <button
                  onClick={startTrial}
                  disabled={polling || !trialDisponivel}
                  className="px-4 py-2 rounded-lg bg-green-800 text-white font-semibold disabled:opacity-60"
                >
                  🎁 Começar mês grátis (1x por conta)
                </button>

                <p className="text-xs text-gray-500 mt-2">
                  O mês grátis vale para 1 item do carrinho: plano, metodologia avulsa ou evento ao vivo.
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            {assinaturasAtivasDeVerdade.map((a) => {
              const s = String(a.status ?? "—").toUpperCase();
              const isA = s === "ATIVA";
              const isT = s === "TRIAL";
              const ends = a.trialEndsAt ?? null;

              return (
                <div
                  key={a.id}
                  className="rounded-lg border p-3 flex flex-col md:flex-row md:items-center md:justify-between gap-2"
                >
                  <div>
                    <div className="font-semibold">
                      {getPlan(
                        a.plano
                      )?.title ??
                        a.plano}
                    </div>
                    <div className="text-sm text-gray-600">
                      Status:{" "}
                      <span
                        className={
                          isA
                            ? "text-emerald-700 font-semibold"
                            : isT
                            ? "text-green-700 font-semibold"
                            : "text-gray-700"
                        }
                      >
                        {s}
                      </span>
                      {a.periodicidade ? ` · ${a.periodicidade}` : ""}
                    </div>

                    {isT && ends && (
                      <div className="text-xs text-gray-600 mt-1">
                        Trial termina em {formatDateBR(ends) ?? "—"}{" "}
                        {diasRestantesIso(ends) != null
                          ? `(faltam ${diasRestantesIso(ends)} dia(s))`
                          : ""}
                      </div>
                    )}
                  </div>

                  <div className="flex gap-2">
                    <button
                      onClick={() => cancelSub(a.planoId ?? undefined)}
                      disabled={polling}
                      className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-red-700 flex items-center gap-2 disabled:opacity-60"
                    >
                      <XCircle className="w-4 h-4" /> Cancelar
                    </button>
                  </div>
                </div>
              );
            })}

            {billingState?.precisaEscolherPagamento && !billingState?.bloqueado && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <div className="font-semibold">Seu mês está acabando!</div>
                  <div className="mt-1">
                    Faltam <b>{billingState?.diasRestantes ?? "—"}</b> dia(s).
                    Para continuar, renove mais 1 mês e escolha novamente suas metodologias
                    (pode manter as mesmas ou trocar).
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      onClick={() => setOpenPagamentoModal(true)}
                      className="px-3 py-2 rounded-lg border border-amber-300 bg-white text-amber-900 disabled:opacity-60"
                      disabled={polling}
                    >
                      Renovar agora
                    </button>
                  </div>
                </div>
              )}
          </div>
        )}

        {isTrial && trialEndsAt && (
          <div className="mt-3 text-sm text-gray-700">
            <div className="font-semibold text-emerald-800">Trial ativo ✅</div>
            <div className="text-gray-600">
              Termina em <b>{formatDateBR(trialEndsAt) ?? "—"}</b>{" "}
              {diasTrial != null ? `(faltam ${diasTrial} dia(s))` : ""}
            </div>
            <div className="text-xs text-gray-500 mt-1">
              Durante o trial, você só precisa pagar quando faltarem 7 dias.
            </div>
          </div>
        )}
      </section>

      <section className="mb-6 p-4 border rounded-xl bg-white shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <Layers className="w-5 h-5" />
          <h2 className="font-semibold text-lg">Tipo de assinatura</h2>
        </div>

        <p className="text-sm text-gray-600 mb-3">
          As assinaturas Pro/Learning/Plus mudam conforme o tipo de usuário. Metodologias são independentes.
        </p>

        <div className="flex flex-wrap gap-2">
          {(
            !isAuthenticated
              ? (
                  [
                    "Atleta",
                    "Olheiro",
                    "Professor",
                    "Organizações",
                    "Learning",
                  ] as RoleUI[]
                )
              : isPerfilLearningEspecial
                ? (
                    [
                      "Learning",
                    ] as RoleUI[]
                  )
                : (
                    [
                      "Atleta",
                      "Olheiro",
                      "Professor",
                      "Organizações",
                    ] as RoleUI[]
                  )
          ).map((r) => {
            const disabled =
              isAuthenticated &&
              r !== roleUI;

            return (
              <button
                key={r}
                disabled={disabled}
                onClick={() => setRoleSelected(r)}
                className={`px-3 py-2 rounded-lg border text-sm font-semibold ${
                  roleSelected === r ? "bg-green-700 text-white border-green-700" : "bg-white text-gray-800"
                } ${disabled ? "opacity-40 cursor-not-allowed" : "hover:bg-gray-50"}`}
                title={disabled ? "Seu tipo de conta não permite trocar" : ""}
              >
                {r}
              </button>
            );
          })}
        </div>
      </section>

      <section className="mb-6 p-4 border rounded-xl bg-white shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <Layers className="w-5 h-5" />
          <h2 className="font-semibold text-lg">Plano principal</h2>
        </div>

        <p className="text-sm text-gray-600 mb-3">
          Escolha <b>1</b> plano mensal. Quando virar o mês, você poderá renovar e escolher novamente as metodologias do seu plano.
        </p>

        {(() => {
          const opts: { id: string; show: boolean }[] = [];

          if (
            roleSelected ===
            "Learning"
          ) {
            if (
              allowLearning
            ) {
              opts.push({
                id:
                  "LEARNING_3",
                show:
                  true,
              });
            }
          } else if (
            roleSelected ===
            "Olheiro"
          ) {
            opts.push({ id: "OLHEIRO_PRO", show: true });
          } else if (roleSelected === "Professor") {
            opts.push({ id: planId("Professor", "PRO"), show: true });
            if (allowLearning) {
              opts.push({ id: planId("Professor", "LEARNING_1"), show: true });
              opts.push({ id: planId("Professor", "LEARNING_3"), show: true });
            }
          } else if (roleSelected === "Organizações") {
            opts.push({ id: planId("Organizações", "PRO"), show: true });
            if (allowLearning) {
              opts.push({ id: planId("Organizações", "LEARNING_3"), show: true });
            }
          } else {
            opts.push({ id: planId("Atleta", "PRO"), show: true });
            if (allowLearning) {
              opts.push({ id: planId("Atleta", "LEARNING_1"), show: true });
              opts.push({ id: planId("Atleta", "LEARNING_3"), show: true });
            }
          }

          return (
            <div className="grid md:grid-cols-2 gap-3">
              {opts.filter(o => o.show).map(({ id }) => {
                const p = getPlan(id);
                const title = p?.title ?? id;
                const price = p?.monthly ?? 0;
                const benefits = p?.benefits ?? [];

                return (
                  <label
                    key={id}
                    id={`plano-principal-${id}`}
                    className="rounded-lg border p-3 cursor-pointer hover:bg-gray-50 flex gap-3"
                  >
                    <input
                      type="checkbox"
                      checked={selectedMain === id}
                      onChange={() => setSelectedMain((prev) => (prev === id ? null : id))}
                      className="mt-1 h-4 w-4 rounded-full"
                    />
                    <div className="flex-1">
                      <div className="font-semibold">{title}</div>
                      <div className="text-sm text-gray-700 mt-1">Mensal: <b>{brl(price)}</b></div>
                      <ul className="list-disc pl-5 text-sm text-gray-600 mt-2 space-y-1">
                        {benefits.map((b, i) => <li key={i}>{b}</li>)}
                      </ul>
                      <div className="text-xs text-gray-500 mt-2">ID: <b>{id}</b></div>
                    </div>
                  </label>
                );
              })}
            </div>
          );
        })()}
      </section>

      {allowMetodologias && (
      <section className="mb-6 p-4 border rounded-xl bg-white shadow-sm">
        <div className="flex items-center gap-2 mb-2">
          <Receipt className="w-5 h-5 text-amber-700" />
          <h2 className="font-semibold text-lg">Metodologias avulsas</h2>
        </div>

        <p className="text-sm text-gray-600 mb-3">
          Pague <b>por metodologia</b>. Você escolhe uma ou mais e paga um valor mensal por cada uma.
        </p>

        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5 mb-3">
          <input
            value={buscaMetod}
            onChange={(e) => {
              setBuscaMetod(e.target.value);
              setLimiteMetodologias(3);
            }}
            placeholder="Buscar metodologia..."
            className="border rounded-md px-3 py-2"
          />

          <select
            value={filtroNivelMetod}
            onChange={(e) => {
              setFiltroNivelMetod(e.target.value as typeof filtroNivelMetod);
              setLimiteMetodologias(3);
            }}
            className="border rounded-md px-3 py-2"
          >
            <option value="TODOS">Todos os níveis</option>
            <option value="Base">Base</option>
            <option value="Avancado">Avançado</option>
            <option value="Performance">Performance</option>
          </select>

          <select
            value={filtroConteudoMetod}
            onChange={(e) => {setFiltroConteudoMetod(e.target.value as any); setLimiteMetodologias(3);}}
            className="border rounded-md px-3 py-2"
          >
            <option value="TODOS">Qualquer conteúdo</option>
            <option value="VIDEOS">Só vídeos</option>
            <option value="TREINOS">Só treinos</option>
            <option value="AMBOS">Vídeos + Treinos</option>
          </select>

          <select
            value={filtroPublicoMetod}
            onChange={(e) => {setFiltroPublicoMetod(e.target.value as any); setLimiteMetodologias(3);}}
            className="border rounded-md px-3 py-2"
          >
            <option value="TODOS">Público: Todos</option>
            <option value="ATLETAS">Atletas</option>
            <option value="PROFISSIONAIS">Profissionais</option>
            <option value="AMBOS">Ambos</option>
          </select>

          <select
            value={filtroPrecoMetod}
            onChange={(e) => {
              setFiltroPrecoMetod(
                e.target.value as FaixaPrecoMetodologia
              );
              setLimiteMetodologias(3);
            }}
            className="min-w-0 rounded-md border px-3 py-2"
          >
            <option value="TODOS">Todos os preços</option>
            <option value="GRATUITO">Gratuito</option>
            <option value="ATE_20">R$ 0,01 a R$ 20</option>
            <option value="20_40">Acima de R$ 20 até R$ 40</option>
            <option value="40_60">Acima de R$ 40 até R$ 60</option>
            <option value="60_80">Acima de R$ 60 até R$ 80</option>
            <option value="80_100">Acima de R$ 80 até R$ 100</option>
            <option value="ACIMA_100">Acima de R$ 100</option>
          </select>
        </div>

        <div className="grid md:grid-cols-2 gap-3">
          {metodologiasFiltradas
            .slice(0, limiteMetodologias)
            .map((m) => {
            const preco = Number(m.precoAssinaturaMensal ?? 0);

            return (
              <label
                key={m.id}
                id={`metodologia-avulsa-${m.id}`}
                className="rounded-lg border p-3 cursor-pointer hover:bg-gray-50 flex gap-3"
              >
                <input
                  type="checkbox"
                  checked={!!pickMetods[m.id]}
                  onChange={(e) => setPickMetods((prev) => ({ ...prev, [m.id]: e.target.checked }))}
                  className="mt-1"
                />

                <div className="flex-1">
                  <div className="font-semibold">{m.titulo}</div>
                  {m.descricao ? <div className="text-sm text-gray-600">{m.descricao}</div> : null}

                  <div className="mt-2 text-xs text-gray-500 flex flex-wrap gap-x-3 gap-y-1">
                    <span>Pontos: <b>{m.pontosTotal ?? 0}</b></span>
                    <span>Nível: <b>{m.nivel}</b></span>
                    <span>Semanas: <b>{m.totalSemanas ?? 0}</b></span>
                    <span>Vídeos: <b>{m.videoCount ?? 0}</b></span>
                    <span>Treinos: <b>{m.treinoCount ?? 0}</b></span>
                    <span>Aulas ao vivo: <b>{m.aulaAoVivoCount ?? 0}</b></span>
                    <span>Itens: <b>{m._count?.itens ?? 0}</b></span>
                    <span>
                      Público:{" "}
                      <b>
                        {String(m.publicoAlvo ?? "—").toUpperCase() === "ATLETAS"
                          ? "Atletas"
                          : String(m.publicoAlvo ?? "").toUpperCase() === "PROFISSIONAIS"
                          ? "Profissionais"
                          : String(m.publicoAlvo ?? "").toUpperCase() === "AMBOS"
                          ? "Ambos"
                          : "Todos"}
                      </b>
                    </span>
                  </div>

                  {getCriadorLabel(m) ? (
                    <div className="text-sm text-gray-700 mt-2">
                      <b>Criador:</b> {getCriadorLabel(m)}
                    </div>
                  ) : null}

                  <div className="text-sm text-gray-800 mt-2">
                    <b>Mensal:</b> {brl(m.precoAssinaturaMensal)}
                  </div>

                  <div className="text-xs text-gray-500 mt-1">
                    ID: <b>{m.id}</b>
                  </div>
                </div>
              </label>
            );
          })}

          {metodologiasFiltradas.length === 0 && (
            <div className="text-sm text-gray-600">
              Nenhuma metodologia encontrada com esses filtros.
            </div>
          )}
        </div>
        {metodologiasFiltradas.length > 3 && (
          <div className="mt-3 flex flex-col items-center gap-2">
            <p className="text-xs text-gray-500">
              Mostrando{" "}
              {Math.min(limiteMetodologias, metodologiasFiltradas.length)}
              {" "}de {metodologiasFiltradas.length} metodologias
            </p>

            {limiteMetodologias < metodologiasFiltradas.length ? (
              <button
                type="button"
                onClick={() => setLimiteMetodologias((n) => n + 5)}
                className="rounded-lg border border-green-200 px-4 py-2 text-sm font-semibold text-green-800"
              >
                ↓ Ver mais 5
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setLimiteMetodologias(3)}
                className="rounded-lg border px-4 py-2 text-sm"
              >
                Mostrar menos
              </button>
            )}
          </div>
        )}
      </section>
      )}

      <div className="rounded-2xl border bg-white p-5 mt-4 mb-6">
        <div className="flex items-center gap-2 mb-2">
          <Radio className="w-5 h-5 text-green-700" />
          <h2 className="font-semibold text-lg">Eventos ao vivo</h2>
        </div>

        <p className="text-sm text-gray-700 mb-4">
          Pague por uma{" "}
          <b>
            aula ao vivo ou replay
          </b>
          . Eventos finalizados continuam
          disponíveis para compra durante os
          sete dias em que o replay estiver
          ativo.
        </p>

        <input
          value={buscaAulaAoVivo}
          onChange={(e) => {
            setBuscaAulaAoVivo(e.target.value);
            setLimiteAulas(3);
          }}
          placeholder="Buscar evento ao vivo..."
          className="w-full rounded-lg border px-3 py-2 mb-3"
        />

        <div className="grid gap-3">
          {aulasAoVivoFiltradas
            .slice(0, limiteAulas)
            .map((aula) => {
              const checked = !!pickAulasAoVivo[aula.id];
              const dataLabel = formatDateTimeBR(aula.dataInicio);
              const ehReplay =
                aula.status ===
                  "FINALIZADA" &&
                aula.replayDisponivel ===
                  true;

              const finalizacaoLabel =
                formatDateTimeBR(
                  aula.finalizouEm ||
                    aula.dataFim
                );

              const validadeReplayLabel =
                ehReplay
                  ? formatarTempoRestanteReplay(
                      aula.replayExpiraEm,
                      agoraPagamentos
                    )
                  : "";
              const criadorLabel = getCriadorLabel(aula);
              const convidadosLabel = getConvidadosLabel(aula);

              return (
                <label
                  key={aula.id}
                  id={`aula-ao-vivo-${aula.id}`}
                  className="rounded-lg border p-3 cursor-pointer hover:bg-gray-50 flex gap-3"
                >
                  <div className="flex gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        if (!e.target.checked) {
                          setPickAulasAoVivo({});
                          return;
                        }

                        if (
                          cart.some(
                            item =>
                              item.categoria !== "AULA_AO_VIVO"
                          )
                        ) {
                          toast.error(
                            "Finalize ou remova os outros produtos do carrinho antes de selecionar uma live."
                          );

                          return;
                        }

                        setPickAulasAoVivo({
                          [aula.id]: true,
                        });
                      }}
                    />

                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-green-950">{aula.titulo}</div>

                      {aula.descricao ? (
                        <div className="text-sm text-gray-600 line-clamp-2">
                          {aula.descricao}
                        </div>
                      ) : null}

                      <div className="mt-2 text-sm text-gray-700">
                        <b>Data:</b>{" "}
                        {dataLabel || "Data em breve"}
                      </div>

                      <div className="text-sm text-gray-700">
                        <b>Status:</b>{" "}

                        {ehReplay
                          ? "Replay disponível"
                          : aula.status ===
                            "AO_VIVO"
                          ? "Ao vivo agora"
                          : "Agendada"}
                      </div>

                      {ehReplay &&
                      finalizacaoLabel ? (
                        <div className="text-sm text-gray-700">
                          <b>Finalizada em:</b>{" "}
                          {finalizacaoLabel}
                        </div>
                      ) : null}

                      {ehReplay &&
                      validadeReplayLabel ? (
                        <div className="mt-2 w-fit rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                          {validadeReplayLabel}
                        </div>
                      ) : null}

                      {criadorLabel ? (
                        <div className="text-sm text-gray-700 mt-2">
                          <b>Criador:</b> {criadorLabel}
                        </div>
                      ) : null}

                      {convidadosLabel ? (
                        <div className="text-sm text-gray-700 mt-1">
                          <b>Convidados:</b> {convidadosLabel}
                        </div>
                      ) : null}

                      <div className="mt-2 font-bold text-green-950">
                        Acesso único:{" "}
                        {Number(aula.precoAcesso || 0).toLocaleString("pt-BR", {
                          style: "currency",
                          currency: "BRL",
                        })}
                      </div>

                      <div className="text-xs text-gray-500 mt-1">
                        ID: {aula.id}
                      </div>
                    </div>
                  </div>
                </label>
              );
            })}

          {aulasAoVivoFiltradas.length === 0 ? (
            <div className="rounded-xl border border-dashed p-4 text-sm text-gray-500">
              Nenhum evento ao vivo pago ou replay disponível no momento.
            </div>
          ) : null}
        </div>
        {aulasAoVivoFiltradas.length > 3 && (
                        <div className="mt-3 flex flex-col items-center gap-2">
                          <p className="text-xs text-gray-500">
                            Mostrando{" "}
                            {Math.min(limiteAulas, aulasAoVivoFiltradas.length)}
                            {" "}de {aulasAoVivoFiltradas.length} aulas
                          </p>

                          {limiteAulas < aulasAoVivoFiltradas.length ? (
                            <button
                              type="button"
                              onClick={() => setLimiteAulas((n) => n + 5)}
                              className="rounded-lg border border-green-200 px-4 py-2 text-sm font-semibold text-green-800"
                            >
                              ↓ Ver mais 5
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setLimiteAulas(3)}
                              className="rounded-lg border px-4 py-2 text-sm"
                            >
                              Mostrar menos
                            </button>
                          )}
                        </div>
        )}
      </div>

      <section className="mb-6 p-4 border rounded-xl bg-white shadow-sm">
        <div className="flex items-center gap-2 mb-2">
          <Layers className="w-5 h-5" />
          <h2 className="font-semibold text-lg">Resumo do que você escolheu</h2>
        </div>

        {cart.length === 0 ? (
          <div className="text-sm text-gray-600">Selecione um ou mais planos/metodologias acima para montar seu pagamento.</div>
        ) : (
          <div className="mt-2">
            <div className="space-y-2">
              {cart.map((it) => (
                <div key={`${it.planoId}-${it.periodicidade}`} className="flex items-center justify-between rounded-lg border p-3">
                  <div>
                    <div className="font-semibold">{it.label}</div>
                    <div className="text-xs text-gray-600">
                      {it.planoId} · {it.periodicidade}
                    </div>
                  </div>
                  <div className="font-semibold">{brl(it.price)}</div>
                </div>
              ))}
            </div>

            {carrinhoTemCompraIndividual && (
              <div
                className={`mt-3 rounded-lg border p-3 text-sm ${
                  carrinhoIndividualInvalido
                    ? "border-red-200 bg-red-50 text-red-800"
                    : "border-green-200 bg-green-50 text-green-900"
                }`}
              >
                {carrinhoIndividualInvalido
                  ? "Remova os demais produtos para finalizar esta compra individual."
                  : "Eventos, lives e replays são compras individuais e não participam do mês grátis."}
              </div>
            )}

            <div className="mt-3 flex items-center justify-between border-t pt-3">
              <div className="text-sm text-gray-600">
                Total: <b className="text-gray-900">{brl(totalComCupomLocal())}</b>
                {mostrarMsgTrial ? (
                  <span className="block text-xs text-emerald-700">
                    Trial ativo: a cobrança pode começar só após o fim do mês grátis (conforme regra do backend).
                  </span>
                ) : null}
              </div>

              {carrinhoTemCompraIndividual ? null : trialAtivoAgora ? (
                  <div className="px-3 py-2 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 text-sm font-semibold">
                    ✅ Mês grátis já está ativo
                  </div>
                ) : trialJaUsado ? (
                  <div className="px-3 py-2 rounded-lg border border-gray-200 bg-gray-50 text-gray-700 text-sm font-semibold">
                    Você já usou o mês grátis
                  </div>
                ) : (
                  <button
                    onClick={startTrial}
                    className="px-3 py-2 rounded-lg border border-green-800 text-green-900 font-semibold hover:bg-green-50 disabled:opacity-60"
                    disabled={polling || !trialDisponivel || cart.length !== 1}
                    title={
                      cart.length !== 1
                        ? "O mês grátis só pode ser usado com 1 item no carrinho."
                        : "Inicia o mês grátis 1x por conta para o item selecionado."
                    }
                  >
                    🎁 Usar mês grátis
                  </button>
                )}
                {!carrinhoTemCompraIndividual &&
                  !trialJaUsado &&
                  cart.length > 1 ? (
                  <p className="mt-2 text-xs text-amber-700">
                    Para usar o mês grátis, deixe apenas 1 item no carrinho.
                  </p>
                ) : null}
            </div>
          </div>
        )}
      </section>

      {(
        !carrinhoTemEvento ||
        cart.length === 1
      ) && (
        <section className="mb-6 p-4 border rounded-xl bg-white shadow-sm">
          <div className="flex items-center gap-2 mb-3">
            <Gift className="w-5 h-5" />

            <h2 className="font-semibold text-lg">
              Cupom
            </h2>
          </div>

          <p className="text-sm text-gray-600 mb-3">
            Cupons comuns seguem suas condições de uso.
            No dia do seu aniversário, utilize 20PARABENS
            para consultar seu desconto especial de 20%.
          </p>

          <div className="flex gap-2">
            <input
              value={cupomInput}
              onChange={(e) =>
                setCupomInput(
                  e.target.value
                )
              }
              placeholder="Digite seu cupom"
              className="flex-1 border rounded-md px-3 py-2"
            />

            <button
              onClick={previewCoupon}
              className="px-3 py-2 border rounded-md"
            >
              Validar
            </button>
          </div>

          {cupomPreview && (
            <div className="mt-2 text-sm">
              <div>
                Preço base:{" "}
                <b>
                  {brl(
                    cupomPreview.base
                  )}
                </b>
              </div>

              <div>
                Desconto:{" "}
                <b>
                  -{" "}
                  {brl(
                    cupomPreview.desconto
                  )}
                </b>
              </div>

              <div>
                Total:{" "}
                <b>
                  {brl(
                    cupomPreview.total
                  )}
                </b>
              </div>

              <div className="text-gray-600">
                Cupom "
                {cupomPreview.codigo}" (
                {cupomPreview.tipo})
              </div>
            </div>
          )}
        </section>
      )}

      {!openPagamentoModal && (
      <section className="mb-8 p-4 border rounded-xl bg-white shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <CreditCard className="w-5 h-5" />
          <h2 className="font-semibold text-lg">Pagamento</h2>
        </div>

        {(canceladaComAcessoMaisProxima || showCanceladoUI) && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            <div className="font-semibold">
              {canceladaComAcessoMaisProxima
                ? `Você cancelou sua assinatura. Ela permanece ativa até ${formatDateBR(canceladaComAcessoMaisProxima.renovaEm) ?? "breve"}.`
                : "Sua assinatura foi cancelada."}
            </div>
            <div className="mt-1">
              {canceladaComAcessoMaisProxima
                ? "Até essa data você continua com acesso. Depois disso, para voltar, escolha um plano e finalize um novo pagamento."
                : "Para voltar a ter acesso, escolha um plano e finalize o pagamento novamente."}
            </div>
          </div>
        )}
        {bloquearCheckoutEfetivo ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            <div className="font-semibold">Seu mês grátis está ativo ✅</div>
            <div className="mt-1">
              Faltam <b>{billingState?.diasRestantes}</b> dias para terminar.
              Quando faltar 7 dias, você poderá escolher a forma de pagamento.
            </div>
          </div>
        ) : (
          <>
            <div className="mb-2">
              <div className="font-semibold mb-2">Método de pagamento</div>
              <div className="flex flex-wrap gap-3">
                <label className={`px-3 py-2 border rounded-lg cursor-pointer flex items-center gap-2 ${method==="PIX"?"bg-green-50 border-green-300":""}`}>
                  <input type="radio" className="hidden" checked={method==="PIX"} onChange={() => setMethod("PIX")} />
                  <QrCode className="w-4 h-4" /> PIX
                </label>
                <label className={`px-3 py-2 border rounded-lg cursor-pointer flex items-center gap-2 ${method==="CREDITO"?"bg-green-50 border-green-300":""}`}>
                  <input type="radio" className="hidden" checked={method==="CREDITO"} onChange={() => setMethod("CREDITO")} />
                  <CreditCard className="w-4 h-4" /> Cartão de Crédito
                </label>
                <label className={`px-3 py-2 border rounded-lg cursor-pointer flex items-center gap-2 ${method==="DEBITO"?"bg-green-50 border-green-300":""}`}>
                  <input type="radio" className="hidden" checked={method==="DEBITO"} onChange={() => setMethod("DEBITO")} />
                  <CreditCard className="w-4 h-4" /> Cartão de Débito
                </label>
                <label className={`px-3 py-2 border rounded-lg cursor-pointer flex items-center gap-2 ${method==="BOLETO"?"bg-green-50 border-green-300":""}`}>
                  <input type="radio" className="hidden" checked={method==="BOLETO"} onChange={() => setMethod("BOLETO")} />
                  <Landmark className="w-4 h-4" /> Boleto
                </label>
              </div>
            </div>

            <div className="mt-4 p-4 rounded-lg border bg-transparent">
              {method === "PIX" && (
                <div>
                  <div className="font-semibold mb-2">Pagar com PIX</div>
                  {mostrarMsgTrial && (
                    <p className="text-xs text-emerald-700 mt-1">
                      Seu mês grátis está ativo. A cobrança só começa após o fim do trial.
                    </p>
                  )}

                  <p className="text-sm text-gray-700 mb-3">
                    Total: <b>{brl(totalComCupomLocal())}</b>. Clique em <b>Finalizar</b> para gerar o QR Code e o código “copia e cola”.
                  </p>

                  {pixQrUrl ? (
                    <div className="mb-3">
                      <img
                        src={pixQrUrl}
                        alt="QR Code PIX"
                        className="w-56 border rounded-lg"
                      />
                    </div>
                  ) : pixCopiaECola ? (
                    <div className="mb-3 rounded-lg border p-3 text-sm">
                      <p className="font-semibold text-green-700">
                        PIX recuperado com sucesso.
                      </p>

                      <p className="mt-1 text-gray-600">
                        O código copia e cola está disponível
                        abaixo para concluir o pagamento.
                      </p>
                    </div>
                  ) : null}

                  {pixCopiaECola && (
                    <div className="mb-2">
                      <div className="text-xs text-gray-600 mb-1">Copia e cola:</div>
                      <textarea className="w-full border rounded-lg p-2 text-xs" rows={3} readOnly value={pixCopiaECola} />
                      <div className="flex justify-end">
                        <button
                          className="mt-2 px-3 py-2 border rounded-lg"
                          onClick={async () => {
                            await navigator.clipboard.writeText(pixCopiaECola);
                            toast.success("Código PIX copiado!");
                          }}
                        >
                          Copiar
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="grid gap-2 sm:grid-cols-2 mt-3">
                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="Seu nome completo"
                      value={pagador.nome}
                      onChange={(e) => setPagador({ ...pagador, nome: e.target.value })}
                    />
                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="E-mail do titular"
                      value={pagador.email}
                      onChange={(e) =>
                        setPagador((p) => ({ ...p, email: sanitizeEmail(e.target.value) }))
                      }
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      pattern="^[A-Za-z][A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$"
                    />

                  </div>
                </div>
              )}

              {(
                method === "CREDITO" ||
                method === "DEBITO"
              ) && (
                <div>
                  <div className="font-semibold mb-2">
                    Pagar com{" "}
                    {method === "CREDITO"
                      ? "Cartão de Crédito"
                      : "Cartão de Débito"}
                  </div>

                  <p className="text-sm text-gray-700 mb-3">
                    Total:{" "}
                    <b>
                      {brl(
                        totalComCupomLocal()
                      )}
                    </b>
                  </p>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="Nome do titular"
                      value={pagador.nome}
                      onChange={(e) =>
                        setPagador((p) => ({
                          ...p,
                          nome:
                            onlyNameChars(
                              e.target.value
                            ),
                        }))
                      }
                      autoComplete="name"
                    />

                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="E-mail do titular"
                      value={pagador.email}
                      onChange={(e) =>
                        setPagador((p) => ({
                          ...p,
                          email:
                            sanitizeEmail(
                              e.target.value
                            ),
                        }))
                      }
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                    />
                  </div>

                  <div className="mt-3 rounded-lg border bg-gray-50 p-3 text-sm text-gray-600">
                    Os dados do cartão serão informados
                    com segurança no Mercado Pago após
                    continuar.
                  </div>
                </div>
              )}

              {method === "BOLETO" && (
                <div>
                  <div className="font-semibold mb-2">Pagar com Boleto</div>

                  <p className="text-sm text-gray-700 mb-3">
                    Total: <b>{brl(totalComCupomLocal())}</b>
                  </p>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="Seu nome completo"
                      value={pagador.nome}
                      onChange={(e) => setPagador({ ...pagador, nome: e.target.value })}
                    />
                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="E-mail do titular"
                      value={pagador.email}
                      onChange={(e) =>
                        setPagador((p) => ({ ...p, email: sanitizeEmail(e.target.value) }))
                      }
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      pattern="^[A-Za-z][A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$"
                    />

                    <input
                      className="border rounded-md px-3 py-2"
                      placeholder="CPF"
                      value={pagador.cpf || ""}
                      onChange={(e) => setPagador((p) => ({ ...p, cpf: sanitizeCpf(e.target.value) }))}
                      inputMode="numeric"
                      maxLength={11}
                    />
                  </div>

                  {boletoLinha && (
                    <div className="mt-3">
                      <div className="text-xs text-gray-600 mb-1">Linha digitável:</div>
                      <input className="w-full border rounded-lg p-2 text-sm" readOnly value={boletoLinha} />
                    </div>
                  )}
                  {boletoPdf && (
                    <div className="mt-2">
                      <a className="text-green-800 underline" href={boletoPdf} target="_blank" rel="noreferrer">
                        Abrir boleto (PDF)
                      </a>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t pt-3 mt-4">
              <div className="text-sm text-gray-600">
                Total: <b className="text-gray-900">{brl(totalComCupomLocal())}</b>
                {mostrarMsgTrial ? (
                  <span className="block text-xs text-emerald-700">
                    Trial ativo. Você só paga se escolher pagar agora.
                  </span>
                ) : null}
              </div>

              <button
                onClick={startCheckout}
                className="px-4 py-2 ml-2 rounded-lg bg-green-800 text-white disabled:opacity-60"
                disabled={!canFinalize}
                title={checkoutError ?? ""}
              >
                Finalizar pagamento
              </button>
                {checkoutError ? (
                  <div className="mt-2 ml-2 text-xs text-red-700">
                    {checkoutError}
                  </div>
                ) : null}
                {checkoutBloqueado && (
                  <div
                    role="alert"
                    className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
                  >
                    <strong>Pagamento aguardando verificação.</strong>

                    <p className="mt-1">
                      A cobrança pode ter sido criada. Não gere outro
                      pagamento antes da conciliação.
                    </p>

                    {checkoutInconclusivo && (
                      <p className="mt-2 break-all text-xs">
                        Identificação: {checkoutInconclusivo}
                      </p>
                    )}
                  </div>
                )}
            </div>
            <p className="mt-2 text-sm text-green-700 ">OBS: Depois que você apertar em finalizar pagamento ele irá verificar seus dados, caso não for PIX, e te enviará para a página do mercado pago, para o pagamento ser realmente efetuado, não se pode pular a próxima etapa se não, não irá ser realizado o pagamento.</p>
          </>
        )}
      </section>
      )}

      <section className="mb-8 p-4 border rounded-xl bg-white shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <BadgeCheck className="w-5 h-5" />
          <h2 className="font-semibold text-lg">Histórico</h2>
        </div>

        {pagamentos.length === 0 ? (
          <div className="text-gray-600">Você ainda não possui pagamentos.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-gray-500 border-b">
                  <th className="py-2">Data</th>
                  <th className="py-2">Plano</th>
                  <th className="py-2">Período</th>
                  <th className="py-2">Método</th>
                  <th className="py-2">Status</th>
                  <th className="py-2 text-right">Valor</th>
                </tr>
              </thead>
              <tbody>
                {pagamentos.map((pg) => (
                  <tr key={pg.id} className="border-b">
                    <td className="py-2">{new Date(pg.criadoEm).toLocaleString()}</td>
                    <td className="py-2">{pg.plano}</td>
                    <td className="py-2">{pg.periodicidade}</td>
                    <td className="py-2">{pg.metodo}</td>
                    <td className="py-2">
                      <span
                        className={
                          pg.status === "APROVADO"
                            ? "text-emerald-700"
                            : pg.status === "PENDENTE"
                            ? "text-amber-700"
                            : pg.status === "FALHOU"
                            ? "text-red-700"
                            : "text-gray-700"
                        }
                      >
                        {pg.status}
                      </span>
                      {cancelamentosInscricao
                        .filter(
                          cancelamento =>
                            cancelamento.pagamentoId === pg.id
                        )
                        .map(cancelamento => (
                          <div
                            key={cancelamento.id}
                            className={`mt-1 text-xs font-medium ${
                              cancelamento.status === "CONCLUIDO"
                                ? "text-emerald-700"
                                : cancelamento.status === "RECUSADO"
                                  ? "text-red-700"
                                  : "text-amber-700"
                            }`}
                          >
                            {pg.plano === "BUNDLE" && (
                              <div className="text-gray-500">
                                {cancelamento.plano}
                              </div>
                            )}

                            {
                              STATUS_CANCELAMENTO_INSCRICAO[
                                cancelamento.status
                              ]
                            }
                          </div>
                        ))}
                    </td>
                    <td className="py-2 text-right">{brl(pg.valor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <PagamentoModal
        open={openPagamentoModal}
        onClose={() => setOpenPagamentoModal(false)}
        method={method}
        setMethod={setMethod}
        pagador={pagador}
        setPagador={setPagador}
        total={totalComCupomLocal()}
        mostrarMsgTrial={mostrarMsgTrial}
        bloquearCheckoutPorTrial={bloquearCheckoutEfetivo}
        canFinalize={canFinalize}
        checkoutError={checkoutError}
        checkoutBloqueado={checkoutBloqueado}
        checkoutInconclusivo={checkoutInconclusivo}
        onFinalize={startCheckout}
        pixQrUrl={pixQrUrl}
        pixCopiaECola={pixCopiaECola}
        setPixCopiaECola={setPixCopiaECola}
        boletoLinha={boletoLinha}
        boletoPdf={boletoPdf}
        sanitizeEmail={sanitizeEmail}
        sanitizeCpf={sanitizeCpf}
        onlyNameChars={onlyNameChars}
        brl={brl}
      />
    </div>
  );
}