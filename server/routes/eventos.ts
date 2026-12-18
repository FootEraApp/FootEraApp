import { Router } from "express";
import * as ctrl from "../controllers/eventosController.js";
import { authenticateToken, optionalAuthenticateToken } from "../middlewares/auth.js";
import { criarEventoNoContextoAtivo, listarEventosDoContextoAtivo, obterEventoNoContextoAtivo, atualizarEventoNoContextoAtivo, cancelarEventoNoContextoAtivo, arquivarEventoNoContextoAtivo } from "../controllers/eventosContextoController.js";
import { getConvocacaoEvento, upsertConvocacaoEvento } from "../controllers/eventoConvocacaoController.js";
import {
  cancelarMinhaInscricaoEvento,
} from "../controllers/eventoDesinscricaoController.js";
import {
  responderMinhaConvocacao,
  listarMinhasConvocacoesEvento,
} from "../controllers/eventoConvocacaoController.js";

const r = Router();

r.get("/minha-agenda", authenticateToken, ctrl.minhaAgenda);
r.get("/atleta", authenticateToken, ctrl.eventosDoAtleta);
r.put(
  "/contexto/:eventoId",
  authenticateToken,
  atualizarEventoNoContextoAtivo
);
r.post(
  "/contexto/:eventoId/cancelar",
  authenticateToken,
  cancelarEventoNoContextoAtivo
);
r.post(
  "/contexto/:eventoId/arquivar",
  authenticateToken,
  arquivarEventoNoContextoAtivo
);
r.get("/contexto", authenticateToken, listarEventosDoContextoAtivo);
r.get(
  "/contexto/:eventoId",
  authenticateToken,
  obterEventoNoContextoAtivo
);
r.post("/contexto", authenticateToken, criarEventoNoContextoAtivo);
r.get("/creator/me", authenticateToken, ctrl.listarMeusEventosCreator);
r.post("/creator", authenticateToken, ctrl.criarEventoCreator);
r.get("/creator/:id", authenticateToken, ctrl.getEventoCreatorById);
r.put("/creator/:id", authenticateToken, ctrl.atualizarEventoCreator);
r.delete("/creator/:id", authenticateToken, ctrl.deletarEventoCreator);
r.get("/clubes/:clubeId", ctrl.listarDoClube);
r.get("/escolas/:escolinhaId", ctrl.listarDaEscolinha);
r.post("/clubes/:clubeId", authenticateToken, ctrl.ehDonoDoClubeOuAdmin, ctrl.criar);
r.post("/escolas/:escolinhaId", authenticateToken, ctrl.ehDonoDaEscolinhaOuAdmin, ctrl.criar);
r.put("/clubes/:clubeId/:eventoId", authenticateToken, ctrl.ehDonoDoClubeOuAdmin, ctrl.atualizarEventoOrganizacao);
r.patch("/clubes/:clubeId/:eventoId", authenticateToken, ctrl.ehDonoDoClubeOuAdmin, ctrl.atualizarEventoOrganizacao);
r.post("/clubes/:clubeId/:eventoId/cancelar", authenticateToken, ctrl.ehDonoDoClubeOuAdmin, ctrl.cancelarEventoOrganizacao);
r.put("/escolas/:escolinhaId/:eventoId", authenticateToken, ctrl.ehDonoDaEscolinhaOuAdmin, ctrl.atualizarEventoOrganizacao);
r.patch("/escolas/:escolinhaId/:eventoId", authenticateToken, ctrl.ehDonoDaEscolinhaOuAdmin, ctrl.atualizarEventoOrganizacao);
r.post("/escolas/:escolinhaId/:eventoId/cancelar", authenticateToken, ctrl.ehDonoDaEscolinhaOuAdmin, ctrl.cancelarEventoOrganizacao);
r.get(
  "/:eventoId/minhas-convocacoes",
  authenticateToken,
  listarMinhasConvocacoesEvento
);
r.post(
  "/:eventoId/convocacoes/:turmaId/responder",
  authenticateToken,
  responderMinhaConvocacao
);
r.get("/:eventoId/convocacao", authenticateToken, getConvocacaoEvento);
r.put("/:eventoId/convocacao", authenticateToken, upsertConvocacaoEvento);
r.post("/:id/participar", authenticateToken, ctrl.participarEvento);
r.post(
  "/:id/desinscrever",
  authenticateToken,
  cancelarMinhaInscricaoEvento
);
r.get("/:id", optionalAuthenticateToken, ctrl.obter);
r.get("/", optionalAuthenticateToken, ctrl.listarPublicos);

export default r;