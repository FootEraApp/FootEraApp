import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

const serverRoot = process.cwd();
const projectRoot = path.resolve(serverRoot, "..");

const zipPath = path.resolve(
  process.env.FOOTERA_RELEASE_ZIP_PATH?.trim() ||
    path.join(
      projectRoot,
      "footera-server-release.zip"
    )
);

let stagingDir;

function falhar(mensagem) {
  throw new Error(mensagem);
}

function log(mensagem) {
  console.log(mensagem);
}

function origemExiste(relativo) {
  return fs.existsSync(
    path.join(serverRoot, relativo)
  );
}

function stagingExiste(relativo) {
  return fs.existsSync(
    path.join(stagingDir, relativo)
  );
}

function copiar(origemRelativa, destinoRelativo = origemRelativa) {
  const origem = path.join(serverRoot, origemRelativa);
  const destino = path.join(stagingDir, destinoRelativo);

  if (!fs.existsSync(origem)) {
    falhar(`Arquivo de origem ausente: ${origemRelativa}`);
  }

  fs.mkdirSync(path.dirname(destino), {
    recursive: true,
  });

  fs.cpSync(origem, destino, {
    recursive: true,
    force: true,
  });

  if (!fs.existsSync(destino)) {
    falhar(`Falha ao copiar: ${destinoRelativo}`);
  }

  log(`OK: ${destinoRelativo}`);
}

function validarStaging() {
  const obrigatorios = [
    "dist/index.js",
    "dist/controllers/chatAudioHttp.js",
    "dist/controllers/mensagensController.js",
    "dist/routes/mensagem.js",
    "dist/services/chatAudioStorage.js",
    "dist/services/chatAudioDuracaoService.js",
    "dist/services/chatAudioExclusaoService.js",
    "dist/services/chatAudioWorkerService.js",
    "dist/controllers/aulasAoVivoController.js",
    "dist/controllers/learningEventosController.js",
    "dist/controllers/eventosController.js",
    "dist/controllers/eventosContextoController.js",
    "dist/services/transacaoAutorizacaoService.js",
    "dist/controllers/eventoConvocacaoController.js",
    "dist/controllers/eventoDesinscricaoController.js",

    "dist/controllers/billingController.js",
    "dist/controllers/billingCancelamentoInscricaoController.js",
    "dist/controllers/adminBillingPendenciasController.js",

    "dist/routes/adminBilling.js",
    "dist/routes/billing.js",

    "dist/services/billingCancelamentoInscricaoBaseService.js",
    "dist/services/billingCancelamentoInscricaoService.js",
    "dist/services/billingCancelamentoInscricaoExecucaoService.js",
    "dist/services/billingCancelamentoInscricaoFinalizacaoQaService.js",

    "dist/services/billingCreatorVendaRecursoService.js",
    "dist/services/billingEstornoAdministrativoService.js",
    "dist/services/billingEstornoOperacionalService.js",

    "dist/services/eventoNotificacaoAlteracaoService.js",
    "dist/services/liveConvidadosService.js",
    "dist/services/notificationScheduler.js",
    "dist/services/liveTransmissaoSessaoService.js",
    "dist/services/liveTransmissaoScheduler.js",
    "dist/services/liveIvsProvisionamentoService.js",
    "dist/services/liveIvsProvisionamentoWorker.js",
    "dist/services/liveIvsReconciliacaoService.js",
    "dist/services/ivsRevogacaoService.js",
    "dist/services/livePlaybackTokenService.js",
    "dist/services/livePlaybackSessaoService.js",
    "dist/services/livePlaybackRevogacaoService.js",
    "dist/services/livePlaybackWorker.js",
    "dist/services/livePlaybackScheduler.js",
    "dist/services/liveReplayPartesService.js",
    "dist/services/liveReplayHlsService.js",
    "dist/services/liveReplayStorageService.js",
    "dist/services/liveReplayDescobertaService.js",
    "dist/services/liveReplayHistoricoService.js",
    "prisma/schema.prisma",
    "prisma/migrations",
    "package.json",
    "package-lock.json",
    "Procfile",
    ".platform",
  ];

  for (const item of obrigatorios) {
    if (!stagingExiste(item)) {
      falhar(`Arquivo ausente no staging: ${item}`);
    }
  }

  const migrations = fs
    .readdirSync(
      path.join(stagingDir, "prisma", "migrations"),
      { withFileTypes: true }
    )
    .filter((item) => item.isDirectory());

  if (migrations.length === 0) {
    falhar("Nenhuma migration no staging.");
  }

  const migrationsGrupo3 = [
    "20261124190000_evento_aula_ao_vivo_clube_escolinha",
    "20261126_add_arquivamento_eventos_lives",
    "20261130121144_add_vagas_link_live_avulsa",

    "20261204211500_add_billing_cancelamento_recurso",
    "20261207143500_add_billing_cancelamento_tentativa",
    "20261207180000_generalizar_billing_pendencia_recurso",

    "20261214170000_grupo3_live_transmissao",
    "20261214170100_grupo3_ivs_provisionamento",
    "20261214170200_grupo3_playback_replay",

    "20261215180000_add_billing_cancelamento_inscricao",
    "20261216100000_grupo3_creator_vendas_eventos_lives",
    "20261216110000_grupo3_resposta_convites_live",
    "20261217094814_add_cancelamento_inscricao_tentativa",
  ];

  for (const nome of migrationsGrupo3) {
    const arquivo = path.join(
      stagingDir,
      "prisma",
      "migrations",
      nome,
      "migration.sql"
    );

    if (!fs.existsSync(arquivo)) {
      falhar(
        `Migration do Grupo 3 ausente: ${nome}`
      );
    }

    log(`OK: Migration Grupo 3: ${nome}`);
  }

  log(`OK: ${migrations.length} diretórios de migrations`);
}

