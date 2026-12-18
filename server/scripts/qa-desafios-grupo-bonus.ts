import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const GRUPO = "ecf34204-723f-4f1f-bbf1-51b942741784";
const ATRIBUICAO = "65c1086e-be1a-49ed-b938-726ad051af08";
const DESAFIO = "02447114-42b4-4889-87cc-8416f1b39c34";
const USUARIOS = {
  admin: "f509e88c-2df8-4ad6-8972-ad5c2697a35b", // aaaaa
  pro: "13f1f68c-516f-40d3-ba1e-84f13b02cf39", // atleta_pro
  clube: "106373d1-099b-47f9-9757-ea1721ae9ae0", // clube_footera
};

function variavel(nome: string): string {
  const valor = process.env[nome]?.trim();
  assert.ok(valor, `Defina ${nome} no PowerShell.`);
  assert.ok(!valor.startsWith("TOKEN_"), `${nome} ainda é um placeholder.`);
  return valor;
}

async function chamar(
  base: string,
  caminho: string,
  token: string,
  metodo: "POST" | "PATCH",
  corpo?: unknown
) {
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const dados: any = await resposta.json().catch(() => ({}));
  return { status: resposta.status, dados };
}

async function verificarEstado(
  esperado: number,
  bonusDado: boolean,
  invalidado?: string
) {
  const atribuicao = await prisma.desafioEmGrupo.findUniqueOrThrow({
    where: { id: ATRIBUICAO },
  });
  assert.equal(atribuicao.bonusDado, bonusDado, "Flag bonusDado incorreta");
  const subs = await prisma.submissaoDesafioEmGrupo.findMany({
    where: { desafioEmGrupoId: ATRIBUICAO },
    include: { submissaoDesafio: true },
  });
  assert.equal(subs.length, 3, "Esperadas exatamente três submissões");
  for (const sub of subs) {
    assert.equal(sub.aprovado, sub.submissaoDesafio.aprovado);
    assert.ok((sub.pontosGanhos ?? 0) >= 0, "Pontuação negativa");
    const pontosEsperados =
      sub.usuarioId === invalidado ? 30 : esperado;
    assert.equal(
      sub.pontosGanhos,
      pontosEsperados,
      `Pontos incorretos para ${sub.usuarioId}`
    );
    const bonusEsperado = bonusDado ? 60 : 0;

    assert.equal(
    sub.bonusRecebido,
    bonusEsperado,
    `Bônus incorreto para ${sub.usuarioId}`
    );
    assert.equal(sub.aprovado, sub.usuarioId !== invalidado);
  }
  console.log(`✅ Bonus=${bonusDado}, pontos registrados conferidos`);
  return subs;
}

