import assert from "node:assert/strict";
import { File } from "node:buffer";

import "fake-indexeddb/auto";

import {
  salvarVideoRascunho,
  recuperarVideoRascunho,
  removerVideoRascunho,
  chaveObservacaoDesafioGrupo,
} from "./desafioGrupoRascunho.js";

async function main() {
  const usuarioId = "atleta-qa-1";
  const outroUsuarioId = "atleta-qa-2";

  const desafioId = "desafio-grupo-qa-1";
  const outroDesafioId = "desafio-grupo-qa-2";

  const arquivo = new File(
    [new Uint8Array([1, 2, 3, 4, 5])],
    "desafio-qa.mp4",
    { type: "video/mp4" }
  );

  console.log("1. Salvando vídeo...");

  await salvarVideoRascunho(
    usuarioId,
    desafioId,
    arquivo as globalThis.File
  );

  console.log("✅ Vídeo salvo");

  console.log("2. Recuperando vídeo...");

  const recuperado = await recuperarVideoRascunho(
    usuarioId,
    desafioId
  );

  assert.ok(recuperado);
  assert.equal(recuperado.name, "desafio-qa.mp4");
  assert.equal(recuperado.size, 5);

  console.log("✅ Vídeo recuperado");

  console.log("3. Testando isolamento por usuário...");

  const outroUsuario = await recuperarVideoRascunho(
    outroUsuarioId,
    desafioId
  );

  assert.equal(outroUsuario, null);

  console.log("✅ Usuários isolados");

  console.log("4. Testando isolamento por desafio...");

  const outroDesafio = await recuperarVideoRascunho(
    usuarioId,
    outroDesafioId
  );

  assert.equal(outroDesafio, null);

  console.log("✅ Desafios isolados");

  console.log("5. Testando chave da observação...");

  const chave1 = chaveObservacaoDesafioGrupo(
    usuarioId,
    desafioId
  );

  const chave2 = chaveObservacaoDesafioGrupo(
    outroUsuarioId,
    desafioId
  );

  assert.notEqual(chave1, chave2);

  console.log("✅ Chaves independentes");

  console.log("6. Removendo rascunho...");

  await removerVideoRascunho(
    usuarioId,
    desafioId
  );

  const aposRemocao =
    await recuperarVideoRascunho(
      usuarioId,
      desafioId
    );

  assert.equal(aposRemocao, null);

  console.log("✅ Rascunho removido");

  console.log(
    "\n✅ TODOS OS TESTES DE RASCUNHO PASSARAM"
  );
}

main().catch((error) => {
  console.error("❌ TESTE FALHOU:", error);
  process.exitCode = 1;
});