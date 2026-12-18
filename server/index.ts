// server/index.ts
import express from "express";
import cors from "cors";
import path, { dirname } from "path";
import { fileURLToPath } from "url";
import cron from "node-cron";
import http from "http";
import qrcode from "qrcode-terminal";
import * as fs from "fs";
import helmet from "helmet";
import { createRequire } from "module";
import ffmpeg from "fluent-ffmpeg";
import "./loadEnv.js";

if (process.env.NODE_ENV !== "production") {
  console.log("[ENV] NODE_ENV:", process.env.NODE_ENV);
  console.log("[ENV] FRONTEND_URL:", process.env.FRONTEND_URL);
  console.log("[ENV] API_BASE_URL:", process.env.API_BASE_URL);
  console.log("[ENV] JWT_SECRET exists:", !!process.env.JWT_SECRET);
  console.log("[ENV] GOOGLE_CLIENT_ID exists:", !!process.env.GOOGLE_CLIENT_ID);
}

const require = createRequire(import.meta.url);
const ffmpegStatic = require("ffmpeg-static") as string | null;
const ffprobeStatic = require("ffprobe-static") as { path: string } | null;

if (ffmpegStatic) {
  ffmpeg.setFfmpegPath(ffmpegStatic);
}

if (ffprobeStatic?.path) {
  ffmpeg.setFfprobePath(ffprobeStatic.path);
}

console.log("[ffmpeg] path:", ffmpegStatic);
console.log("[ffprobe] path:", ffprobeStatic?.path);

import {
  iniciarWorkerDocumentosNascimento,
} from "./services/documentosNascimentoWorkerService.js";
import { requireAdmin } from "./middlewares/guards.js";
import { runColdStorageJob } from "./jobs/coldStorageJob.js";
import { setupSocket } from "./socket.js";
import { UPLOADS_ROOT, ensureUploadDirs } from "./utils/uploads.js";
import { gerarSnapshotRanking } from "./jobs/rankingSnapshot.js";
import { startExpiredTrainingsJob } from "./jobs/expiredTrainings.js";
import { authenticateToken } from "./middlewares/auth.js";
import { limparTreinosSalvosExpirados } from "./controllers/treinosSalvosController.js";
import { purgeDeletedAccounts } from "./jobs/purgeDeletedAccounts.js";
import { startNotificationScheduler } from "./services/notificationScheduler.js";
import {
  iniciarWorkerChatAudio,
} from "./services/chatAudioWorkerService.js";
import { startReplayScheduler } from "./services/replayScheduler.js";
import {
  startLiveTransmissaoScheduler,
} from "./services/liveTransmissaoScheduler.js";
import { startMaintenanceScheduler } from "./services/maintenanceScheduler.js";
import {
  startLivePlaybackScheduler,
} from "./services/livePlaybackScheduler.js";

