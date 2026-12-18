// server/routes/aulasAoVivoRoutes
import { Router } from "express";
import {
  getAulaAoVivo,
  getBroadcastConfig,
  iniciarAulaAoVivo,
  finalizarAulaAoVivo,
  cancelarAulaAoVivo,
  listarMensagensAulaAoVivo,
  enviarMensagemAulaAoVivo,
  deletarMensagemAulaAoVivo,
  listarMinhasAulasAoVivo,
  atualizarAulaAoVivoAvulsa,
  deletarAulaAoVivoAvulsa,
  criarAulaAoVivoAvulsa,
  sincronizarReplayAulaAoVivo,
  registrarPresencaAulaAoVivo,
  sairPresencaAulaAoVivo,
  listarReplaysPublicosPorContexto,
  listarAulasPublicasPorContexto,
} from "../controllers/aulasAoVivoController.js";
import { authenticateToken } from "../middlewares/auth.js";
import {
  renovarSessaoLive,
  encerrarSessaoLive,
} from "../controllers/liveTransmissaoController.js";
import {
  cancelarMinhaInscricaoLive,
} from "../controllers/eventoDesinscricaoController.js";
import {
  responderMeuConviteLive,
} from "../controllers/liveConviteController.js";

const router = Router();

router.get(
  "/replays/contexto",
  listarReplaysPublicosPorContexto
);

router.get(
  "/publicas/contexto",
  listarAulasPublicasPorContexto
);

router.use(authenticateToken);

router.get("/minhas", listarMinhasAulasAoVivo);
router.post("/:id/broadcast-config", getBroadcastConfig);
router.post(
  "/:id/sessao/renovar",
  renovarSessaoLive,
);
router.post(
  "/:id/sessao/encerrar",
  encerrarSessaoLive,
);
router.post("/:id/iniciar", iniciarAulaAoVivo);
router.post("/:id/finalizar", finalizarAulaAoVivo);
router.post("/:id/cancelar", cancelarAulaAoVivo);
router.post(
  "/:id/desinscrever",
  cancelarMinhaInscricaoLive
);
router.post(
  "/:id/convite/responder",
  responderMeuConviteLive
);
router.post(
  "/:id/replay/sincronizar",
  sincronizarReplayAulaAoVivo
);
router.post(
  "/:id/sincronizar-replay",
  sincronizarReplayAulaAoVivo
);
router.patch("/:id/mensagens/:mensagemId/deletar", deletarMensagemAulaAoVivo);
router.get("/:id/mensagens", listarMensagensAulaAoVivo);
router.post("/:id/mensagens", enviarMensagemAulaAoVivo);
router.post("/:id/presenca/sair", sairPresencaAulaAoVivo);
router.post("/:id/presenca", registrarPresencaAulaAoVivo);
router.get("/:id", getAulaAoVivo);
router.put("/:id", atualizarAulaAoVivoAvulsa);
router.delete("/:id", deletarAulaAoVivoAvulsa);
router.post("/", criarAulaAoVivoAvulsa);

export default router;