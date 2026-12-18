import {
  useEffect,
  useRef,
  useState,
} from "react";
import Hls from "hls.js";
import { API } from "@/config.js";

type ParteReplay = {
  id: string;
  ordem: number;
  inicioSegundos: number;
  duracaoSegundos: number;
  url: string;
};

type Props = {
  aulaId: string;
  token: string;
  poster?: string;

  acessoValido: () => boolean;

  onConcluido: () => Promise<boolean>;

  onAcessoPerdido: () => void;
};

function formatarTempo(
  valor: number,
) {
  const segundos = Math.max(
    0,
    Math.floor(valor || 0),
  );

  return [
    Math.floor(segundos / 60),
    segundos % 60,
  ]
    .map(item =>
      String(item).padStart(2, "0")
    )
    .join(":");
}

export default function ReplayPrivadoPlayer(
  props: Props,
) {
  const videoRef =
    useRef<HTMLVideoElement>(null);

  const hlsRef =
    useRef<Hls | null>(null);

  const propsRef =
    useRef(props);

  propsRef.current = props;

  const posicaoInicialRef =
    useRef(0);

  const sessaoIdRef =
    useRef("");

  const amostraPendenteRef =
     useRef<Promise<void> | null>(null);

  const finalizandoRef =
    useRef(false);

  const parteProntaRef =
    useRef(false);

  const [partePronta, setPartePronta] =
    useState(false);

  function atualizarPartePronta(
    valor: boolean,
  ) {
    parteProntaRef.current = valor;
    setPartePronta(valor);
  }

  const finalizadoRef =
    useRef(false);

  const montadoRef =
    useRef(false);

  const geracaoReplayRef =
    useRef(0);

  const reproduzirAutomaticamenteRef =
    useRef(false);

  const [partes, setPartes] =
    useState<ParteReplay[]>([]);

  const [indice, setIndice] =
    useState(0);

  const [duracao, setDuracao] =
    useState(0);

  const [posicao, setPosicao] =
    useState(0);

  const [percentual, setPercentual] =
    useState(0);

  const [erro, setErro] =
    useState<string | null>(null);

  const [carregando, setCarregando] =
    useState(true);

  const [terminou, setTerminou] =
    useState(false);

  const [concluido, setConcluido] =
    useState(false);

  const [playerKey, setPlayerKey] =
    useState(0);

  const parteAtual =
    partes[indice];

  function autorizado() {
    return (
      montadoRef.current &&
      propsRef.current.acessoValido()
    );
  }

  function pararPlayer() {
    atualizarPartePronta(false);
    const hls = hlsRef.current;
    hlsRef.current = null;
    hls?.destroy();
    const video = videoRef.current;

    if (video) {
      video.pause();
      video.removeAttribute("src");
      video.load();
    }
  }

  function perderAcesso() {
    if (!montadoRef.current) {
        return;
    }

    montadoRef.current = false;
    geracaoReplayRef.current++;
    pararPlayer();

    setErro(
        "Sua autorização para assistir ao replay terminou."
    );

    propsRef.current.onAcessoPerdido();
    }

  function endpoint(
    sufixo: string,
  ) {
    return (
      `${API.BASE_URL}/api/learning/eventos/aulas/` +
      `${encodeURIComponent(props.aulaId)}/${sufixo}`
    );
  }

  async function requisicao(
    sufixo: string,
    init: RequestInit = {},
  ) {
    if (!autorizado()) {
      throw new Error(
        "REPLAY_ACESSO_INVALIDO"
      );
    }

    const geracaoConsulta =
    geracaoReplayRef.current;

    const aulaConsulta =
    props.aulaId;

    const tokenConsulta =
    props.token;

    function consultaContinuaValida() {
    return (
        autorizado() &&

        geracaoConsulta ===
        geracaoReplayRef.current &&

        aulaConsulta ===
        propsRef.current.aulaId &&

        tokenConsulta ===
        propsRef.current.token
    );
    }

    const controlador =
      new AbortController();

    const timer =
      window.setTimeout(
        () => controlador.abort(),
        8000,
      );

    try {
      const resposta =
        await fetch(
          endpoint(sufixo),
          {
            ...init,

            cache: "no-store",

            signal:
              controlador.signal,

            headers: {
              "Content-Type":
                "application/json",

              Authorization:
                `Bearer ${props.token}`,
            },
          },
        );

      if (!consultaContinuaValida()) {
        throw new Error(
            "REPLAY_ACESSO_ALTERADO"
        );
      }

      if (
        [401, 403, 404, 410]
          .includes(resposta.status)
      ) {
        perderAcesso();

        throw new Error(
          "REPLAY_ACESSO_NEGADO"
        );
      }

      const json =
        await resposta.json();

      if (!consultaContinuaValida()) {
        throw new Error(
            "REPLAY_ACESSO_ALTERADO"
        );
      }

      if (!resposta.ok) {
        throw new Error(
          json?.message ||
          "Não foi possível carregar o replay."
        );
      }

      return json;

    } finally {
      window.clearTimeout(timer);
    }
  }

  function obterPosicaoGlobal() {
    const video = videoRef.current;

    if (!video || !parteAtual) {
      return 0;
    }

    return Math.min(
      duracao,

      parteAtual.inicioSegundos +

      Math.min(
        parteAtual.duracaoSegundos,

        Math.max(
          0,
          video.currentTime || 0,
        )
      )
    );
  }

  async function enviarAmostra(
    reproduzindo: boolean,
    aguardarPendente = false,
    ) {
    const geracao =
        geracaoReplayRef.current;

    const sessao =
        sessaoIdRef.current;

    const posicaoAmostra =
        obterPosicaoGlobal();

    if (
        !parteProntaRef.current ||
        !autorizado() ||
        !parteAtual ||
        !sessao ||
        finalizadoRef.current
    ) {
        return;
    }

    while (amostraPendenteRef.current) {
        if (!aguardarPendente) {
        return;
        }

        await amostraPendenteRef.current;

        if (
        !autorizado() ||
        !parteProntaRef.current ||
        geracao !== geracaoReplayRef.current ||
        sessao !== sessaoIdRef.current ||
        finalizadoRef.current
        ) {
        return;
        }
    }

    const operacao = (async () => {
        try {
        const json =
            await requisicao(
            "reproducao",
            {
                method: "POST",

                body: JSON.stringify({
                sessaoId: sessao,

                posicaoSegundos:
                    posicaoAmostra,

                duracaoSegundos:
                    duracao,

                reproduzindo,
                }),
            }
            );

        if (
            autorizado() &&
            geracao === geracaoReplayRef.current
        ) {
            const valor =
            Number(
                json.percentualAssistido
            );

            if (Number.isFinite(valor)) {
            setPercentual(
                Math.min(
                100,
                Math.max(0, valor),
                )
            );
            }
        }

        } catch {
        // Falhas de rede não devem
        // fabricar cobertura assistida.
        }
    })();

    amostraPendenteRef.current =
        operacao;

    try {
        await operacao;

    } finally {
        if (
        amostraPendenteRef.current ===
            operacao
        ) {
        amostraPendenteRef.current =
            null;
        }
    }
    }

  async function salvarPosicao(
    posicaoGlobal: number,
    solicitarConclusao = false,
    reiniciar = false,
  ) {
    return requisicao(
      "progresso-video",
      {
        method: "PATCH",

        body: JSON.stringify({
          posicaoSegundos:
            posicaoGlobal,

          duracaoSegundos:
            duracao,

          capturadoEm:
            new Date().toISOString(),

          concluido:
            solicitarConclusao,

          reiniciar,
        }),
      }
    );
  }

  useEffect(() => {
    montadoRef.current = true;
    geracaoReplayRef.current++;

    let cancelado = false;

    async function carregar() {
      try {
        if (!Hls.isSupported()) {
          throw new Error(
            "Este dispositivo ainda não suporta o replay protegido."
          );
        }

        const [dados, progresso] =
          await Promise.all([
            requisicao("replay/partes"),

            requisicao("progresso-video"),
          ]);

        if (
          cancelado ||
          !autorizado()
        ) {
          return;
        }

        if (
          dados?.aulaId !== props.aulaId ||

          !Array.isArray(dados.partes) ||

          dados.partes.length === 0
        ) {
          throw new Error(
            "As partes do replay não estão disponíveis."
          );
        }

        const lista =
          dados.partes as ParteReplay[];

        let total = 0;

        for (
          let i = 0;
          i < lista.length;
          i++
        ) {
          const parte = lista[i];

          const rotaEsperada =
            `/api/learning/eventos/aulas/${encodeURIComponent(
              props.aulaId
            )}/replay/partes/${encodeURIComponent(
              parte.id
            )}/arquivo?arquivo=master.m3u8`;

          if (
            typeof parte.id !== "string" ||

            parte.ordem !== i + 1 ||

            !Number.isFinite(
              parte.duracaoSegundos
            ) ||

            parte.duracaoSegundos <= 0 ||

            !Number.isFinite(
            parte.inicioSegundos
            ) ||

            Math.abs(
            parte.inicioSegundos - total
            ) > 0.01 ||

            parte.url !== rotaEsperada
          ) {
            throw new Error(
              "Partes do replay inconsistentes."
            );
          }

          total +=
            parte.duracaoSegundos;
        }

        if (
        !Number.isFinite(total) ||

        total <= 0 ||

        total > 86400 ||

        typeof dados.duracaoTotalSegundos !== "number" ||

        !Number.isFinite(
            dados.duracaoTotalSegundos
        ) ||

        Math.abs(
            total -
            dados.duracaoTotalSegundos
        ) > 0.01
        ) {
          throw new Error(
            "Duração do replay inválida."
          );
        }

        const posicaoSalva =
            Math.max(
                0,
                Number(
                progresso.posicaoSegundos
                ) || 0,
            );

            const replayChegouAoFim =
            posicaoSalva >= total - 0.1;

            const salva =
            replayChegouAoFim
                ? 0
                : Math.min(
                    posicaoSalva,
                    Math.max(
                    0,
                    total - 0.1,
                    ),
                );

        const parteInicial =
          lista.findIndex(
            parte =>
              salva <
              parte.inicioSegundos +
              parte.duracaoSegundos
          );

        const indiceInicial =
          Math.max(
            0,
            parteInicial,
          );

        posicaoInicialRef.current =
          Math.max(
            0,

            salva -
            lista[indiceInicial]
              .inicioSegundos,
          );

        sessaoIdRef.current =
          crypto.randomUUID();

        setPartes(lista);

        setDuracao(total);

        setIndice(indiceInicial);

        setPosicao(salva);

        setPercentual(
          Number(
            progresso.percentualAssistido
          ) || 0
        );

        setConcluido(
        progresso.concluido === true
        );

        setCarregando(false);

      } catch (e) {
        if (!cancelado) {
          setErro(
            e instanceof Error
              ? e.message
              : "Não foi possível carregar o replay."
          );

          setCarregando(false);
        }
      }
    }

    void carregar();

    return () => {
      cancelado = true;
      montadoRef.current = false;
      geracaoReplayRef.current++;
      pararPlayer();
    };

  }, [props.aulaId, props.token]);

  useEffect(() => {
    const video =
      videoRef.current;

    if (
      !video ||
      !parteAtual ||
      !autorizado()
    ) {
      return;
    }

    let cancelado = false;

    const url =
      new URL(
        `${API.BASE_URL}${parteAtual.url}`,
        window.location.origin,
      );

    const apiOrigin =
      new URL(
        API.BASE_URL ||
          window.location.origin,

        window.location.origin,
      ).origin;

    const rotaAutorizada =
      `/api/learning/eventos/aulas/${encodeURIComponent(
        props.aulaId
      )}/replay/partes/${encodeURIComponent(
        parteAtual.id
      )}/arquivo`;

    atualizarPartePronta(false);

    const hls = new Hls({
      maxBufferLength: 20,
      maxMaxBufferLength: 40,
      backBufferLength: 30,

      xhrSetup(xhr, endereco) {
        const destino =
          new URL(
            endereco,
            window.location.origin,
          );

        if (
          !autorizado() ||

          destino.origin !==
            apiOrigin ||

          destino.pathname !==
            rotaAutorizada
        ) {
          xhr.abort();

          throw new Error(
            "REPLAY_DESTINO_NAO_AUTORIZADO"
          );
        }

        xhr.setRequestHeader(
          "Authorization",
          `Bearer ${props.token}`,
        );
      },
    });

    hlsRef.current = hls;

    setErro(null);

    hls.on(
      Hls.Events.MEDIA_ATTACHED,
      () => {
        if (
          !cancelado &&
          autorizado()
        ) {
          hls.loadSource(
            url.toString()
          );
        }
      }
    );

    hls.on(
      Hls.Events.ERROR,
      (_evento, dados) => {
        if (cancelado) return;

        const status =
          dados.response?.code;

        if (
          status != null &&
          [401, 403, 404, 410]
            .includes(status)
        ) {
          perderAcesso();
          return;
        }

        if (dados.fatal) {
          pararPlayer();

          setErro(
            "Não foi possível reproduzir esta parte da gravação."
          );
        }
      }
    );

    function metadata() {
    const elementoVideo = videoRef.current;

    if (
        cancelado ||
        !autorizado() ||
        !elementoVideo ||
        elementoVideo !== video
    ) {
        return;
    }

    const posicao =
        posicaoInicialRef.current;

    posicaoInicialRef.current = 0;

    if (
        posicao > 0 &&
        Number.isFinite(elementoVideo.duration)
    ) {
        elementoVideo.currentTime =
        Math.min(
            posicao,
            Math.max(
            0,
            elementoVideo.duration - 0.1,
            ),
        );
    }

    // A gravação está carregada.
    // Liberar os controles e o progresso.
    atualizarPartePronta(true);

    if (
        reproduzirAutomaticamenteRef.current
    ) {
        reproduzirAutomaticamenteRef.current =
        false;

        void elementoVideo.play().catch(() => {
        if (
            !cancelado &&
            autorizado()
        ) {
            setErro(
            "Pressione reproduzir para continuar assistindo."
            );
        }
        });
    }
    }

    video.addEventListener(
      "loadedmetadata",
      metadata,
    );

    hls.attachMedia(video);

    return () => {
      cancelado = true;

      video.removeEventListener(
        "loadedmetadata",
        metadata,
      );

      if (hlsRef.current === hls) {
        hlsRef.current = null;
        hls.destroy();
      }
    };

  }, [
    parteAtual?.id,
    props.aulaId,
    props.token,
    playerKey,
  ]);

  useEffect(() => {
    if (!parteAtual) return;

    const verificar =
      window.setInterval(() => {
        if (!autorizado()) {
          perderAcesso();
        }
      }, 1000);

    const amostra =
      window.setInterval(() => {
        const video =
          videoRef.current;

        if (
        video &&
        autorizado() &&
        parteProntaRef.current &&
        video.readyState >= 3 &&
        !video.paused &&
        !video.seeking &&
        !video.ended &&
        !finalizandoRef.current &&
        !finalizadoRef.current
        ) {
          void enviarAmostra(
            true
          );
        }
      }, 1000);

    const progresso =
      window.setInterval(() => {
        const video =
          videoRef.current;

        if (
          video &&
          autorizado() &&
          parteProntaRef.current &&
          !video.seeking &&
          !finalizadoRef.current &&
          !finalizandoRef.current
        ) {
          void salvarPosicao(
            obterPosicaoGlobal()
          ).catch(() => {});
        }
      }, 5000);

    return () => {
      window.clearInterval(
        verificar
      );
      window.clearInterval(
        amostra
      );
      window.clearInterval(
        progresso
      );
    };

  }, [
    parteAtual?.id,
    duracao,
    props.token,
    playerKey,
  ]);

  useEffect(() => {
    if (!parteAtual) {
        return;
    }

    function salvarAoSair() {
        if (
        !autorizado() ||
        !parteProntaRef.current ||
        finalizadoRef.current ||
        finalizandoRef.current
        ) {
        return;
        }

        const posicaoAtual =
        obterPosicaoGlobal();

        const corpo = JSON.stringify({
        posicaoSegundos:
            posicaoAtual,

        duracaoSegundos:
            duracao,

        capturadoEm:
            new Date().toISOString(),

        concluido: false,
        reiniciar: false,
        });

        void fetch(
        endpoint("progresso-video"),
        {
            method: "PATCH",

            cache: "no-store",

            keepalive: true,

            headers: {
            "Content-Type":
                "application/json",

            Authorization:
                `Bearer ${props.token}`,
            },

            body: corpo,
        }
        ).catch(() => {});
    }

    function aoAlterarVisibilidade() {
        if (
        document.visibilityState ===
            "hidden"
        ) {
        salvarAoSair();
        }
    }

    window.addEventListener(
        "pagehide",
        salvarAoSair,
    );

    document.addEventListener(
        "visibilitychange",
        aoAlterarVisibilidade,
    );

    return () => {
        window.removeEventListener(
        "pagehide",
        salvarAoSair,
        );

        document.removeEventListener(
        "visibilitychange",
        aoAlterarVisibilidade,
        );
    };

    }, [
    parteAtual?.id,
    duracao,
    props.aulaId,
    props.token,
    playerKey,
    ]);

  async function terminarParte() {
    if (
      !autorizado() ||
      !parteAtual ||
      finalizandoRef.current ||
      finalizadoRef.current
    ) {
      return;
    }

    finalizandoRef.current = true;

    try {
      // O evento ended ocorreu após a reprodução
    // alcançar o final desta parte.
      await enviarAmostra(true, true);
      await enviarAmostra(false, true);

      const proximoIndice =
        indice + 1;

      const posicaoFinalParte =
        parteAtual.inicioSegundos +
        parteAtual.duracaoSegundos;

      if (
        proximoIndice <
          partes.length
      ) {
        await salvarPosicao(
        posicaoFinalParte
        ).catch(() => {});

        if (!autorizado()) return;

        // Não contabilizar como reprodução
        // contínua a troca de arquivo.
        sessaoIdRef.current =
          crypto.randomUUID();
        posicaoInicialRef.current =
          0;
        reproduzirAutomaticamenteRef.current =
          true;

        atualizarPartePronta(false);

        setIndice(
          proximoIndice
        );

        setPosicao(
          posicaoFinalParte
        );

        setPlayerKey(
        valor => valor + 1
        );

        return;
      }

      try {
        const resultado =
          await salvarPosicao(
            duracao,
            true,
          );

        const progressoFinal =
        await requisicao(
            "progresso-video"
        );

        if (
        autorizado() &&
        Number.isFinite(
            Number(
            progressoFinal.percentualAssistido
            )
        )
        ) {
        setPercentual(
            Math.min(
            100,
            Math.max(
                0,
                Number(
                progressoFinal.percentualAssistido
                ),
            ),
            )
        );
        }

        const confirmado =
          resultado.progresso
            ?.concluido === true;

        let conclusaoConfirmada = confirmado;

        if (
        confirmado &&
        autorizado()
        ) {
        conclusaoConfirmada =
            await propsRef.current
            .onConcluido();

        if (
            !conclusaoConfirmada &&
            autorizado()
        ) {
            setErro(
            "O progresso do replay foi salvo, mas não foi possível confirmar a conclusão da aula."
            );
        }
        }

        if (autorizado()) {
        setConcluido(
            conclusaoConfirmada
        );
        }

      } catch {
        if (autorizado()) {
            setConcluido(false);

            setErro(
            "Não foi possível confirmar a conclusão do replay."
            );
        }
        }

      if (autorizado()) {
        finalizadoRef.current = true;

        setTerminou(true);
      }

    } catch {
      if (autorizado()) {
        setErro(
          "Não foi possível avançar para a próxima gravação."
        );
      }

    } finally {
      finalizandoRef.current =
        false;
    }
  }

  function navegarParaPosicaoGlobal(
    destino: number,
    ) {
    if (
        !autorizado() ||
        !parteProntaRef.current ||
        finalizandoRef.current ||
        !partes.length ||
        !Number.isFinite(destino) ||
        duracao <= 0
    ) {
        return;
    }

    const posicaoDestino =
        Math.min(
        Math.max(0, destino),
        Math.max(0, duracao - 0.1),
        );

    const novoIndice =
        partes.findIndex(
        parte =>
            posicaoDestino >=
            parte.inicioSegundos &&

            posicaoDestino <
            parte.inicioSegundos +
            parte.duracaoSegundos
        );

    if (novoIndice < 0) {
        return;
    }

    const novaParte =
        partes[novoIndice];

    const posicaoLocal =
        posicaoDestino -
        novaParte.inicioSegundos;

    const video =
        videoRef.current;

    const estavaReproduzindo =
        Boolean(
        video &&
        !video.paused &&
        !video.ended
        );

    sessaoIdRef.current =
        crypto.randomUUID();

    finalizadoRef.current = false;

    setTerminou(false);

    setPosicao(posicaoDestino);

    if (
        novoIndice === indice &&
        video &&
        Number.isFinite(video.duration)
    ) {
        video.currentTime =
        Math.min(
            posicaoLocal,
            Math.max(
            0,
            video.duration - 0.1,
            )
        );

    } else {
        atualizarPartePronta(false);

        posicaoInicialRef.current =
        posicaoLocal;

        reproduzirAutomaticamenteRef.current =
        estavaReproduzindo;

        if (video) {
        video.pause();
        }

        setIndice(novoIndice);

        setPlayerKey(
        valor => valor + 1
        );
    }

    void salvarPosicao(
        posicaoDestino
    ).catch(() => {});
    }

  function reiniciarReplay() {
    if (!autorizado()) {
      perderAcesso();
      return;
    }

    finalizadoRef.current = false;
    finalizandoRef.current = false;
    sessaoIdRef.current = crypto.randomUUID();
    posicaoInicialRef.current = 0;
    reproduzirAutomaticamenteRef.current =
      true;

    setTerminou(false);

    atualizarPartePronta(false);

    setIndice(0);
    setPosicao(0);

    setPlayerKey(
      valor => valor + 1
    );

    void salvarPosicao(
      0,
      false,
      true,
    ).catch(() => {});
  }

  if (carregando) {
    return (
      <div className="flex aspect-video w-full items-center justify-center rounded-xl bg-slate-950 text-white">
        Preparando gravações...
      </div>
    );
  }

  if (
    erro &&
    !parteAtual
  ) {
    return (
      <div className="flex aspect-video w-full items-center justify-center rounded-xl bg-slate-950 p-5 text-center text-white">
        {erro}
      </div>
    );
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-2">

        <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
        <video
        ref={videoRef}
        controls
        playsInline
        poster={props.poster}
        className="h-full w-full object-contain"
        onTimeUpdate={() => {
        if (
            autorizado() &&
            parteProntaRef.current &&
            !finalizandoRef.current &&
            !finalizadoRef.current
        ) {
            setPosicao(
            obterPosicaoGlobal()
            );
        }
        }}
        onPause={() => {
          const video = videoRef.current;

          if (
            video &&
            !video.ended &&
            !video.seeking &&
            autorizado() &&
            parteProntaRef.current &&
            !finalizandoRef.current &&
            !finalizadoRef.current
          ) {
            const sessaoDaPausa =
              sessaoIdRef.current;

            const posicaoDaPausa =
              obterPosicaoGlobal();

            // Salvar a posição imediatamente,
            // sem aguardar as amostras.
            setPosicao(posicaoDaPausa);

            void salvarPosicao(
              posicaoDaPausa
            ).catch(erro => {
              if (import.meta.env.DEV) {
                console.warn(
                  "[REPLAY] Falha ao salvar posição da pausa:",
                  erro
                );
              }
            });

            // Registrar a cobertura separadamente.
            void (async () => {
              await enviarAmostra(true, true);

              if (
                !autorizado() ||
                sessaoIdRef.current !== sessaoDaPausa ||
                !video.paused
              ) {
                return;
              }

              await enviarAmostra(false, true);

            })().catch(() => {});
          }
        }}
        onPlaying={() => {
        const video = videoRef.current;

        if (
            video &&
            autorizado() &&
            parteProntaRef.current &&
            !video.seeking &&
            !finalizandoRef.current &&
            !finalizadoRef.current
        ) {
            void enviarAmostra(true);
        }
        }}

        onSeeking={() => {
        sessaoIdRef.current =
            crypto.randomUUID();
        }}

        onSeeked={() => {
        const video = videoRef.current;

        if (
            video &&
            autorizado() &&
            parteProntaRef.current &&
            !finalizandoRef.current &&
            !finalizadoRef.current
        ) {
            void salvarPosicao(
            obterPosicaoGlobal()
            ).catch(() => {});

            if (!video.paused && !video.ended) {
            void enviarAmostra(true);
            }
        }
        }}
        onEnded={() => {
        if (
            autorizado() &&
            parteProntaRef.current &&
            !finalizandoRef.current &&
            !finalizadoRef.current
        ) {
            void terminarParte();
        }
        }}
      />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-bold text-white">
        <span>
          Parte {indice + 1} de {partes.length}
        </span>

        <span>
          {formatarTempo(posicao)}
          {" / "}
          {formatarTempo(duracao)}
        </span>

        <span>
          Assistido: {percentual.toFixed(1)}%
        </span>
      </div>

      {partes.length > 1 && !terminou && (
        <div className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-white">
            <div className="mb-1 flex items-center justify-between text-[10px] font-semibold">
            <span>
                Progresso de toda a gravação
            </span>

            <span>
                {formatarTempo(posicao)}
                {" / "}
                {formatarTempo(duracao)}
            </span>
            </div>

            <input
            type="range"
            min={0}
            max={duracao}
            step={0.1}
            value={Math.min(posicao, duracao)}
            disabled={
            !partePronta ||
            finalizandoRef.current
            }
            onChange={evento => {
                navegarParaPosicaoGlobal(
                Number(evento.target.value)
                );
            }}
            className="h-3 w-full cursor-pointer accent-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
            aria-label="Posição no replay completo"
            />

            <div className="mt-2 flex flex-wrap gap-1">
            {partes.map((parte, i) => (
                <button
                key={parte.id}
                type="button"
                disabled={
                !partePronta ||
                finalizandoRef.current
                }
                onClick={() => {
                    navegarParaPosicaoGlobal(
                    parte.inicioSegundos
                    );
                }}
                className={
                    i === indice
                    ? "rounded-md bg-emerald-600 px-2 py-1 text-[10px] font-bold"
                    : "rounded-md bg-white/15 px-2 py-1 text-[10px] font-bold"
                }
                >
                Parte {i + 1}
                </button>
            ))}
            </div>
        </div>
        )}

      {erro && (
        <div
        role="alert"
        className="w-full rounded-lg border border-red-800 bg-red-950 p-3 text-center text-sm text-white"
        >
          {erro}
        </div>
      )}

      {terminou && (
        <div className="flex w-full items-center justify-center rounded-xl border border-slate-700 bg-slate-900 p-4">
          <div className="rounded-xl bg-white p-5 text-center text-slate-900">
            <h3 className="font-bold">
              {concluido
                ? "Replay concluído!"
                : "Replay finalizado"}
            </h3>

            <p className="mt-2 text-sm">
              {concluido
                ? "Seu progresso foi registrado."
                : "Assista pelo menos 90% do replay para concluir."}
            </p>

            <button
              type="button"
              onClick={reiniciarReplay}
              className="mt-4 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white"
            >
              Assistir novamente
            </button>
          </div>
        </div>
      )}
    </div>
  );
}