import adminUsuariosRoutes from "./routes/adminUsuarios.js";
import adminCorrecaoNascimentoRoutes from "./routes/adminCorrecaoNascimento.js";
import adminRoutes from "./routes/admin.js";
import adminModeracaoRoutes from "./routes/adminModeracao.js";
import atletaRoutes from "./routes/atleta.js";
import authRoutes from "./routes/auth.js";
import amigosRoutes from "./routes/amigos.js";
import cadastroRoutes from "./routes/cadastro.js";
import clubeRoutes from "./routes/clube.js";
import configuracoesRoutes from "./routes/configuracoes.js";
import conquistasRoutes from "./routes/conquistas.js";
import categoriasRoutes from "./routes/categorias.js";
import desafiosRoutes from "./routes/desafios.js";
import desafiosEmGrupoRoutes from "./routes/desafiosEmGrupo.js";
import escolinhaRoutes from "./routes/escolinha.js";
import eventosRoutes from "./routes/eventos.js";
import exerciciosRoutes from "./routes/exercicios.js";
import explorarRoutes from "./routes/explorar.js";
import favoritosRoutes from "./routes/favorito.js";
import feedRoutes from "./routes/feed.js";
import gruposRoutes from "./routes/grupos.js";
import logErroRoutes from "./routes/logErro.js";
import mensagemRoutes from "./routes/mensagem.js";
import midiaRoutes from "./routes/midia.js";
import notificacoesRoutes from "./routes/notificacoes.js";
import perfilRoutes from "./routes/perfil.js";
import correcaoNascimentoRoutes from "./routes/correcaoNascimento.js";
import pontuacaoRoutes from "./routes/pontuacao.js";
import postRoutes from "./routes/post.js";
import professorRoutes from "./routes/professores.js";
import rankingRoutes from "./routes/ranking.js";
import seguirRoutes from "./routes/seguir.js";
import rotaSeguidorMutuo from "./routes/seguidorMutuo.js";
import solicitacaoTreinoRoutes from "./routes/solicitacaoTreino.js";
import convitesRoutes from "./routes/convites.js";
import submissoesRoutes from "./routes/submissoes.js";
import termoRoutes from "./routes/termo.js";
import treinoRoutes from "./routes/treinos.js";
import treinoUnicoRoutes from "./routes/treinoUnico.js";
import treinoLivreRoutes from "./routes/treinoLivre.js";
import treinoProgramadoRoutes from "./routes/treinoProgramado.js";
import uploadRoutes from "./routes/upload.js";
import usuarioRoutes from "./routes/usuario.js";
import vinculoRoutes from "./routes/vinculo.js";
import observadosRoutes from "./routes/observados.js";
import gerenciarAtletasRoutes from "./routes/gerenciarAtletas.js";
import indicacoesRouter from "./routes/indicacoes.js";
import olheirosRouter from "./routes/olheiros.js";
import desempenhoRoutes from "./routes/desempenho.js";
import relacoesRoutes from "./routes/relacoes.js";
import elencosRoutes from "./routes/elencos.js";
import formadoresRoutes from "./routes/formadores.js";
import scoutNotesRoutes from "./routes/scoutNotes.js";
import checklistRoutes from "./routes/checklists.js";
import catalogoRoutes from "./routes/catalogo.js";
import legalRoutes from "./routes/legal.js";
import organizacoesRoutes from "./routes/organizacoes.js";
import turmasRoutes from "./routes/turmas.js";
import treinosElencosRoutes from "./routes/treinosElencos.js";
import adminAdminsRoutes from "./routes/adminAdmins.js";
import analisesRoutes from "./routes/analises.js";
import adminAssinantesRoutes from "./routes/adminAssinantes.js";
import adminBillingRoutes from "./routes/adminBilling.js";
import assinaturasRoutes from "./routes/assinaturas.js";
import treinosSalvosRoutes from "./routes/treinosSalvos.js";
import analyticsRoutes from "./routes/analytics.js"
import billingRoutes from "./routes/billing.js"
import jogosElencoRoutes from "./routes/jogosElencoRoutes.js";
import scheduleRoutes from "./routes/schedule.routes.js";
import templatesRoutes from "./routes/templates.js";
import usageRouter from './routes/usage.js';
import agendamentosRouter from './routes/agendamentos.js';
import listasOlheiroRoutes from './routes/listaOlheiro.js';
import auditoriaRouter from "./routes/auditoria.js";
import adsRoutes from "./routes/ads.js";
import consentimentoRoutes from "./routes/consentimento.js";
import metricsRoutes from "./routes/metrics.js";
import treinarJuntosRoute from "./routes/treinarJuntos.js";
import sessoesTurmaRoutes from "./routes/sessoesTurma.js";
import feedbackRoutes from "./routes/feedback.js";
import statusRoutes from "./routes/status.js";
import comentariosRoutes from "./routes/comentarios.js";
import estatisticasRoutes from "./routes/estatisticas.js";
import configuracoesPerfilRoutes from "./routes/configuracoesPerfil.js";
import presencaRoutes from "./routes/presenca.js";
import metodologiasRoutes from "./routes/metodologiasRoutes.js";
import adminMetodologiasRoutes from "./routes/adminMetodologiasRoutes.js";
import permissoesRoutes from "./routes/permissoesRoutes.js";
import gerenciarOrganizacoesRoutes from "./routes/gerenciarOrganizacoesRoutes.js";
import dashboardOrganizacaoRoutes from "./routes/dashboardOrganizacao.js";
import { processExpiringSubscriptions } from "./controllers/billingController.js";
import {
  prisma,
  prisma as prismaBilling,
} from "./prisma.js";
import {
  consultarPagamentoMercadoPago,
  classificarConciliacaoMercadoPago,
} from "./services/billingConciliacaoMercadoPagoService.js";
import googleAuthRoutes from "./routes/googleAuth.js";
import creatorRoutes from "./routes/creator.js";
import aulasAoVivoRoutes from "./routes/aulasAoVivoRoutes.js";
import learningEventosRoutes from "./routes/learningEventos.js";
import responsaveisRoutes from "./routes/responsaveis.js";
import usuarioPapelRoutes from "./routes/usuarioPapel.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
app.set("trust proxy", 1);
const server = http.createServer(app);
setupSocket(server);
ensureUploadDirs();

