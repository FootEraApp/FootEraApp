import {
  Router,
} from "express";
import {
  getSalaCopaPublica,
  inscreverSalaCopa,
  comprarSalaCopa,
  getAulaEventoPublica,
  inscreverAulaEvento,
  comprarAulaEvento,
  listarMinhasAulasLearning,
  consultarProgressoVideoAula,
  salvarProgressoVideoAula,
  registrarReproducaoReplay,
  listarReplaysEmAndamento,
  obterPlaybackLivePrivado,
  renovarPlaybackLivePrivado,
  obterArquivoReplayPrivado,
  listarPartesReplayPrivado,
} from "../controllers/learningEventosController.js";
import {
  authenticateToken,
  optionalAuthenticateToken,
} from "../middlewares/auth.js";

const router =
  Router();

router.get(
  "/minhas-aulas",
  authenticateToken,
  listarMinhasAulasLearning
);

router.get(
  "/replays/em-andamento",
  authenticateToken,
  listarReplaysEmAndamento
);

router.get(
  "/aulas/:aulaId/progresso-video",
  authenticateToken,
  consultarProgressoVideoAula
);

router.patch(
  "/aulas/:aulaId/progresso-video",
  authenticateToken,
  salvarProgressoVideoAula
);

router.post(
  "/aulas/:aulaId/reproducao",
  authenticateToken,
  registrarReproducaoReplay
);

router.post(
  "/aulas/:aulaId/playback/renovar",
  authenticateToken,
  renovarPlaybackLivePrivado,
);

router.post(
  "/aulas/:aulaId/playback",
  authenticateToken,
  obterPlaybackLivePrivado,
);

router.get(
  "/aulas/:aulaId/replay/partes/:parteId/arquivo",
  authenticateToken,
  obterArquivoReplayPrivado,
);

router.post(
  "/aulas/:aulaId/inscrever",
  optionalAuthenticateToken,
  inscreverAulaEvento
);

router.post(
  "/aulas/:aulaId/comprar",
  authenticateToken,
  comprarAulaEvento
);

router.get(
  "/aulas/:aulaId/replay/partes",
  authenticateToken,
  listarPartesReplayPrivado,
);

router.get(
  "/aulas/:aulaId",
  optionalAuthenticateToken,
  getAulaEventoPublica
);

router.get(
  "/sala-copa",
  optionalAuthenticateToken,
  getSalaCopaPublica
);

router.post(
  "/sala-copa/inscrever",
  optionalAuthenticateToken,
  inscreverSalaCopa
);

router.post(
  "/sala-copa/comprar",
  authenticateToken,
  comprarSalaCopa
);

export default router;