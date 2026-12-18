$ErrorActionPreference = "Stop"

Set-Location $PSScriptRoot

. .\configurar-grupo2-qa.ps1

# ============================================================
# VALIDACAO DO BANCO QA
# ============================================================

$uri = [Uri]$env:DATABASE_URL

if (
    $uri.Host -notin @("localhost", "127.0.0.1") -or
    $uri.Port -ne 5433 -or
    $uri.AbsolutePath -ne "/footera_billing_qa"
) {
    throw "BANCO_QA_INCORRETO"
}

# ============================================================
# CONFIGURACAO SEGURA DOS TESTES
# ============================================================

$env:NODE_ENV = "test"
$env:MP_ACCESS_TOKEN = ""

$env:FOOTERA_QA_EVENTOS = "true"
$env:BILLING_CANCELAMENTO_INSCRICAO_QA = "true"
$env:BILLING_CREATOR_RECURSO_QA = "true"
$env:BILLING_CANCELAMENTO_COM_COMPRADORES_QA = "true"
$env:BILLING_CUPOM_RESERVA_QA = "true"

$env:BILLING_CREATOR_RECURSO_REAL = "false"
$env:BILLING_CANCELAMENTO_INSCRICAO_REGISTRO_REAL = "false"
$env:BILLING_CANCELAMENTO_INSCRICAO_EXECUCAO_REAL = "false"

Write-Host "Comissao Creator QA: $env:BILLING_CREATOR_RECURSO_QA" -ForegroundColor Cyan

$flags = @(
    "ENABLE_BILLING_SCHEDULER",
    "ENABLE_MP_CONCILIACAO_SCHEDULER",
    "ENABLE_EVENT_REFUNDS_REAL",
    "ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED",
    "BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED",
    "BILLING_CANCELAMENTO_REAL_HABILITADO",
    "BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO",
    "IVS_OPERACOES_REAIS_HABILITADAS",
    "ENABLE_ACCOUNT_PURGE",
    "ENABLE_REPLAY_SCHEDULER",
    "ENABLE_LIVE_TRANSMISSAO_SCHEDULER",
    "ENABLE_LIVE_PLAYBACK_SCHEDULER",
    "ENABLE_LIVE_IVS_REVOGACAO_REAL",
    "ENABLE_LIVE_IVS_RECONCILIACAO_REAL",
    "ENABLE_IVS_PLAYBACK_REVOGACAO_REAL",
    "ENABLE_LIVE_TRANSMISSAO_V2",
    "ENABLE_IVS_PLAYBACK_PRIVADO",
    "ENABLE_REPLAY_PRIVADO",
    "ENABLE_REPLAY_PREPARACAO_PARTES",
    "ENABLE_LIVE_REPLAY_MULTIGERACAO",
    "ENABLE_REPLAY_COBERTURA_ESTRITA",
    "ENABLE_REPLAY_IGNORAR_CANAL_NAO_ENTREGUE"
)

foreach ($flag in $flags) {
    Set-Item -Path "Env:$flag" -Value "false"
}

# ============================================================
# SCHEMAS APP E SITE
# ============================================================

$schemaApp = "C:\dev\FootEraApp-app\server\prisma\schema.prisma"

$schemaSite = Join-Path $PSScriptRoot "server\prisma\schema.prisma"

if (!(Test-Path -LiteralPath $schemaApp)) {
    throw "SCHEMA_APP_AUSENTE"
}

if (!(Test-Path -LiteralPath $schemaSite)) {
    throw "SCHEMA_SITE_AUSENTE"
}

# ============================================================
# VALIDACAO PRISMA E BANCO QA COMPARTILHADO
# ============================================================

Push-Location .\server