const QA_EVENTOS =
  process.env.FOOTERA_QA_EVENTOS === "true";

const executarRotinasAutomaticas =
  process.env.NODE_ENV !== "test" &&
  !QA_EVENTOS;

if (executarRotinasAutomaticas) {
  startExpiredTrainingsJob();
  startNotificationScheduler();
  startMaintenanceScheduler();
  startReplayScheduler();
  startLiveTransmissaoScheduler();
  startLivePlaybackScheduler();

  iniciarWorkerChatAudio();
  iniciarWorkerDocumentosNascimento();
} else {
  console.log(
    "[QA] Schedulers gerais desativados no ambiente de teste."
  );
}

const NODE_ENV = process.env.NODE_ENV || "development";
const PORT = Number(process.env.PORT) || 3001;

const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";
const LOCAL_IP = process.env.LOCAL_IP || "192.168.18.8";
const FRONT_PORT = Number(process.env.FRONT_PORT) || 5173;

app.use(helmet({ crossOriginResourcePolicy: false }));

app.use((req, res, next) => {
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  next();
});

const norm = (s?: string) => (s ? s.replace(/\/+$/, "") : s);
const fromEnv = norm(process.env.FRONTEND_URL);
const fromEnvWww = fromEnv ? fromEnv.replace("://", "://www.") : undefined;
const localIpOrigin = LOCAL_IP ? `http://${LOCAL_IP}:${FRONT_PORT}` : undefined;

const ALLOWED = new Set(
  [
    "http://localhost",
    "https://localhost",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",

    "http://10.0.2.2",
    "http://10.0.2.2:3001",
    "http://10.0.2.2:5173",

    "https://footera.app.br",
    "https://www.footera.app.br",
    "https://api.footera.app.br",

    fromEnv,
    fromEnvWww,
    localIpOrigin,
  ].filter(Boolean) as string[]
);

const allowedRegex = /^https:\/\/(www\.)?footera\.app\.br$/;

const corsConfig: cors.CorsOptions = {
  origin(origin, cb) {
    if (!origin) return cb(null, true);

    const o = origin.replace(/\/+$/, "");

    if (allowedRegex.test(o)) return cb(null, true);
    if (ALLOWED.has(o)) return cb(null, true);

    console.log("[CORS BLOCKED]", { origin, normalized: o, allowed: Array.from(ALLOWED) });
    return cb(new Error("Not allowed by CORS"));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "authorization",
    "X-Requested-With",
    "Accept",
    "Origin",
    "x-tipo-usuario",
    "x-tipo-usuario-id",
    "x-user-id",
  ],

  credentials: true,
  maxAge: 86400,
  optionsSuccessStatus: 204,
  preflightContinue: false,
};

