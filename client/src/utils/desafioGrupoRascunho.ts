// client/src/utils/desafioGrupoRascunho.ts

const DB_NAME = "footera-media";
const DB_VERSION = 1;
const STORE_NAME = "desafio-videos";

interface VideoRascunho {
  arquivo: File;
  salvoEm: number;
}

function chaveVideo(
  usuarioId: string,
  desafioEmGrupoId: string
): string {
  return `desafio-grupo:${usuarioId}:${desafioEmGrupoId}`;
}

export function chaveObservacaoDesafioGrupo(
  usuarioId: string,
  desafioEmGrupoId: string
): string {
  return (
    `footera:desafioGrupo:rascunho:` +
    `${usuarioId}:${desafioEmGrupoId}`
  );
}

function abrirBanco(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(
        new Error("IndexedDB indisponível neste navegador.")
      );
      return;
    }

    const request = indexedDB.open(
      DB_NAME,
      DB_VERSION
    );

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(
        request.error ??
        new Error("Erro ao abrir armazenamento.")
      );
    };
  });
}

export async function salvarVideoRascunho(
  usuarioId: string,
  desafioEmGrupoId: string,
  arquivo: File
): Promise<void> {
  const db = await abrirBanco();

  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        STORE_NAME,
        "readwrite"
      );

      const store = tx.objectStore(STORE_NAME);

      const dados: VideoRascunho = {
        arquivo,
        salvoEm: Date.now(),
      };

      store.put(
        dados,
        chaveVideo(usuarioId, desafioEmGrupoId)
      );

      tx.oncomplete = () => resolve();

      tx.onerror = () => {
        reject(
          tx.error ??
          new Error("Erro ao salvar vídeo.")
        );
      };

      tx.onabort = () => {
        reject(
          tx.error ??
          new Error("Salvamento cancelado.")
        );
      };
    });
  } finally {
    db.close();
  }
}

export async function recuperarVideoRascunho(
  usuarioId: string,
  desafioEmGrupoId: string
): Promise<File | null> {
  const db = await abrirBanco();

  try {
    return await new Promise<File | null>(
      (resolve, reject) => {
        const tx = db.transaction(
          STORE_NAME,
          "readonly"
        );

        const store = tx.objectStore(STORE_NAME);

        const request = store.get(
          chaveVideo(usuarioId, desafioEmGrupoId)
        );

        request.onsuccess = () => {
          const dados =
            request.result as VideoRascunho | undefined;

          const arquivo = dados?.arquivo;

          resolve(
            arquivo instanceof File ? arquivo : null
          );
        };

        request.onerror = () => {
          reject(
            request.error ??
            new Error("Erro ao recuperar vídeo.")
          );
        };
      }
    );
  } finally {
    db.close();
  }
}

export async function removerVideoRascunho(
  usuarioId: string,
  desafioEmGrupoId: string
): Promise<void> {
  const db = await abrirBanco();

  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        STORE_NAME,
        "readwrite"
      );

      tx.objectStore(STORE_NAME).delete(
        chaveVideo(usuarioId, desafioEmGrupoId)
      );

      tx.oncomplete = () => resolve();

      tx.onerror = () => {
        reject(
          tx.error ??
          new Error("Erro ao remover vídeo.")
        );
      };

      tx.onabort = () => {
        reject(
          tx.error ??
          new Error("Remoção cancelada.")
        );
      };
    });
  } finally {
    db.close();
  }
}