try {

    Write-Host ""
    Write-Host "===== VALIDAR PRISMA SITE =====" -ForegroundColor Cyan

    npx prisma validate --schema $schemaSite

    if ($LASTEXITCODE -ne 0) {
        throw "ERRO_SCHEMA_SITE"
    }

    Write-Host "SCHEMA SITE OK" -ForegroundColor Green

    Write-Host ""
    Write-Host "===== GERAR PRISMA CLIENT SITE =====" -ForegroundColor Cyan

    npx prisma generate --schema $schemaSite

    if ($LASTEXITCODE -ne 0) {
        throw "ERRO_PRISMA_GENERATE_SITE"
    }

    Write-Host "PRISMA CLIENT SITE OK" -ForegroundColor Green

    # O banco QA compartilhado foi migrado pelo APP.
    # O SITE preserva seu proprio historico de migrations.

    Write-Host ""
    Write-Host "===== HISTORICO DO BANCO QA COMPARTILHADO =====" -ForegroundColor Cyan

    npx prisma migrate status --schema $schemaApp

    if ($LASTEXITCODE -ne 0) {
        throw "MIGRATIONS_QA_APP_PENDENTES"
    }

    Write-Host "HISTORICO DO BANCO QA OK" -ForegroundColor Green

    # Comparacao estrutural sem modificar o banco.

    Write-Host ""
    Write-Host "===== COMPATIBILIDADE SCHEMA APP E SITE =====" -ForegroundColor Cyan

    npx prisma migrate diff --from-schema-datamodel $schemaApp --to-schema-datamodel $schemaSite --exit-code

    $resultadoSchemas = $LASTEXITCODE

    if ($resultadoSchemas -eq 2) {
        throw "DIFERENCA_ESTRUTURAL_APP_SITE"
    }

    if ($resultadoSchemas -ne 0) {
        throw "ERRO_COMPARACAO_SCHEMAS"
    }

    Write-Host "SCHEMAS APP E SITE COMPATIVEIS" -ForegroundColor Green

    # Compara a estrutura real do banco QA com o schema SITE.

    Write-Host ""
Write-Host "===== COMPATIBILIDADE BANCO QA E SITE =====" -ForegroundColor Cyan

# Permite tratar explicitamente os codigos de saida do Prisma.
$PSNativeCommandUseErrorActionPreference = $false

# A comparacao nao executa nenhuma alteracao no banco.
$saidaBanco = @(npx prisma migrate diff --from-schema-datasource $schemaSite --to-schema-datamodel $schemaSite --exit-code)

$resultadoBanco = $LASTEXITCODE

foreach ($linha in $saidaBanco) {
    Write-Host $linha
}

if ($resultadoBanco -eq 2) {

    # Diferencas conhecidas e revisadas exclusivamente no banco QA.
    # A tabela de backup deve permanecer preservada.
    # O indice possui apenas diferenca de nomenclatura.

    $diferencasEsperadas = @(
        '[-] Removed tables',
        '- _qa_item133_replay_backup',
        '[*] Changed the `MetodologiaProgressoVideo` table',
        '[*] Renamed index `MetodologiaProgressoVideo_usuarioId_origemTipo_metodologiaId_it` to `MetodologiaProgressoVideo_usuarioId_origemTipo_metodologiaI_key`'
    )

    $diferencasEncontradas = @(
        $saidaBanco |
        ForEach-Object {
            ([string]$_ -replace '\x1B\[[0-?]*[ -/]*[@-~]', '').Trim()
        } |
        Where-Object {
            $_ -ne ""
        }
    )

    $textoEsperado = $diferencasEsperadas -join "|"

    $textoEncontrado = $diferencasEncontradas -join "|"

    if ($textoEncontrado -cne $textoEsperado) {

        Write-Host ""
        Write-Host "DIFERENCAS ESTRUTURAIS NAO PREVISTAS:" -ForegroundColor Red

        $diferencasEncontradas | ForEach-Object {
            Write-Host $_ -ForegroundColor Yellow
        }

        throw "DIFERENCA_ESTRUTURAL_BANCO_QA_NAO_PREVISTA"
    }

    Write-Host ""
    Write-Host "[PASS] Apenas as duas divergencias conhecidas do QA foram encontradas." -ForegroundColor Green

    Write-Host "[INFO] Tabela de backup preservada." -ForegroundColor Cyan

    Write-Host "[INFO] Nome original do indice preservado." -ForegroundColor Cyan

} elseif ($resultadoBanco -eq 0) {

    Write-Host "[PASS] Nenhuma diferenca estrutural encontrada." -ForegroundColor Green

} else {

    throw "ERRO_COMPARACAO_BANCO_QA_$resultadoBanco"
}

Write-Host "BANCO QA COMPATIVEL COM SITE - DIVERGENCIAS CONHECIDAS REVISADAS" -ForegroundColor Green

} finally {

    Pop-Location

}

Write-Host ""
Write-Host "VALIDACAO ESTRUTURAL QA OK" -ForegroundColor Green

# ============================================================
# COMPILACAO SERVER E CLIENT
# ============================================================

foreach ($projeto in @("server", "client")) {

    Write-Host ""
    Write-Host "===== $projeto =====" -ForegroundColor Cyan

    npx tsc --noEmit --project ".\$projeto\tsconfig.json"

    if ($LASTEXITCODE -ne 0) {
        throw "ERRO_TSC_$projeto"
    }

    Write-Host "$projeto OK" -ForegroundColor Green
}

# ============================================================
# TESTES AUTOMATIZADOS GRUPO 3 E REGRESSAO GRUPO 2
# ============================================================

$testes = @(
    ".\server\scripts\testEventoAlteracoesGrupo3Qa.ts",
    ".\server\scripts\testNotificacoesCancelamentoIndividualGrupo3Qa.ts",
    ".\server\scripts\testLembretesGrupo3Qa.ts",
    ".\server\scripts\testBillingExecutorCreatorGrupo3Qa.ts",
    ".\server\scripts\testBillingExecutorIndividualGrupo3Qa.ts",
    ".\server\scripts\testBillingCompensacaoGrupo2Qa.ts",
    ".\server\scripts\testBillingExecutorIntegradoGrupo2Qa.ts"
)

# Verifica se todos os testes existem antes de iniciar.

foreach ($teste in $testes) {

    if (!(Test-Path -LiteralPath $teste)) {
        throw "ARQUIVO_TESTE_AUSENTE_$teste"
    }
}

# Executa todos os testes.

foreach ($teste in $testes) {

    Write-Host ""
    Write-Host "===== $teste =====" -ForegroundColor Cyan

    npx tsx $teste

    if ($LASTEXITCODE -ne 0) {
        throw "ERRO_TESTE_$teste"
    }

    Write-Host "TESTE CONCLUIDO: $teste" -ForegroundColor Green
}

# ============================================================
# VALIDACAO GIT
# ============================================================

Write-Host ""
Write-Host "===== GIT DIFF CHECK =====" -ForegroundColor Cyan

git --no-pager diff --check

if ($LASTEXITCODE -ne 0) {
    throw "ERRO_GIT_DIFF"
}

Write-Host "GIT DIFF OK" -ForegroundColor Green

# ============================================================
# RESULTADO FINAL
# ============================================================

Write-Host ""
Write-Host "==============================================" -ForegroundColor Green
Write-Host "VALIDACAO INTEGRADA SITE CONCLUIDA" -ForegroundColor Green
Write-Host "GRUPO 2 E GRUPO 3 QA EXECUTADOS" -ForegroundColor Green
Write-Host "==============================================" -ForegroundColor Green

Write-Host ""
Write-Host "Confira os casos PENDENTES de homologacao." -ForegroundColor Yellow
Write-Host "QA aprovado nao significa deploy autorizado." -ForegroundColor Yellow