app.use(cors(corsConfig));
app.options("*", cors(corsConfig));

app.use((err: any, _req: any, res: any, next: any) => {
  if (err && (err.message === "Not allowed by CORS" || err.message?.includes("CORS"))) {
    console.error("[CORS ERROR MIDDLEWARE]", err.message);
    return res.status(403).json({ ok: false, error: "CORS_BLOCKED" });
  }
  return next(err);
});

app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ limit: "20mb", extended: true }));

app.use(
  express.static(path.join(__dirname, "..", "public"))
);

if (NODE_ENV !== "production") {
  app.use((req, _res, next) => {
    next();
  });
}

app.use("/uploads", express.static(path.resolve(process.cwd(), "server", "uploads")));
app.use("/uploads", express.static(path.join(process.cwd(), "public", "uploads")));
app.use("/uploads", express.static(UPLOADS_ROOT, { maxAge: "1d" }));
{
  const candidates = [
    path.join(process.cwd(), "client/public/assets"),
    path.join(process.cwd(), "public/assets"),
    path.join(__dirname, "public/assets"),
  ];
  const found = candidates.find((dir) => fs.existsSync(dir));

  console.log("[ASSETS] process.cwd():", process.cwd());
  console.log("[ASSETS] __dirname:", __dirname);
  console.log("[ASSETS] candidates:", candidates);
  console.log("[ASSETS] found:", found);

  if (found) app.use("/assets", express.static(found));
}

app.use(
  "/exercicios",
  express.static(path.join(process.cwd(), "public", "exercicios"), {
    setHeaders: (res) => res.setHeader("Accept-Ranges", "bytes"),
  })
);

app.get("/api/health", async (_req, res) => {
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.FOOTERA_QA_EVENTOS !== "true"
  ) {
    return res.status(200).json({
      ok: true,
    });
  }

  try {
    const bancos = await prismaBilling.$queryRaw<
      Array<{ nome: string }>
    >`
      SELECT current_database() AS nome
    `;

    const url = new URL(
      process.env.DATABASE_URL ?? ""
    );

    const grupo2Qa =
      bancos[0]?.nome === "footera_billing_qa" &&
      url.protocol === "postgresql:" &&
      ["localhost", "127.0.0.1"].includes(url.hostname) &&
      url.port === "5433" &&
      url.pathname === "/footera_billing_qa" &&
      !process.env.MP_ACCESS_TOKEN &&
      process.env.BILLING_CUPOM_RESERVA_QA === "true" &&
      process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA === "true" &&
      [
        "ENABLE_BILLING_SCHEDULER",
        "ENABLE_MP_CONCILIACAO_SCHEDULER",
        "ENABLE_EVENT_REFUNDS_REAL",
        "ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED",
        "BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED",
        "ENABLE_ACCOUNT_PURGE",
        "BILLING_CANCELAMENTO_REAL_HABILITADO",
        "BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO",
      ].every(
        nome => process.env[nome] === "false"
      );

    return res.status(
      grupo2Qa ? 200 : 503
    ).json({
      ok: grupo2Qa,
      grupo2Qa,
    });
  } catch {
    return res.status(503).json({
      ok: false,
      grupo2Qa: false,
    });
  }
});
app.get("/", (_req, res) => res.send("FootEra API está ativa!"));
app.get("/resetar-senha", (req, res) => {
  const qs = req.originalUrl.split("?")[1] || "";
  const dest = `${FRONTEND_URL.replace(/\/+$/, "")}/resetar-senha${qs ? "?" + qs : ""}`;
  res.redirect(302, dest);
});

app.use("/api/auth/google", googleAuthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/cadastro", cadastroRoutes);
app.use("/api/termos", termoRoutes);
app.use("/api/ranking", rankingRoutes);    
app.use("/api/explorar", explorarRoutes);  
app.use("/api/legal", legalRoutes);
app.use("/api/catalogo", catalogoRoutes);
app.use("/api/admin/usuarios", adminUsuariosRoutes);
app.use(
  "/api/admin/correcoes-nascimento",
  adminCorrecaoNascimentoRoutes
);
app.use("/api/admin/assinantes", adminAssinantesRoutes);
app.use("/api/admin/moderacao", authenticateToken, requireAdmin, adminModeracaoRoutes);
app.use("/api/admin/metodologias", adminMetodologiasRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/admin", adminAdminsRoutes);
app.use("/api/admin", metricsRoutes);
app.use("/api/admin", adminBillingRoutes);
app.use("/api/analises", analisesRoutes);
app.use("/api/assinaturas", assinaturasRoutes);
app.use("/api/comentarios", comentariosRoutes);
app.use("/api/olheiros", authenticateToken, olheirosRouter);
app.use("/api/atletas", authenticateToken, atletaRoutes);
app.use("/api/amigos", authenticateToken, amigosRoutes);
app.use("/api/categorias", authenticateToken, categoriasRoutes);
app.use("/api/clubes", authenticateToken, clubeRoutes);
app.use("/api/configuracoes-perfil", configuracoesPerfilRoutes);
app.use("/api/configuracoes", configuracoesRoutes); 
app.use("/api/conquistas", authenticateToken, conquistasRoutes);
app.use("/api/desafios", desafiosRoutes);
app.use("/api/desafios/em-grupo", authenticateToken, desafiosEmGrupoRoutes);
app.use("/api/desempenho", authenticateToken, desempenhoRoutes);
app.use("/api/escolinhas", authenticateToken, escolinhaRoutes);
app.use("/api/eventos", eventosRoutes);
app.use("/api/exercicios", authenticateToken, exerciciosRoutes);
app.use("/api/favoritos", authenticateToken, favoritosRoutes);
app.use("/api/grupos", authenticateToken, gruposRoutes);
app.use("/api/logerro", authenticateToken, logErroRoutes);
app.use("/api/mensagem", authenticateToken, mensagemRoutes);
app.use("/api/midias", authenticateToken, midiaRoutes);
app.use("/api/notificacoes", authenticateToken, notificacoesRoutes);
app.use("/api/pontuacao", authenticateToken, pontuacaoRoutes);
app.use("/api/feed", feedRoutes);
app.use("/api/perfil", perfilRoutes);
app.use(
  "/api/correcao-nascimento",
  correcaoNascimentoRoutes
);
app.use("/api/post", postRoutes);
app.use("/api/presenca", authenticateToken, presencaRoutes);
app.use("/api/professores", authenticateToken, professorRoutes);
app.use("/api/seguidores/mutuos", rotaSeguidorMutuo);
app.use("/api/seguidores", seguirRoutes);

app.use(
  "/api/usuarios",
  authenticateToken,
  usuarioPapelRoutes,
  usuarioRoutes,
);
app.use(
  "/api/responsaveis",
  authenticateToken,
  responsaveisRoutes
);
app.use("/api/solicitacoes-treino", solicitacaoTreinoRoutes);
app.use(
  "/api/convites",
  convitesRoutes
);
app.use("/api/submissoes", authenticateToken, submissoesRoutes);
app.use("/api/treinos", treinoRoutes);
app.use("/api/treino-unico", treinoUnicoRoutes);
app.use("/api/treinosprogramados", authenticateToken, treinoProgramadoRoutes);
app.use("/api/aulas-ao-vivo", aulasAoVivoRoutes);
app.use("/api/upload", authenticateToken, uploadRoutes);
app.use("/api/vinculo", authenticateToken, vinculoRoutes);
app.use("/api/vinculos", authenticateToken, vinculoRoutes);
app.use("/api/observados", authenticateToken, observadosRoutes);
app.use("/api/gerenciar-organizacoes", gerenciarOrganizacoesRoutes);
app.use("/api/gerenciar", authenticateToken, gerenciarAtletasRoutes);
app.use("/api/indicacoes", authenticateToken, indicacoesRouter);
app.use("/api/relacoes", authenticateToken, relacoesRoutes);
app.use("/api/elencos", authenticateToken, elencosRoutes);
app.use("/api/estatisticas", authenticateToken, estatisticasRoutes);
app.use("/api/formadores", authenticateToken, formadoresRoutes);
app.use("/api/checklists", authenticateToken, checklistRoutes);
app.use("/api/organizacoes", authenticateToken, organizacoesRoutes);
app.use("/api/turmas", turmasRoutes);
app.use("/api/treinos-elencos", authenticateToken, treinosElencosRoutes);
app.use("/api/treinosSalvos", treinosSalvosRoutes);
app.use("/api/analytics", authenticateToken, analyticsRoutes);
app.use("/api/billing", billingRoutes);
app.use("/api/schedule", scheduleRoutes);
app.use("/api/templates", templatesRoutes);
app.use('/api/usage', usageRouter);
app.use('/api/agendamentos', agendamentosRouter);
app.use("/api/olheiro/listas", listasOlheiroRoutes);
app.use("/api/auditoria", auditoriaRouter);
app.use("/api/ads", adsRoutes);
app.use("/api/consentimento", authenticateToken, consentimentoRoutes);
app.use("/api/jogos-elenco", jogosElencoRoutes);
app.use("/api/treinar-juntos", treinarJuntosRoute);
app.use("/api/sessoes-turma", sessoesTurmaRoutes);
app.use("/api/feedback", feedbackRoutes);
app.use("/api/status", statusRoutes);
app.use("/api/metodologias", metodologiasRoutes);
app.use("/api/creator", creatorRoutes);
app.use("/api/permissoes", permissoesRoutes);
app.use("/api/learning/eventos", learningEventosRoutes);
app.use("/api/dashboard", authenticateToken, dashboardOrganizacaoRoutes);
app.use("/api", authenticateToken, treinoLivreRoutes);
app.use("/api", authenticateToken, scoutNotesRoutes);

server.listen({ port: PORT, host: "0.0.0.0" }, () => {
  console.log(`✅ Servidor rodando em http://localhost:${PORT}`);
  if (NODE_ENV !== "production") {
    const frontendURL = `http://${LOCAL_IP}:${FRONT_PORT}`;
    try { qrcode.generate(frontendURL, { small: true }); } catch {}
    console.log(`🔗 Front-end (dev): ${frontendURL}`);
  }
});

if (executarRotinasAutomaticas) {
  cron.schedule("0 4 * * *", async () => {
  const now = new Date();
  await prisma.atletaHistoricoVinculo.deleteMany({
    where: { expiraEm: { lt: now } },
  });
})};

if (executarRotinasAutomaticas) {
cron.schedule("30 3 * * *", async () => {
  if (
    process.env.ENABLE_ACCOUNT_PURGE !== "true"
  ) {
    console.log(
      "[purgeDeletedAccounts] Desativado até a validação da exclusão definitiva."
    );
    return;
  }

  try {
    const n = await purgeDeletedAccounts();

    console.log(
      `[purgeDeletedAccounts] removidos: ${n}`
    );
  } catch (error) {
    console.error(
      "[purgeDeletedAccounts] erro:",
      error
    );
  }
});


cron.schedule("0 3 * * *", () => {
  runColdStorageJob().catch((error) => {
    console.error(
      "[coldStorage] Erro na rotina diária:",
      error
    );
  });
});

cron.schedule("0 2 * * *", async () => {
  try {
    await gerarSnapshotRanking();
  } catch (e) {
    console.error("❌ Falha snapshot ranking", e);
  }
});
}

process.on("unhandledRejection", (reason) => console.error("Unhandled Rejection:", reason));
process.on("uncaughtException", (err) => console.error("Uncaught Exception:", err));

if (executarRotinasAutomaticas) {
  setInterval(async () => {
    try {
      await limparTreinosSalvosExpirados(
        {} as any,
        { json() {} } as any
      );
    } catch (error) {
      console.error(
        "[limparTreinosSalvosExpirados] Falha:",
        error
      );
    }
  }, 24 * 60 * 60 * 1000);
}

const BILLING_SCHEDULER_ENABLED =
  !QA_EVENTOS &&
  process.env.NODE_ENV === "production" &&
  process.env.ENABLE_BILLING_SCHEDULER === "true";

let billingEmExecucao = false;

async function runBillingDailyCheck() {
  if (!BILLING_SCHEDULER_ENABLED) {
    return;
  }

  if (billingEmExecucao) {
    console.log(
      "[billing] Verificação anterior ainda está em execução."
    );
    return;
  }

  billingEmExecucao = true;

  try {
    const result =
      await processExpiringSubscriptions();

    console.log(
      "[billing] Rotina executada:",
      result
    );
  } catch (error) {
    console.error(
      "[billing] Erro na rotina:",
      error
    );
  } finally {
    billingEmExecucao = false;
  }
}

if (BILLING_SCHEDULER_ENABLED) {
  console.log(
    "[billing] Scheduler de assinaturas ativado."
  );

  void runBillingDailyCheck();

  setInterval(() => {
    void runBillingDailyCheck();
  }, 12 * 60 * 60 * 1000);
} else {
  console.log(
    "[billing] Scheduler automático desativado."
  );
}

const MP_CONCILIACAO_SCHEDULER_ENABLED =
  !QA_EVENTOS &&
  process.env.NODE_ENV === "production" &&
  process.env.ENABLE_MP_CONCILIACAO_SCHEDULER === "true";

let mpConciliacaoEmExecucao = false;

async function revisarPagamentosMercadoPago() {
  if (
    !MP_CONCILIACAO_SCHEDULER_ENABLED ||
    mpConciliacaoEmExecucao
  ) {
    return;
  }

  if (!process.env.MP_ACCESS_TOKEN) {
    console.warn(
      "[mp-conciliacao] Token nao configurado."
    );
    return;
  }

  mpConciliacaoEmExecucao = true;

  try {
    const pagamentos =
      await prismaBilling.pagamento.findMany({
        where: {
          provider: "MERCADOPAGO",
          status: "PENDENTE",
        },
        orderBy: {
          criadoEm: "asc",
        },
        take: 20,
      });

    for (const pagamento of pagamentos) {
      const referencia =
        pagamento.providerRef ?? "";

      // Preferencias nao sao IDs de pagamento.
      if (!/^\d+$/.test(referencia)) {
        continue;
      }

      try {
        const retorno =
          await consultarPagamentoMercadoPago(
            referencia
          );

        const resultado =
          classificarConciliacaoMercadoPago(
            {
              id: pagamento.id,
              provider: pagamento.provider ?? "",
              providerRef: pagamento.providerRef,
              valor: pagamento.valor,
              moeda: pagamento.moeda,
              status: pagamento.status,
            },
            retorno
          );

        console.log(
          "[mp-conciliacao]",
          {
            pagamentoId: pagamento.id,
            decisao: resultado.acao,
            motivo: resultado.motivo,
          }
        );

        // SOMENTE DIAGNOSTICO.
        // Nao aprova nem cancela neste scheduler.
      } catch (error) {
        console.error(
          "[mp-conciliacao] Falha na consulta:",
          pagamento.id,
          error
        );
      }
    }
  } catch (error) {
    console.error(
      "[mp-conciliacao] Erro geral:",
      error
    );
  } finally {
    mpConciliacaoEmExecucao = false;
  }
}

if (MP_CONCILIACAO_SCHEDULER_ENABLED) {
  console.log(
    "[mp-conciliacao] Scheduler de leitura ativado."
  );

  cron.schedule("*/15 * * * *", () => {
    void revisarPagamentosMercadoPago();
  });
} else {
  console.log(
    "[mp-conciliacao] Scheduler desativado."
  );
}