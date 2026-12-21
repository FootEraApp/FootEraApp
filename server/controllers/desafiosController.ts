import { Request, Response } from "express";
import { prisma } from "../prisma.js";



export const getDesafioById = async (req: Request, res: Response) => {
  const { id } = req.params;

  try {
    const desafio = await prisma.desafioOficial.findUnique({
      where: { id }
    });

    if (!desafio) {
      return res.status(404).json({ message: "Desafio não encontrado." });
    }

    res.json(desafio);
  } catch (error) {
    console.error("Erro ao buscar desafio:", error);
    res.status(500).json({ message: "Erro interno do servidor." });
  }
};