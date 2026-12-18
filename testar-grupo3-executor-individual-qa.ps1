$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
. .\configurar-grupo2-qa.ps1
$uri = [Uri]$env:DATABASE_URL
if ($uri.Host -notin @("localhost","127.0.0.1") -or $uri.Port -ne 5433 -or $uri.AbsolutePath -ne "/footera_billing_qa") {
    throw "BANCO_QA_INCORRETO"
}
$env:NODE_ENV = "test"
$env:MP_ACCESS_TOKEN = ""
$env:FOOTERA_QA_EVENTOS = "true"
$env:BILLING_CANCELAMENTO_INSCRICAO_QA = "true"
$env:BILLING_CREATOR_RECURSO_QA = "true"
$env:BILLING_CREATOR_RECURSO_REAL = "false"
$env:BILLING_CANCELAMENTO_INSCRICAO_REGISTRO_REAL = "false"
$env:BILLING_CANCELAMENTO_INSCRICAO_EXECUCAO_REAL = "false"
$env:BILLING_CANCELAMENTO_COM_COMPRADORES_QA = "true"
$env:BILLING_CUPOM_RESERVA_QA = "true"
Write-Host `
    "Comissao Creator QA: $env:BILLING_CREATOR_RECURSO_QA" `
    -ForegroundColor Cyan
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
foreach ($flag in $flags) { Set-Item -Path "Env:$flag" -Value "false" }

Write-Host "===== MIGRATIONS QA =====" -ForegroundColor Cyan
Push-Location .\server
try {
    npx prisma migrate status
    if ($LASTEXITCODE -ne 0) { throw "MIGRATIONS_QA_PENDENTES" }
} finally { Pop-Location }

foreach ($projeto in @("server","client")) {
    Write-Host "===== $projeto =====" -ForegroundColor Cyan
    npx tsc --noEmit --project ".\$projeto\tsconfig.json"
    if ($LASTEXITCODE -ne 0) { throw "ERRO_TSC_$projeto" }
}
$testes = @(
    ".\server\scripts\testEventoAlteracoesGrupo3Qa.ts",
    ".\server\scripts\testNotificacoesCancelamentoIndividualGrupo3Qa.ts",
    ".\server\scripts\testLembretesGrupo3Qa.ts",
    ".\server\scripts\testBillingExecutorCreatorGrupo3Qa.ts",
    ".\server\scripts\testBillingExecutorIndividualGrupo3Qa.ts",
    ".\server\scripts\testBillingCompensacaoGrupo2Qa.ts",
    ".\server\scripts\testBillingExecutorIntegradoGrupo2Qa.ts"
)
foreach ($teste in $testes) {
    if (!(Test-Path $teste)) { throw "ARQUIVO_TESTE_AUSENTE_$teste" }
    Write-Host "===== $teste =====" -ForegroundColor Cyan
    npx tsx $teste
    if ($LASTEXITCODE -ne 0) { throw "ERRO_TESTE_$teste" }
}
git --no-pager diff --check
if ($LASTEXITCODE -ne 0) { throw "ERRO_GIT_DIFF" }
Write-Host "QA INTEGRADO EXECUTADO - homologacao real continua pendente; nao significa deploy autorizado." -ForegroundColor Green
