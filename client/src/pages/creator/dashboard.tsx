import {
  useContext,
  useEffect,
  useState,
  useRef,
} from "react";
import {
  UserContext,
} from "../../context/UserContext.js";
import {
  BadgeCheck,
  BookOpen,
  Coins,
  DollarSign,
  Eye,
  TrendingUp,
  Users,
} from "lucide-react";
import CreatorCard from "../../components/CreatorCard";

const API = import.meta.env.VITE_API_URL || "http://localhost:3001";

const token = () =>
  localStorage.getItem("token") ||
  sessionStorage.getItem("token") ||
  "";

const money = (value: number) =>
  value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

type DashboardData = {
  creator: any;
  resumo: {
    comissaoFootera: number;
    percentualCreator: number;
    receitaTotal: number;
    valorCreatorTotal: number;
    valorFooteraTotal: number;
    receitaMes: number;
    valorCreatorMes: number;
    valorFooteraMes: number;
    totalVendas: number;
    totalVendasMes: number;
    totalConteudos: number;
    totalAlunos: number;
  };
  conteudos: any[];
  vendas: any[];
};

export default function CreatorDashboard() {
  const userContext =
    useContext(UserContext);

  if (!userContext) {
    throw new Error(
      "CreatorDashboard deve estar dentro de UserProvider."
    );
  }

  const {
    activeContext,
    activeTipoUsuario,
    contextsLoading,
  } = userContext;

  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [erroDashboard, setErroDashboard] =
    useState<string | null>(null);
  const [ativandoCreator, setAtivandoCreator] =
    useState(false);

  const [erroAtivacao, setErroAtivacao] =
    useState<string | null>(null);
  const requisicaoAtual = useRef(0);

  const creatorPessoalAtivo =
    activeContext?.kind === "PERSONAL" &&
    String(
      activeContext.role ??
        activeTipoUsuario ??
        ""
    ).toLowerCase() === "creator";

  const creatorInstitucionalAtivo =
    activeContext?.kind === "ORGANIZATION" &&
    Boolean(activeContext.organizationId) &&
    ["PROPRIETARIO", "ADMINISTRADOR"].includes(
      String(
        activeContext.organizationRole ?? ""
      ).toUpperCase()
    );

  const creatorAtivo =
    creatorPessoalAtivo || creatorInstitucionalAtivo;

  const podeAtivarCreatorInstitucional =
    activeContext?.kind === "ORGANIZATION" &&
    Boolean(activeContext.organizationId) &&
    String(
      activeContext.organizationRole ?? ""
    ).toUpperCase() === "PROPRIETARIO";

  const ativarCreatorDaOrganizacao = async () => {
    if (
      !podeAtivarCreatorInstitucional ||
      !activeContext?.organizationId ||
      ativandoCreator
    ) {
      return;
    }

    const organizacaoId =
      activeContext.organizationId;

    try {
      setAtivandoCreator(true);
      setErroAtivacao(null);

      const resposta = await fetch(
        `${API}/api/creator/organization/${encodeURIComponent(
          organizacaoId
        )}/ativar`,
        {
          method: "POST",

          headers: {
            Authorization: `Bearer ${token()}`,
            "Content-Type": "application/json",
          },
        }
      );

      const resultado = await resposta
        .json()
        .catch(() => ({}));

      if (!resposta.ok) {
        throw new Error(
          resultado.message ||
            "Não foi possível ativar o Creator da organização."
        );
      }

      window.location.reload();

    } catch (error) {
      setErroAtivacao(
        error instanceof Error
          ? error.message
          : "Erro ao ativar Creator."
      );

    } finally {
      setAtivandoCreator(false);
    }
  };

  const carregar = async () => {
    const numeroRequisicao = ++requisicaoAtual.current;
    setLoading(true);
    setErroDashboard(null);

    try {
      const res = await fetch(`${API}/api/creator/dashboard`, {
        headers: { Authorization: `Bearer ${token()}` },
      });

      if (numeroRequisicao !== requisicaoAtual.current) {
        return;
      }

      if (res.status === 404) {
        setData(null);
        return;
      }

      if (res.status === 401) {
        localStorage.clear();
        sessionStorage.clear();
        window.location.href = "/login";
        return;
      }

      if (res.status === 403) {
        const respostaErro = await res.json().catch(() => ({}));

        console.error(
          "[CreatorDashboard] Acesso negado:",
          respostaErro
        );

        throw new Error(
          respostaErro.message ||
          "Você não possui permissão para acessar este Creator."
        );
      }

      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(txt || `Erro ao carregar dashboard. HTTP ${res.status}`);
      }
      const json = await res.json();

      if (numeroRequisicao !== requisicaoAtual.current) {
        return;
      }

      setData(json);
    } catch (err) {
      if (numeroRequisicao !== requisicaoAtual.current) {
        return;
      }

      console.error(err);

      setErroDashboard(
        err instanceof Error
          ? err.message
          : "Não foi possível carregar o Creator."
      );

      setData(null);
    }
     finally {
      if (numeroRequisicao === requisicaoAtual.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (contextsLoading) return;

    ++requisicaoAtual.current;

    if (!creatorAtivo) {
      setData(null);
      setErroDashboard(null);
      setLoading(false);
      return;
    }

    setData(null);
    void carregar();

    return () => {
      ++requisicaoAtual.current;
    };
  }, [
    contextsLoading,
    creatorAtivo,
    activeContext?.kind,
    activeContext?.organizationId,
    activeContext?.role,
    activeContext?.organizationRole,
  ]);

  if (
    !contextsLoading &&
    !creatorAtivo
  ) {
    return (
        <div className="min-h-screen bg-[#f5f7f3] flex items-center justify-center p-6">
        <div className="max-w-lg bg-white rounded-2xl border shadow-sm p-6 text-center">
            <h1 className="font-extrabold text-2xl text-emerald-950">
            Creator indisponível
            </h1>
            <p className="text-slate-500 mt-2">
              Selecione seu perfil Creator para acessar este painel.
            </p>
            <button
            type="button"
            onClick={() => (window.location.href = "/perfil")}
            className="mt-5 bg-emerald-600 text-white font-bold rounded-xl px-5 py-3"
            >
            Voltar ao perfil
            </button>
        </div>
        </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f5f7f3] flex items-center justify-center">
        <div className="font-semibold text-emerald-900">Carregando dashboard Creator...</div>
      </div>
    );
  }

  if (erroDashboard) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-lg rounded-2xl border bg-white p-6">
          <h2 className="text-xl font-bold text-red-800">
            Não foi possível acessar o Creator
          </h2>

          <p className="mt-3 text-sm text-gray-700">
            {erroDashboard}
          </p>

          <button
            type="button"
            onClick={() => window.location.assign("/perfil")}
            className="mt-5 rounded-lg bg-green-800 px-4 py-3 text-white"
          >
            Voltar ao perfil
          </button>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-[#f5f7f3] flex items-center justify-center p-6">
        <div className="max-w-lg bg-white rounded-2xl border shadow-sm p-6 text-center">
          <BadgeCheck className="mx-auto text-emerald-700" />

          <h1 className="font-extrabold text-2xl text-emerald-950 mt-4">
            Perfil Creator indisponível
          </h1>

          <p className="text-slate-500 mt-2">
            Não foi possível localizar os dados do seu perfil Creator.
          </p>

          {podeAtivarCreatorInstitucional && (
            <div className="mt-5">

              <p className="text-sm text-slate-600">
                Ative o Creator da organização para criar
                e comercializar eventos e lives pagos.
                Conteúdos gratuitos continuam disponíveis.
              </p>

              <button
                type="button"
                disabled={ativandoCreator}
                onClick={() => void ativarCreatorDaOrganizacao()}
                className="mt-4 w-full rounded-xl bg-emerald-700 px-5 py-3 font-bold text-white disabled:opacity-50"
              >
                {ativandoCreator
                  ? "Ativando Creator..."
                  : "Ativar Creator da organização"}
              </button>

              {erroAtivacao && (
                <p className="mt-3 text-sm text-red-600">
                  {erroAtivacao}
                </p>
              )}

            </div>
          )}

          <button
            type="button"
            onClick={() => {
              window.location.href =
                "/perfil/editar";
            }}
            className="mt-5 bg-emerald-600 text-white font-bold rounded-xl px-5 py-3"
          >
            Gerenciar meus perfis
          </button>
        </div>
      </div>
    );
  }

  const { resumo, conteudos, vendas, creator } = data;

  return (
    <div className="min-h-screen bg-[#f5f7f3]">
      <header className="bg-[#163d29] text-white">
        <div className="max-w-6xl mx-auto px-4 py-8">
          <p className="text-emerald-200 text-xs uppercase tracking-widest font-bold">
            Painel Creator
          </p>

          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mt-2">
            <div>
              <h1 className="text-3xl font-extrabold">
                {creator.nomePublico || creator.usuario?.nome || "Creator"}
              </h1>
              <p className="text-white/60 mt-1">
                Acompanhe vendas, receitas e desempenho dos conteúdos.
              </p>
            </div>

            <div className="flex flex-col gap-3 w-full md:w-auto md:min-w-[320px]">
              <a
                href={
                  creator.organizacaoId
                    ? `/creator/profile?organizacaoId=${encodeURIComponent(
                        creator.organizacaoId
                      )}`
                    : `/creator/profile?id=${encodeURIComponent(
                        creator.usuarioId
                      )}`
                }
                className="w-full bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-sm font-bold hover:bg-white/15 text-left flex items-center justify-start"
              >
                Ver perfil público
              </a>

              <button
                type="button"
                onClick={() => {
                  window.location.href = "/creator/eventos";
                }}
                className="w-full bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-sm font-bold hover:bg-white/15 text-left flex items-center justify-start"
              >
                Gerenciar eventos, lives e webinars
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 space-y-6">
        <section className="grid md:grid-cols-4 gap-4">
          <Stat icon={<DollarSign />} title="Receita do mês" value={money(resumo.receitaMes)} />
          <Stat icon={<Coins />} title="Sua receita no mês" value={money(resumo.valorCreatorMes)} />
          <Stat icon={<TrendingUp />} title="Vendas mês" value={String(resumo.totalVendasMes)} />
          <Stat icon={<Users />} title="Usuários assinantes" value={String(resumo.totalAlunos)} />
        </section>

        <section className="grid lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 bg-white rounded-2xl border shadow-sm p-5">
            <h2 className="font-bold text-emerald-950 mb-4">Resumo financeiro</h2>

            <div className="space-y-3">
              <Line label="Receita bruta total" value={money(resumo.receitaTotal)} />
              <Line label="Repasse total Creator" value={money(resumo.valorCreatorTotal)} />
              <Line label="Comissão total FootEra" value={money(resumo.valorFooteraTotal)} />
              <Line label="Comissão FootEra" value={`${Math.round(resumo.comissaoFootera * 100)}%`} />
              <Line label="Percentual Creator" value={`${Math.round(resumo.percentualCreator * 100)}%`} />
            </div>
          </div>

          <p className="text-xs text-slate-500">
            Os valores apresentados correspondem às receitas
            das vendas confirmadas, descontadas as comissões
            da FootEra. Este painel não realiza transferências
            automáticas de dinheiro.
          </p>

          <div className="bg-white rounded-2xl border shadow-sm p-5">
            <h2 className="font-bold text-emerald-950 mb-4">Impacto</h2>

            <div className="grid grid-cols-2 gap-3">
              <Mini icon={<BookOpen />} label="Conteúdos" value={resumo.totalConteudos} />
              <Mini icon={<TrendingUp />} label="Vendas" value={resumo.totalVendas} />
              <Mini icon={<Users />} label="Alunos" value={resumo.totalAlunos} />
              <Mini icon={<Eye />} label="Views estimadas" value={resumo.totalVendas * 120} />
            </div>
          </div>
        </section>

        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-bold text-emerald-950 text-xl">Seus conteúdos</h2>
            <a href="/learning/create" className="text-sm font-bold text-emerald-700">
              Criar conteúdo
            </a>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {conteudos.map((item) => (
                <CreatorCard
                    key={`${item.origem}-${item.id}`}
                    {...item}
                    onClick={() => {
                    const origem = item.origem === "PREMIUM" ? "avulsa" : "learning";
                    window.location.href = `/learning/${item.id}?origem=${origem}`;
                    }}
                />
            ))}
          </div>
        </section>

        <section className="bg-white rounded-2xl border shadow-sm overflow-hidden">
          <div className="p-5 border-b">
            <h2 className="font-bold text-emerald-950">Últimas vendas</h2>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left p-3">Conteúdo</th>
                  <th className="text-left p-3">Comprador</th>
                  <th className="text-left p-3">Valor</th>
                  <th className="text-left p-3">Creator</th>
                  <th className="text-left p-3">FootEra</th>
                  <th className="text-left p-3">Status</th>
                </tr>
              </thead>

              <tbody>
                {vendas.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-5 text-center text-slate-500">
                      Nenhuma venda registrada ainda.
                    </td>
                  </tr>
                ) : (
                  vendas.map((venda) => {
                    const conteudo =
                      venda.tituloRecurso ||
                      venda.evento?.titulo ||
                      venda.aulaAoVivo?.titulo ||
                      venda.metodologia?.titulo ||
                      venda.metodologiaAvulsa?.titulo ||
                      "Conteúdo Creator";

                    const tipoConteudo =
                      venda.eventoId || venda.evento
                        ? "Evento"
                        : venda.aulaAoVivoId || venda.aulaAoVivo
                          ? "Live avulsa"
                          : venda.metodologiaAvulsaId
                            ? "Metodologia avulsa"
                            : venda.metodologiaId
                              ? "Metodologia"
                              : "Conteúdo Creator";

                    const statusVenda =
                      String(venda.status || "").toUpperCase();

                    const statusLabel =
                      statusVenda === "CONFIRMADA"
                        ? "Confirmada"
                        : statusVenda === "REEMBOLSADA"
                          ? "Reembolsada"
                          : statusVenda === "CANCELADA"
                            ? "Cancelada"
                            : statusVenda === "PENDENTE"
                              ? "Pendente"
                              : statusVenda;

                    const statusClass =
                      statusVenda === "CONFIRMADA"
                        ? "bg-emerald-50 text-emerald-700"
                        : statusVenda === "REEMBOLSADA"
                          ? "bg-blue-50 text-blue-700"
                          : statusVenda === "CANCELADA"
                            ? "bg-red-50 text-red-700"
                            : "bg-amber-50 text-amber-700";

                    return (
                      <tr key={venda.id} className="border-t">
                        <td className="p-3">
                          <div className="font-semibold text-slate-800">
                            {conteudo}
                          </div>

                          <div className="mt-1 text-xs text-slate-500">
                            {tipoConteudo}
                          </div>
                        </td>
                        <td className="p-3 text-slate-500">
                          {venda.comprador?.nome || "Comprador"}
                        </td>
                        <td className="p-3">{money(Number(venda.valorBruto))}</td>
                        <td className="p-3 text-emerald-700 font-bold">
                          {money(Number(venda.valorCreator))}
                        </td>
                        <td className="p-3 text-slate-500">
                          {money(Number(venda.valorFootera))}
                        </td>
                        <td className="p-3">
                          <span
                            className={`px-2 py-1 rounded-full text-xs font-bold ${statusClass}`}
                          >
                            {statusLabel}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}

function Stat({ icon, title, value }: { icon: any; title: string; value: string }) {
  return (
    <div className="bg-white rounded-2xl border shadow-sm p-5">
      <div className="text-emerald-600 mb-3 [&_svg]:w-5 [&_svg]:h-5">{icon}</div>
      <div className="text-2xl font-extrabold text-emerald-950">{value}</div>
      <div className="text-sm text-slate-500">{title}</div>
    </div>
  );
}

function Mini({ icon, label, value }: { icon: any; label: string; value: number }) {
  return (
    <div className="bg-[#f5f7f3] rounded-xl p-4">
      <div className="text-emerald-600 [&_svg]:w-4 [&_svg]:h-4">{icon}</div>
      <div className="font-extrabold text-emerald-950 mt-1">{value}</div>
      <div className="text-xs text-slate-500">{label}</div>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between border-b pb-3">
      <span className="text-slate-500">{label}</span>
      <strong className="text-emerald-900">{value}</strong>
    </div>
  );
}