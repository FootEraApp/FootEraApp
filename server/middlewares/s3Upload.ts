import { Request } from "express";
import multer from "multer";
import multerS3 from "multer-s3";
import { S3Client, DeleteObjectCommand } from "@aws-sdk/client-s3";

const s3 = new S3Client({
  region: process.env.AWS_REGION || "us-east-1",
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
  },
});

export const uploadToS3 = multer({
  storage: multerS3({
    s3: s3,
    bucket: process.env.AWS_S3_BUCKET!,
    contentType: multerS3.AUTO_CONTENT_TYPE,
    key: (req: Request, file: Express.Multer.File, cb: any) => {
      const isVideo = file.mimetype?.startsWith("video");
      const ext = file.originalname 
        ? file.originalname.substring(file.originalname.lastIndexOf('.')) 
        : (isVideo ? ".mp4" : ".png");
      
      const timestamp = Date.now();
      const isMetodologia = req.originalUrl.includes("metodologias");
      const isExercicio = req.originalUrl.includes("exercicios");

      if (isMetodologia) {
        const subPasta = isVideo ? "videos" : "capas";
        return cb(null, `metodologias/${subPasta}/${timestamp}${ext}`);
      }

      if (isExercicio) {
        return cb(null, `exercicios/videos/${timestamp}${ext}`);
      }

      const body = req.body || {};
      const texto = (body.descricao && body.descricao.length ? body.descricao : body.conteudo) || "";
      const isCard = /Meu Card FOOTERA/i.test(texto);      
      const subPastaGeral = isVideo ? "videos" : isCard ? "cards" : "posts";
      const fileName = `${timestamp}${!isVideo && isCard ? "-card" : ""}${ext}`;
      
      cb(null, `${subPastaGeral}/${fileName}`);
    },
  }),
});

function obterChaveMidiaS3(
  fileUrl: string
): string | null {
  const bucket =
    process.env.AWS_S3_BUCKET?.trim();

  const region =
    process.env.AWS_REGION?.trim() ||
    "us-east-1";

  if (!bucket) {
    return null;
  }

  try {
    const url = new URL(fileUrl);

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }

    const endpoints = [
      "s3.amazonaws.com",
      `s3.${region}.amazonaws.com`,
      `s3-${region}.amazonaws.com`,
    ];

    const host = url.hostname;

    let rawKey: string;

    if (
      endpoints.some(
        (endpoint) =>
          host === `${bucket}.${endpoint}`
      )
    ) {
      rawKey = url.pathname.slice(1);
    } else if (
      endpoints.includes(host) &&
      url.pathname.startsWith(`/${bucket}/`)
    ) {
      rawKey = url.pathname.slice(
        bucket.length + 2
      );
    } else {
      return null;
    }

    const key = decodeURIComponent(rawKey);

    const chaveMidiaPermitida =
      /^(?:metodologias\/(?:videos|capas)|exercicios\/videos|videos|cards|posts|midias|posters)\/[^/\\\u0000-\u001f]+$/
        .test(key);

    return chaveMidiaPermitida
      ? key
      : null;
  } catch {
    return null;
  }
}

export const deleteFromS3 = async (
  fileUrl: string
): Promise<void> => {
  try {
    const bucket =
      process.env.AWS_S3_BUCKET?.trim();

    if (!bucket) {
      console.error(
        "[s3Upload] Bucket S3 não configurado."
      );

      return;
    }

    const key = obterChaveMidiaS3(fileUrl);

    if (!key) {
      console.warn(
        "[s3Upload] Exclusão recusada: URL ou prefixo não permitido."
      );

      return;
    }

    const command =
      new DeleteObjectCommand({
        Bucket: bucket,
        Key: key,
      });

    await s3.send(command);

    console.log(
      `Arquivo removido do S3: ${key}`
    );
  } catch (error) {
    console.error(
      "Erro ao deletar arquivo do S3:",
      error
    );
  }
};