function criarZipLinuxCompativel() {
  const script = `
$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$origem = '${stagingDir.replace(/'/g, "''")}'
$destino = '${zipPath.replace(/'/g, "''")}'

$origem = [System.IO.Path]::GetFullPath($origem)

if (Test-Path -LiteralPath $destino) {
    Remove-Item -LiteralPath $destino -Force
}

$prefixo = $origem.TrimEnd([char]'\\', [char]'/') + [System.IO.Path]::DirectorySeparatorChar

$arquivos = @(
    Get-ChildItem -LiteralPath $origem -Recurse -File -Force
)

if ($arquivos.Count -eq 0) {
    throw "STAGING_VAZIO"
}

$arquivoZip = [System.IO.Compression.ZipFile]::Open(
    $destino,
    [System.IO.Compression.ZipArchiveMode]::Create
)

try {
    foreach ($arquivo in $arquivos) {
        if (
            ($arquivo.Attributes -band
             [System.IO.FileAttributes]::ReparsePoint) -ne 0
        ) {
            throw "LINK_SIMBOLICO_NAO_PERMITIDO: $($arquivo.FullName)"
        }

        $relativo = $arquivo.FullName.Substring(
            $prefixo.Length
        )

        # Caminho padronizado para Linux e Elastic Beanstalk.
        $relativo = $relativo.Replace('\\', '/')

        $entrada = $arquivoZip.CreateEntry(
            $relativo,
            [System.IO.Compression.CompressionLevel]::Optimal
        )

        $entradaStream = $entrada.Open()
        $origemStream = [System.IO.File]::OpenRead(
            $arquivo.FullName
        )

        try {
            $origemStream.CopyTo($entradaStream)
        }
        finally {
            $origemStream.Dispose()
            $entradaStream.Dispose()
        }
    }
}
finally {
    $arquivoZip.Dispose()
}

$zipLeitura = [System.IO.Compression.ZipFile]::OpenRead(
    $destino
)

try {
    $entradas = @(
        $zipLeitura.Entries | ForEach-Object {
            $_.FullName
        }
    )

    $obrigatorios = @(
        "dist/index.js",
        "prisma/schema.prisma",
        "package.json",
        "package-lock.json",
        "Procfile",
        "dist/services/chatAudioStorage.js",
        "dist/services/chatAudioWorkerService.js"
    )

    foreach ($item in $obrigatorios) {
        if ($entradas -cnotcontains $item) {
            throw "ZIP_INCOMPLETO: $item"
        }
    }

    $caminhosInvalidos = @(
        $entradas | Where-Object {
            $_.Contains('\\')
        }
    )

    if ($caminhosInvalidos.Count -gt 0) {
        throw "ZIP_CONTEM_CAMINHOS_WINDOWS"
    }

    Write-Host "ZIP_CONTEUDO_ESSENCIAL_OK"
    Write-Host "ZIP_CAMINHOS_LINUX_OK"
}
finally {
    $zipLeitura.Dispose()
}
`;

  const encoded = Buffer.from(
    script,
    "utf16le"
  ).toString("base64");

  const resultado = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      encoded,
    ],
    {
      cwd: projectRoot,
      stdio: "inherit",
    }
  );

  if (resultado.status !== 0) {
    falhar("Falha ao criar ZIP compatível com Linux.");
  }
}

