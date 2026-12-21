import express from "express";
import { authenticateToken } from "../middlewares/auth.js";
import { listarMensagensGrupo, enviarMensagemGrupo, } from "../controllers/mensagensController.js";
import {
  assignDesafioAoGrupo,
  submeterDesafioGrupo,
  getDesafioEmGrupo,
  invalidarSubmissaoDesafioGrupo,
  revalidarSubmissaoDesafioGrupo,
} from "../controllers/desafioGrupoController.js";
import {
  criarGrupo,
  listarMeusGrupos,
  detalharGrupo,
  adicionarMembrosGrupo,
  removerMembroGrupo,
  sairDoGrupo,
  listarUsuariosAdicionaveisNoGrupo,
  alterarTipoMembroGrupo,
  deletarGrupo,
} from "../controllers/gruposController.js";

const router = express.Router();

router.patch(
  "/desafios-grupo/submissoes/:submissaoId/invalidar",
  authenticateToken,
  invalidarSubmissaoDesafioGrupo
);
router.patch(
  "/desafios-grupo/submissoes/:submissaoId/revalidar",
  authenticateToken,
  revalidarSubmissaoDesafioGrupo
);
router.post("/desafios-grupo/:desafioEmGrupoId/submissoes", authenticateToken, submeterDesafioGrupo);
router.get("/me", authenticateToken, listarMeusGrupos);
router.get("/:grupoId/usuarios-adicionaveis", authenticateToken, listarUsuariosAdicionaveisNoGrupo);
router.patch("/:grupoId/membros/:membroId/tipo", authenticateToken, alterarTipoMembroGrupo);
router.post("/:grupoId/membros", authenticateToken, adicionarMembrosGrupo);
router.delete("/:grupoId/membros/:membroId", authenticateToken, removerMembroGrupo);
router.post("/:grupoId/sair", authenticateToken, sairDoGrupo);
router.post("/:grupoId/desafios/assign", authenticateToken, assignDesafioAoGrupo);
router.get("/desafios-grupo/:id", authenticateToken, getDesafioEmGrupo);
router.post("/desafios/submissoes-grupo", authenticateToken, submeterDesafioGrupo);
router.get("/:grupoId/mensagens", authenticateToken, listarMensagensGrupo);
router.post("/:grupoId/mensagens", authenticateToken, enviarMensagemGrupo);
router.get("/:grupoId", authenticateToken, detalharGrupo);
router.delete("/:grupoId", authenticateToken, deletarGrupo);
router.post("/", authenticateToken, criarGrupo);

export default router;