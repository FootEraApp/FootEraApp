import React, { useEffect, useState } from "react";
import { useParams, useLocation } from "wouter";
import Storage from "../../../server/utils/storage.js";
import { API } from "../config.js";
import { FLAGS } from "../config.js";
import { readUserId } from "../utils/auth.js";
import {
  chaveObservacaoDesafioGrupo,
  salvarVideoRascunho,
  recuperarVideoRascunho,
  removerVideoRascunho,
} from "../utils/desafioGrupoRascunho.js";

export default function SubmissaoDesafioEmGrupo() {
  const { grupoId, desafioId } = useParams<{ grupoId: string; desafioId: string }>();
  const [, setLocation] = useLocation();

  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [observacao, setObservacao] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [jaEnviado, setJaEnviado] = useState(false);

  const [desafioEmGrupoId, setDesafioEmGrupoId] = useState<string | null>(null);

  const usuarioId = readUserId();

  const [rascunhoCarregado, setRascunhoCarregado] =
    useState(false);

  const rascunhoKey =
    usuarioId && desafioEmGrupoId
      ? chaveObservacaoDesafioGrupo(
          usuarioId,
          desafioEmGrupoId
        )
      : null;

  useEffect(() => {
    if (
      !rascunhoCarregado ||
      !rascunhoKey ||
      jaEnviado
    ) {
      return;
    }

    try {
      localStorage.setItem(
        rascunhoKey,
        JSON.stringify({
          observacao,
          salvoEm: Date.now(),
        })
      );
    } catch (error) {
      console.error(
        "Erro ao salvar observação:",
        error
      );
    }
  }, [
    observacao,
    rascunhoKey,
    rascunhoCarregado,
    jaEnviado,
  ]);

  useEffect(() => {
    if (!FLAGS.DESAFIOS_ENABLED) setLocation("/mensagens");
  }, [])

  useEffect(() => {
    let cancelado = false;

    async function carregarAtribuicao() {
      try {
        setErrorMsg("");

        setDesafioEmGrupoId(null);
        setJaEnviado(false);
        setRascunhoCarregado(false);

        const params = new URLSearchParams(
          window.location.search
        );

        const atribuicaoId = params.get("deg");

        if (!atribuicaoId) {
          if (!cancelado) {
            setErrorMsg(
              "O link não identifica a atribuição do desafio. " +
              "Abra o desafio novamente pela mensagem do grupo."
            );
            setDesafioEmGrupoId(null);
          }
          return;
        }

        const token = Storage.token || "";

        const resposta = await fetch(
          `${API.BASE_URL}/api/grupos/desafios-grupo/` +
          encodeURIComponent(atribuicaoId),
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );

        const dados = await resposta.json().catch(() => ({}));

        if (!resposta.ok) {
          throw new Error(
            dados.message ||
            "Não foi possível carregar o desafio."
          );
        }

        if (
          String(dados.grupoId) !== String(grupoId) ||
          String(dados.desafioId) !== String(desafioId)
        ) {
          throw new Error(
            "Este link não corresponde ao desafio informado."
          );
        }

        if (!cancelado) {
          setDesafioEmGrupoId(dados.id);
          setJaEnviado(Boolean(dados.jaEnviado));

          if (dados.jaEnviado) {
            setErrorMsg(
              "Você já enviou sua submissão para esta atribuição."
            );
          }
        }
      } catch (error) {
        if (!cancelado) {
          setDesafioEmGrupoId(null);
          setErrorMsg(
            error instanceof Error
              ? error.message
              : "Falha ao carregar o desafio."
          );
        }
      }
    }

    void carregarAtribuicao();

    return () => {
      cancelado = true;
    };
  }, [grupoId, desafioId]);

  useEffect(() => {
    let cancelado = false;

    setRascunhoCarregado(false);
    setObservacao("");
    setVideoFile(null);

    if (!usuarioId || !desafioEmGrupoId || jaEnviado) {
      return;
    }

    async function recuperarRascunho() {
      try {
        const chave = chaveObservacaoDesafioGrupo(
          usuarioId!,
          desafioEmGrupoId!
        );

        let observacaoSalva = "";

        try {
          const salvo = localStorage.getItem(chave);

          if (salvo) {
            const dados = JSON.parse(salvo);

            if (
              dados &&
              typeof dados.observacao === "string"
            ) {
              observacaoSalva = dados.observacao;
            }
          }
        } catch (error) {
          console.warn(
            "Não foi possível recuperar a observação:",
            error
          );
        }

        const videoSalvo =
          await recuperarVideoRascunho(
            usuarioId!,
            desafioEmGrupoId!
          );

        if (cancelado) return;

        setObservacao(observacaoSalva);
        setVideoFile(videoSalvo);
      } catch (error) {
        console.error(
          "Erro ao recuperar rascunho:",
          error
        );

        if (!cancelado) {
          setErrorMsg(
            "Não foi possível recuperar todo o rascunho. " +
            "Você pode selecionar o vídeo novamente."
          );
        }
      } finally {
        if (!cancelado) {
          setRascunhoCarregado(true);
        }
      }
    }

    void recuperarRascunho();

    return () => {
      cancelado = true;
    };
  }, [
    usuarioId,
    desafioEmGrupoId,
    jaEnviado,
  ]);

  const handleFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const arquivo = e.target.files?.[0];

    if (!arquivo) return;

    if (
      !usuarioId ||
      !desafioEmGrupoId ||
      !rascunhoCarregado
    ) {
      setErrorMsg(
        "Aguarde o carregamento do desafio."
      );
      return;
    }

    const MAX_MB = 200;

    if (arquivo.size > MAX_MB * 1024 * 1024) {
      setErrorMsg(
        `O vídeo excede ${MAX_MB} MB.`
      );
      return;
    }

    try {
      setErrorMsg("");

      await salvarVideoRascunho(
        usuarioId,
        desafioEmGrupoId,
        arquivo
      );

      setVideoFile(arquivo);
    } catch (error) {
      console.error(
        "Erro ao salvar vídeo:",
        error
      );

      setErrorMsg(
        "Não foi possível guardar o vídeo neste navegador. " +
        "Libere espaço e tente novamente."
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !usuarioId ||
      !desafioEmGrupoId ||
      !rascunhoCarregado
    ) {
      setErrorMsg(
        "Aguarde o carregamento do desafio."
      );
      return;
    }
    if (!videoFile) return setErrorMsg("Selecione um vídeo para enviar.");
    if (!desafioEmGrupoId) return setErrorMsg("Desafio em grupo não encontrado.");
    if (jaEnviado) {
      setErrorMsg(
        "Você já enviou este desafio."
      );
      return;
    }

    const MAX_MB = 200;
    if (videoFile.size > MAX_MB * 1024 * 1024) {
      setErrorMsg(`O vídeo excede ${MAX_MB} MB.`);
      return;
    }

    try {
      setLoading(true);
      setErrorMsg("");
      setSuccessMsg("");

      const formData = new FormData();
      formData.append("arquivo", videoFile);

      const uploadRes = await fetch(`${API.BASE_URL}/api/desafios/upload/file`, {
        method: "POST",
        headers: { Authorization: `Bearer ${Storage.token || ""}` },
        body: formData,
      });
      if (!uploadRes.ok) throw new Error("Erro ao enviar o vídeo");

      const { url: videoUrl } = await uploadRes.json();

      const res = await fetch(`${API.BASE_URL}/api/desafios/submissoes-grupo`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${Storage.token || ""}`,
        },
        body: JSON.stringify({
          desafioId,
          desafioEmGrupoId,
          videoUrl,
          observacao,
        }),
      });
      if (!res.ok) {
        const dados = await res.json().catch(() => ({}));

        throw new Error(
          dados.message ||
          "Não foi possível enviar o desafio."
        );
      }

      try {
        if (rascunhoKey) {
          localStorage.removeItem(rascunhoKey);
        }

        await removerVideoRascunho(
          usuarioId,
          desafioEmGrupoId
        );
      } catch (error) {
        console.error(
          "Submissão enviada, mas não foi possível " +
          "remover o rascunho local:",
          error
        );
      }
      setJaEnviado(true);

      setSuccessMsg(
        "Submissão enviada com sucesso!"
      );

      setTimeout(() => {
        setLocation("/mensagens");
      }, 2000);
    } catch (err: any) {
      setErrorMsg(err.message || "Erro inesperado");
    } finally {
      setLoading(false);
    }
  };

  if (!FLAGS.DESAFIOS_ENABLED) return null;

  return (
    <div className="max-w-xl mx-auto p-6">
      <h1 className="text-2xl font-bold mb-4">Submeter desafio em grupo</h1>
      {errorMsg && <p className="text-red-500 mb-2">{errorMsg}</p>}
      {successMsg && <p className="text-green-500 mb-2">{successMsg}</p>}

      <form onSubmit={handleSubmit} className="space-y-4">
        {videoFile && (
          <div className="rounded border border-green-300 bg-green-50 p-3">
            <p className="text-sm text-green-800">
              Vídeo selecionado: {videoFile.name}
            </p>

            <p className="text-xs text-green-700">
              O vídeo está salvo neste navegador.
            </p>
          </div>
        )}
        <div>
          <label className="block mb-1 font-medium">Vídeo</label>
          <input
            type="file"
            accept="video/*"
            onChange={handleFileChange}
            disabled={
              !rascunhoCarregado ||
              jaEnviado ||
              loading
            }
            className="border p-2 rounded w-full disabled:opacity-50 disabled:cursor-not-allowed"
          />
        </div>

        <div>
          <label className="block mb-1 font-medium">Observação</label>
          <textarea
            value={observacao}
            onChange={(e) => setObservacao(e.target.value)}
            disabled={
              !rascunhoCarregado ||
              jaEnviado ||
              loading
            }
            placeholder="Escreva uma observação (opcional)"
            className="border p-2 rounded w-full disabled:opacity-50 disabled:cursor-not-allowed"
          />
        </div>

        <button type="submit" disabled={
          loading ||
          jaEnviado ||
          !desafioEmGrupoId ||
          !rascunhoCarregado ||
          !videoFile
        } className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700 disabled:opacity-50">
          {loading ? "Enviando..." : "Enviar Submissão"}
        </button>
      </form>
    </div>
  );
}