function main() {
  log("\nPreparando ZIP para Elastic Beanstalk...");

  fs.mkdirSync(path.dirname(zipPath), {
    recursive: true,
  });

  log(`Destino do ZIP: ${zipPath}`);

  const obrigatoriosOrigem = [
    "dist",
    "prisma/schema.prisma",
    "prisma/migrations",
    "package.json",
    "package-lock.json",
    "Procfile",
    ".platform",
  ];

  for (const item of obrigatoriosOrigem) {
    if (!origemExiste(item)) {
      falhar(`Origem ausente: ${item}`);
    }
  }

  stagingDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "footera-eb-release-")
  );

  log(`Staging temporário: ${stagingDir}`);

  try {
    copiar("dist");

    // Não empacotar scripts administrativos,
    // testes e homologações locais.
    const scriptsCompilados = path.join(
      stagingDir,
      "dist",
      "scripts"
    );

    if (fs.existsSync(scriptsCompilados)) {
      fs.rmSync(scriptsCompilados, {
        recursive: true,
        force: true,
      });

      log(
        "OK: Scripts locais removidos do staging."
      );
    }

    copiar("prisma/schema.prisma");
    copiar("prisma/migrations");
    copiar("package.json");
    copiar("package-lock.json");
    copiar("Procfile");
    copiar(".platform");

    if (origemExiste(".ebextensions")) {
      copiar(".ebextensions");
    }

    if (origemExiste("public")) {
      const publicOrigem = path.join(
        serverRoot,
        "public"
      );

      const publicDestino = path.join(
        stagingDir,
        "public"
      );

      fs.cpSync(publicOrigem, publicDestino, {
        recursive: true,
        force: true,

        filter: (origem) => {
          const relativo = path.relative(
            publicOrigem,
            origem
          );

          const partes = relativo
            .split(path.sep)
            .map((parte) => parte.toLowerCase());

          return !partes.includes("uploads");
        },
      });

      log(
        "OK: public copiado sem uploads locais."
      );
    }

    validarStaging();
    criarZipLinuxCompativel();

    const tamanhoMB =
      fs.statSync(zipPath).size / 1024 / 1024;

    log(`ZIP gerado: ${zipPath}`);
    log(`Tamanho: ${tamanhoMB.toFixed(2)} MB`);
    log("FOOTERA_RELEASE_ZIP_GERADO_OK");
  } finally {
    if (stagingDir && fs.existsSync(stagingDir)) {
      try {
        fs.rmSync(stagingDir, {
          recursive: true,
          force: true,
          maxRetries: 10,
          retryDelay: 300,
        });

        log("OK: Staging temporário removido.");
      } catch (erroLimpeza) {
        console.warn(
          "AVISO: Não foi possível remover o staging temporário:",
          stagingDir,
          erroLimpeza instanceof Error
            ? erroLimpeza.message
            : String(erroLimpeza)
        );
      }
    }
  }
}

try {
  main();
} catch (erro) {
  console.error(
    "ERRO_GERAR_ZIP:",
    erro instanceof Error
      ? erro.message
      : String(erro)
  );
  process.exitCode = 1;
}
