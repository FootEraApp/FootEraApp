import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function obrigatorio(nome: string): string {
  const valor = process.env[nome]?.trim();

  if (!valor) {
    throw new Error(
      `Variável obrigatória ausente: ${nome}`
    );
  }

  return valor;
}

async function requisitar(
  url: string,
  token: string,
  metodo: string,
  body?: unknown
) {
  const resposta = await fetch(url, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body:
      body === undefined
        ? undefined
        : JSON.stringify(body),
  });

  const dados = await resposta
    .json()
    .catch(() => ({}));

  return {
    status: resposta.status,
    dados,
  };
}

async function main() {
  const banco = await prisma.$queryRaw<
    Array<{ nome: string }>
  >`
    SELECT current_database() AS nome
  `;

  assert.equal(
    banco[0]?.nome,
    "footera_billing_qa",
    "O teste só pode executar no banco QA."
  );

  console.log("✅ Banco QA confirmado");

  const baseUrl = obrigatorio("QA_API_URL")
    .replace(/\/$/, "");

  const tokenAtleta =
    obrigatorio("QA_TOKEN_ATLETA");

  const tokenAdmin =
    obrigatorio("QA_TOKEN_ADMIN");

  const atribuicaoId =
    obrigatorio("QA_DESAFIO_GRUPO_ID");

  const desafioId =
    obrigatorio("QA_DESAFIO_ID");

  const videoUrl =
    obrigatorio("QA_VIDEO_URL");

  const atribuicao =
    await prisma.desafioEmGrupo.findUnique({
      where: {
        id: atribuicaoId,
      },
      select: {
        id: true,
        desafioOficialId: true,
        status: true,
        dataExpiracao: true,
      },
    });

  assert.ok(
    atribuicao,
    "Atribuição de teste não encontrada."
  );

  assert.equal(
    atribuicao.desafioOficialId,
    desafioId,
    "O desafio não corresponde à atribuição."
  );

  assert.equal(
    atribuicao.status,
    "ativo",
    "A atribuição não está ativa."
  );

  assert.ok(
    !atribuicao.dataExpiracao ||
      atribuicao.dataExpiracao > new Date(),
    "A atribuição está expirada."
  );

  console.log("✅ Atribuição válida");

  console.log("\n1. Enviando desafio...");

  const envio = await requisitar(
    `${baseUrl}/api/desafios/submissoes-grupo`,
    tokenAtleta,
    "POST",
    {
      desafioEmGrupoId: atribuicaoId,
      desafioId,
      videoUrl,
      observacao:
        "QA automático — Etapa 22, item 132",
    }
  );

  assert.equal(
    envio.status,
    201,
    `Envio falhou: ${JSON.stringify(envio.dados)}`
  );

  const submissaoId =
    envio.dados?.submissao?.id;

  assert.ok(
    submissaoId,
    "ID da submissão não retornado."
  );

  console.log("✅ Envio aprovado");

  const registro =
    await prisma.submissaoDesafioEmGrupo.findUnique({
      where: {
        id: submissaoId,
      },
      include: {
        submissaoDesafio: true,
      },
    });

  assert.equal(registro?.aprovado, true);

  assert.equal(
    registro?.submissaoDesafio.aprovado,
    true
  );

  console.log("✅ Aprovação automática confirmada");

  console.log("\n2. Testando duplicidade...");

  const duplicado = await requisitar(
    `${baseUrl}/api/desafios/submissoes-grupo`,
    tokenAtleta,
    "POST",
    {
      desafioEmGrupoId: atribuicaoId,
      desafioId,
      videoUrl,
    }
  );

  assert.equal(duplicado.status, 409);

  console.log("✅ Duplicidade bloqueada");

  console.log("\n3. Invalidando submissão...");

  const invalidacao = await requisitar(
    `${baseUrl}/api/grupos/desafios-grupo/submissoes/${submissaoId}/invalidar`,
    tokenAdmin,
    "PATCH",
    {
      motivo: "Invalidação automática de teste QA",
    }
  );

  assert.equal(
    invalidacao.status,
    200,
    JSON.stringify(invalidacao.dados)
  );

  assert.equal(
    invalidacao.dados.aprovado,
    false
  );

  console.log("✅ Invalidação realizada");

  console.log("\n4. Invalidando novamente...");

  const segundaInvalidacao = await requisitar(
    `${baseUrl}/api/grupos/desafios-grupo/submissoes/${submissaoId}/invalidar`,
    tokenAdmin,
    "PATCH",
    {
      motivo: "Segunda invalidação QA",
    }
  );

  assert.equal(
    segundaInvalidacao.status,
    200
  );

  assert.equal(
    segundaInvalidacao.dados.alterado,
    false
  );

  console.log("✅ Invalidação idempotente");

  console.log("\n5. Revalidando submissão...");

  const revalidacao = await requisitar(
    `${baseUrl}/api/grupos/desafios-grupo/submissoes/${submissaoId}/revalidar`,
    tokenAdmin,
    "PATCH"
  );

  assert.equal(revalidacao.status, 200);

  assert.equal(
    revalidacao.dados.aprovado,
    true
  );

  console.log("✅ Revalidação realizada");

  console.log("\n6. Revalidando novamente...");

  const segundaRevalidacao = await requisitar(
    `${baseUrl}/api/grupos/desafios-grupo/submissoes/${submissaoId}/revalidar`,
    tokenAdmin,
    "PATCH"
  );

  assert.equal(
    segundaRevalidacao.status,
    200
  );

  assert.equal(
    segundaRevalidacao.dados.alterado,
    false
  );

  console.log("✅ Revalidação idempotente");

  const final =
    await prisma.submissaoDesafioEmGrupo.findUnique({
      where: {
        id: submissaoId,
      },
      include: {
        submissaoDesafio: true,
      },
    });

  assert.equal(final?.aprovado, true);

  assert.equal(
    final?.submissaoDesafio.aprovado,
    true
  );

  console.log("\n✅ TESTES FUNCIONAIS BÁSICOS PASSARAM");
  console.log(`Submissão QA: ${submissaoId}`);
}

main()
  .catch((error) => {
    console.error("\n❌ QA FALHOU:");
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });