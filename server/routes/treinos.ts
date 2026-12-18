// server/routes/treinos
import { Router } from "express";
import { authenticateToken } from "server/middlewares/auth.js";
import {
  treinosDisponiveis,
  listarTodosTreinosProgramados,
  obterTreinoProgramadoPorId,
  agendarTreino,
  excluirTreinoAgendado,
  getTreinosAgendados,
  concluirTreino,
  restaurarTreinos,
  getExercicios,
  getPontuacoes,
  getEscalaPorElencoId,
  getEscalaPorDono,
  listarElencos,
  criarElenco,
  atualizarElenco,
  atletasVinculados,
  listarSubmissoesParaValidacao,
  validarSubmissaoTreino,
  listarMinhasSubmissoesTreino,
  statusDesafiosSemanais,
  getTreinoStatus,
  agendarRotinaMensal,
  expirarTreinosVencidos,
  iniciarTreinoAgendado,
  finalizarTreinoAgendado,
  atualizarAgendamento,
  agendarTreinoLote,
  agendarTreinoPessoal,
  salvarTreinoNaBiblioteca,
  getCalendarioTreinos,
  relacaoStatus,
  getTreinosProgramadosStats,
  realizadosCount,
  treinosPublicosProfessoresParceiros,
  listarAlunosTreinoAgendadoTurma,
  listarExerciciosPersonalizados,
  atualizarExercicioPersonalizado,
  deletarExercicioPersonalizado,
  getMeusExercicios,
  iniciarTreinoViaMetodologia,
  salvarVideosExecucaoTreino,
  uploadExecucaoVideoTreino,
  listarSessoesTreino,
  listarFavoritosTreinos,
  alternarFavoritoTreino,
  removerFavoritoTreino,
  iniciarTreinoPublico,
  obterLimiteDiarioTreinos,
  pausarTreinoAgendado,
  retomarTreinoAgendado,
  consultarTempoTreinoAgendado,
  consultarExecucaoMetodologia,
  consultarProgressoExerciciosTreino,
  atualizarProgressoExercicioTreino,
  listarExecucoesEmAndamento,
} from "server/controllers/treinosController.js";
import { criarAvaliacaoTreino } from "../controllers/avaliacoesTreinoController.js";
import { requireElencoOwner } from "server/middlewares/membership.js";
import { requireCapability, requireOrgSeat } from "server/middlewares/guards.js";
import { uploadToS3 } from "server/middlewares/s3Upload.js";
import { listarMinhaBiblioteca, removerDaMinhaBiblioteca } from "../controllers/treinosBibliotecaController.js";
import {
  createTreinoProgramado as criarTreinoProgramadoCompat,
  updateTreino as atualizarTreinoProgramadoCompat,
  deleteTreino as deletarTreinoProgramadoCompat,
} from "../controllers/treinosProgramadosController.js";
import {
  requireAdminOrTreinoOwner,
} from "../middlewares/treinoProgramadoGuards.js";

const router = Router();
router.use(authenticateToken);

router.get(
  "/limite-diario",
  obterLimiteDiarioTreinos
);
router.get("/sessoes", listarSessoesTreino);
router.get("/relacao-treino/status", relacaoStatus);
router.get("/elencos/:id/escala", requireElencoOwner, getEscalaPorElencoId);
router.get("/elencos/escala-por-dono", getEscalaPorDono);
router.get("/elencos", listarElencos);
router.get("/realizados-count", realizadosCount);
router.post(
  "/elencos",
  requireOrgSeat(req => (req.body?.escolinhaId as string) || (req.body?.clubeId as string)),
  criarElenco
);
router.put("/elencos/:id", requireElencoOwner, atualizarElenco);
router.post(
  "/upload-execucao-video",
  uploadToS3.single("file"),
  uploadExecucaoVideoTreino
);

router.post(
  "/agendados/:id/videos-execucao",
  salvarVideosExecucaoTreino
);
router.post(
  "/agendados/:id/iniciar",
  iniciarTreinoAgendado
);
router.delete("/agendados/:id", excluirTreinoAgendado);
router.post("/agendados/:id/complete", concluirTreino);
router.get(
  "/agendados/em-andamento",
  listarExecucoesEmAndamento
);
router.get("/agendados", getTreinosAgendados);

router.put("/agendados/:id", atualizarAgendamento);

router.post("/agendados",
  requireCapability("agendamento:pessoal"),
  agendarTreino
);
router.post(
  "/programados/:id/iniciar-publico",
  iniciarTreinoPublico
);
router.get(
  "/programados/stats",
  authenticateToken,
  getTreinosProgramadosStats
);
router.get("/programados/:id", obterTreinoProgramadoPorId);
router.put(
  "/programados/:id",
  requireAdminOrTreinoOwner,
  atualizarTreinoProgramadoCompat
);
router.get(
  "/programados/:id/execucao-metodologia",
  consultarExecucaoMetodologia
);
router.post("/programados/:id/iniciar-via-metodologia", iniciarTreinoViaMetodologia);
router.delete(
  "/programados/:id",
  requireAdminOrTreinoOwner,
  deletarTreinoProgramadoCompat
);
router.get("/programados", listarTodosTreinosProgramados);
router.post(
  "/agendar-lote",
  requireCapability("agendamento:lote"),
  agendarTreinoLote
);
router.get("/favoritos", listarFavoritosTreinos);
router.post("/favoritos/toggle", alternarFavoritoTreino);
router.delete("/favoritos/:id", removerFavoritoTreino);
router.get("/alunos", authenticateToken, listarAlunosTreinoAgendadoTurma);
router.get("/calendario", getCalendarioTreinos);
router.post("/expirar-vencidos", expirarTreinosVencidos);
router.get("/minhas-submissoes", listarMinhasSubmissoesTreino);
router.post("/submissoes/:id/validar", validarSubmissaoTreino);
router.get("/submissoes", listarSubmissoesParaValidacao);
router.post("/:id/start", iniciarTreinoAgendado);
router.post("/:id/finish", finalizarTreinoAgendado);
router.post("/:id/pausar", pausarTreinoAgendado);
router.post("/:id/retomar", retomarTreinoAgendado);
router.get("/:id/tempo", consultarTempoTreinoAgendado);
router.get("/:treinoId/status", getTreinoStatus);
router.get("/disponiveis", treinosDisponiveis);
router.get("/publicos-professores-parceiros", treinosPublicosProfessoresParceiros);
router.get("/atletas-vinculados", atletasVinculados);
router.post("/restaurar", restaurarTreinos);
router.get(
  "/:id/exercicios/progresso",
  consultarProgressoExerciciosTreino
);
router.patch(
  "/:id/exercicios/progresso",
  atualizarProgressoExercicioTreino
);
router.patch("/exercicios/personalizados/:id", atualizarExercicioPersonalizado);
router.delete("/exercicios/personalizados/:id", deletarExercicioPersonalizado);
router.get("/exercicios/personalizados", listarExerciciosPersonalizados);
router.get("/exercicios/meus", getMeusExercicios);
router.get("/exercicios", getExercicios);
router.get("/pontuacoes", getPontuacoes);
router.get("/desafios-semanais", statusDesafiosSemanais);
router.post(
  "/rotina/agendar",
  agendarRotinaMensal
);
router.post("/avaliacoes", authenticateToken, criarAvaliacaoTreino);
router.post(
  "/org/:orgId/rotina/agendar",
  requireOrgSeat(req => (req.params?.orgId as string) || (req.body?.escolinhaId as string) || (req.body?.clubeId as string)),
  requireCapability("agendamento:lote"),
  agendarRotinaMensal
);
router.post(
  "/agendar-pessoal",
  requireCapability("agendamento:pessoal"),
  agendarTreinoPessoal
);
router.post(
  "/biblioteca",
  salvarTreinoNaBiblioteca
);
router.get(
  "/biblioteca",
  listarMinhaBiblioteca
);
router.delete(
  "/biblioteca/:treinoProgramadoId",
  removerDaMinhaBiblioteca
);
router.post(
  "/",
  requireAdminOrTreinoOwner,
  criarTreinoProgramadoCompat
);
router.get("/", listarTodosTreinosProgramados);

export default router;