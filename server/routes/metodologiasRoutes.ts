import { Router } from "express";
import { authenticateToken, optionalAuthenticateToken } from "../middlewares/auth.js";
import {
  listMinhasMetodologiasAssinadas,
  listMinhasMetodologiasCriadas,
  listMetodologiasVisiveis,
  assinarMetodologia,
  createMetodologia,
  updateMetodologia,
  deleteMetodologia,
  createMetodologiaItens,
  deleteMetodologiaItens,
  getMetodologiaDetalhe,
  getMetodologiaById,
  listMetodologias,
  criarAvaliacaoMetodologia,
  concluirItemMetodologia,
  createMetodologiaEstruturas,
  updateMetodologiaEstrutura,
  deleteMetodologiaEstrutura,
  createMetodologiaEstruturaItens,
  deleteMetodologiaEstruturaItens,
  concluirEstruturaItemMetodologia,
  createMetodologiaCompleta,
  createMetodologiaAvulsaCompleta,
  createMetodologiaAvulsa,
  getMetodologiaAvulsaById,
  updateMetodologiaAvulsa,
  deleteMetodologiaAvulsa,
  migrarMetodologiaAvulsaParaLearning,
  migrarMetodologiaParaAvulsa,
  deleteMetodologiaAvulsaEstruturaItens,
  criarSubmissaoMetodologiaItem,
  listEventosAoVivoVisiveis,
  listarFavoritosLearning,
  alternarFavoritoLearning,
  removerFavoritoLearning,
  consultarProgressoVideoMetodologia,
  salvarProgressoVideoMetodologia,
  registrarReproducaoVideoMetodologia,
} from "../controllers/metodologiasController.js";
import { uploadMetodologiaS3 } from "../controllers/metodologiasUploadController.js";
import { uploadToS3 } from "../middlewares/s3Upload.js";
import {
  requireMetodologiaCreateAccess,
  requireMetodologiaOwnership,
} from "../middlewares/requireMetodologiaCreator.js";

const router = Router();

router.post(
  "/upload-s3",
  authenticateToken,
  uploadToS3.single("file"),
  uploadMetodologiaS3
);

router.get("/minhas", authenticateToken, listMinhasMetodologiasAssinadas);
router.get("/criadas", authenticateToken, listMinhasMetodologiasCriadas);
router.get("/assinadas", authenticateToken, listMinhasMetodologiasAssinadas);
router.get(
  "/visiveis",
  optionalAuthenticateToken,
  listMetodologiasVisiveis
);

router.get(
  "/eventos-ao-vivo/visiveis",
  optionalAuthenticateToken,
  listEventosAoVivoVisiveis
);
router.post("/avaliacoes", authenticateToken, criarAvaliacaoMetodologia);
router.get("/favoritos", authenticateToken, listarFavoritosLearning);
router.post("/favoritos/toggle", authenticateToken, alternarFavoritoLearning);
router.delete("/favoritos/:tipo/:id", authenticateToken, removerFavoritoLearning);

router.post(
  "/completa",
  authenticateToken,
  requireMetodologiaCreateAccess,
  createMetodologiaCompleta
);

router.post(
  "/metodologias-avulsas/completa",
  authenticateToken,
  requireMetodologiaCreateAccess,
  createMetodologiaAvulsaCompleta
);
router.delete(
  "/metodologias-avulsas/:metodologiaAvulsaId/estruturas/:estruturaId/itens",
  authenticateToken,
  deleteMetodologiaAvulsaEstruturaItens
);
router.post(
  "/metodologias-avulsas",
  authenticateToken,
  requireMetodologiaCreateAccess,
  createMetodologiaAvulsa
);
router.get("/metodologias-avulsas/:id", optionalAuthenticateToken, getMetodologiaAvulsaById);
router.put(
  "/metodologias-avulsas/:id",
  authenticateToken,
  updateMetodologiaAvulsa
);
router.delete(
  "/metodologias-avulsas/:id",
  authenticateToken,
  deleteMetodologiaAvulsa
);

router.post(
  "/metodologias-avulsas/:id/concluir-item",
  authenticateToken,
  concluirItemMetodologia
);

router.get(
  "/:id/videos/:itemId/progresso",
  authenticateToken,
  consultarProgressoVideoMetodologia
);

router.patch(
  "/:id/videos/:itemId/progresso",
  authenticateToken,
  salvarProgressoVideoMetodologia
);

router.post(
  "/:id/videos/:itemId/reproducao",
  authenticateToken,
  registrarReproducaoVideoMetodologia
);

router.post(
  "/:id/concluir-item",
  authenticateToken,
  concluirItemMetodologia
);
router.post(
  "/:metodologiaId/itens",
  authenticateToken,
  requireMetodologiaOwnership,
  createMetodologiaItens
);
router.delete(
  "/:metodologiaId/itens",
  authenticateToken,
  requireMetodologiaOwnership,
  deleteMetodologiaItens
);
router.post("/:metodologiaId/estruturas", authenticateToken, requireMetodologiaOwnership, createMetodologiaEstruturas);
router.put("/:metodologiaId/estruturas/:estruturaId", authenticateToken, requireMetodologiaOwnership, updateMetodologiaEstrutura);
router.delete("/:metodologiaId/estruturas/:estruturaId", authenticateToken, requireMetodologiaOwnership, deleteMetodologiaEstrutura);
router.post("/:metodologiaId/estruturas/:estruturaId/itens", authenticateToken, requireMetodologiaOwnership, createMetodologiaEstruturaItens);
router.delete("/:metodologiaId/estruturas/:estruturaId/itens", authenticateToken, requireMetodologiaOwnership, deleteMetodologiaEstruturaItens);
router.post(
  "/:id/estruturas/:estruturaId/submissoes",
  authenticateToken,
  uploadToS3.single("file"),
  criarSubmissaoMetodologiaItem
);

router.post(
  "/metodologias-avulsas/:id/estruturas/:estruturaId/submissoes",
  authenticateToken,
  uploadToS3.single("file"),
  criarSubmissaoMetodologiaItem
);

router.post(
  "/metodologias-avulsas/:id/estruturas/:estruturaId/concluir-item",
  authenticateToken,
  concluirEstruturaItemMetodologia
);
router.post(
  "/:id/estruturas/:estruturaId/concluir-item",
  authenticateToken,
  concluirEstruturaItemMetodologia
);
router.post(
  "/:id/migrar-para-avulsa",
  authenticateToken,
  migrarMetodologiaParaAvulsa
);

router.post(
  "/metodologias-avulsas/:id/migrar-para-learning",
  authenticateToken,
  migrarMetodologiaAvulsaParaLearning
);

router.get("/:id/detalhe", optionalAuthenticateToken, getMetodologiaDetalhe);
router.post("/:id/assinar", authenticateToken, assinarMetodologia);
router.get("/:id", authenticateToken, getMetodologiaById);
router.put("/:id", authenticateToken, requireMetodologiaOwnership, updateMetodologia);
router.delete("/:id", authenticateToken, requireMetodologiaOwnership, deleteMetodologia);
router.get("/", authenticateToken, listMetodologias);
router.post("/", authenticateToken, requireMetodologiaCreateAccess, createMetodologia);

export default router;