async function main() {
  const banco = await prisma.$queryRaw<Array<{ nome: string }>>`
    SELECT current_database() AS nome
  `;
  assert.equal(banco[0]?.nome, "footera_billing_qa", "Banco QA obrigatório");
  const base = variavel("QA_API_URL").replace(/\/$/, "");
  const tokenAdmin = variavel("QA_TOKEN_ADMIN_GRUPO");
  const tokenClube = variavel("QA_TOKEN_CLUBE");
  const videoUrl = variavel("QA_VIDEO_URL");

  const atribuicao = await prisma.desafioEmGrupo.findUniqueOrThrow({
    where: { id: ATRIBUICAO },
  });
  assert.equal(atribuicao.grupoId, GRUPO);
  assert.equal(atribuicao.desafioOficialId, DESAFIO);
  assert.equal(atribuicao.status, "ativo");
  assert.ok(!atribuicao.dataExpiracao || atribuicao.dataExpiracao > new Date());
  assert.equal(Number(atribuicao.pontosSnapshot), 30);
  assert.equal(Number(atribuicao.bonus), 60);

  const membros = await prisma.membroGrupo.findMany({
    where: { grupoId: GRUPO },
    include: { usuario: { select: { atleta: { select: { id: true } } } } },
  });
  const ids = membros.filter(m => m.usuario.atleta).map(m => m.usuarioId).sort();
  assert.deepEqual(ids, Object.values(USUARIOS).sort(), "Membros mudaram: não executar QA");
  const admin = membros.find(m => m.usuarioId === USUARIOS.admin);
  assert.equal(admin?.tipo, "ADMIN");

  const existentes = await prisma.submissaoDesafioEmGrupo.findMany({
    where: { desafioEmGrupoId: ATRIBUICAO },
  });
  const idsExistentes = existentes.map(s => s.usuarioId);
  assert.ok(idsExistentes.every(id => Object.values(USUARIOS).includes(id)));
  const pro = existentes.find(s => s.usuarioId === USUARIOS.pro);
  assert.ok(pro, "Falta submissão já criada de atleta_pro");
  assert.equal(pro.aprovado, true);
  assert.equal(pro.pontosGanhos, 30);
  assert.equal(atribuicao.bonusDado, false, "Bônus já concedido: use outra atribuição QA");

  // As duas contas restantes devem realizar a submissão somente uma vez.
  for (const [usuarioId, token] of [
    [USUARIOS.admin, tokenAdmin],
    [USUARIOS.clube, tokenClube],
  ] as const) {
    const existente = await prisma.submissaoDesafioEmGrupo.findUnique({
      where: { desafioEmGrupoId_usuarioId: { desafioEmGrupoId: ATRIBUICAO, usuarioId } },
    });
    if (existente) {
      assert.equal(existente.aprovado, true);
      console.log(`↪️ Submissão já existente: ${usuarioId}`);
      continue;
    }
    const envio = await chamar(base, "/api/desafios/submissoes-grupo", token, "POST", {
      desafioEmGrupoId: ATRIBUICAO,
      desafioId: DESAFIO,
      videoUrl,
      observacao: "QA bônus coletivo etapa 22 item 132",
    });
    assert.equal(envio.status, 201, `Falha no envio: ${JSON.stringify(envio.dados)}`);
    assert.equal(envio.dados.pontuacaoPendente, false, "Recalculo de pontos pendente");
    const registro = await prisma.submissaoDesafioEmGrupo.findUnique({
      where: { desafioEmGrupoId_usuarioId: { desafioEmGrupoId: ATRIBUICAO, usuarioId } },
    });
    assert.ok(registro, "API não gravou submissão do usuário esperado: verifique o token");
    console.log(`✅ Envio: ${usuarioId}`);
  }

  await verificarEstado(90, true);
  const subPro = await prisma.submissaoDesafioEmGrupo.findUniqueOrThrow({
    where: { desafioEmGrupoId_usuarioId: { desafioEmGrupoId: ATRIBUICAO, usuarioId: USUARIOS.pro } },
  });
  const caminho = `/api/grupos/desafios-grupo/submissoes/${subPro.id}`;
  const invalidar = await chamar(base, `${caminho}/invalidar`, tokenAdmin, "PATCH", {
    motivo: "QA: validar retirada do bônus coletivo",
  });
  assert.equal(invalidar.status, 200, JSON.stringify(invalidar.dados));
  assert.equal(invalidar.dados.aprovado, false);
  await verificarEstado(30, false, USUARIOS.pro);

  const revalidar = await chamar(base, `${caminho}/revalidar`, tokenAdmin, "PATCH");
  assert.equal(revalidar.status, 200, JSON.stringify(revalidar.dados));
  assert.equal(revalidar.dados.aprovado, true);
  await verificarEstado(90, true);

  const novamente = await chamar(base, `${caminho}/revalidar`, tokenAdmin, "PATCH");
  assert.equal(novamente.status, 200);
  assert.equal(novamente.dados.alterado, false);
  await verificarEstado(90, true);
  console.log("\n✅ QA bônus coletivo e moderação concluído");
}

main()
  .catch(error => { console.error("❌ QA FALHOU:", error); process.exitCode = 1; })
  .finally(async () => prisma.$disconnect());
