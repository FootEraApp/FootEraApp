$ErrorActionPreference = "Stop"

$grupo3SiteRoot = $PSScriptRoot

$grupo3AppRoot = "C:\dev\FootEraApp-app"

$grupo3ConfigApp = Join-Path `
    $grupo3AppRoot `
    "configurar-grupo2-qa.ps1"

if (!(Test-Path -LiteralPath $grupo3ConfigApp)) {
    throw "CONFIGURACAO_QA_APP_AUSENTE"
}

Push-Location -LiteralPath $grupo3AppRoot

try {

    . $grupo3ConfigApp

} finally {

    Pop-Location

    Set-Location -LiteralPath $grupo3SiteRoot
}

if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) {
    throw "DATABASE_URL_QA_AUSENTE"
}

$grupo3Uri = [Uri]$env:DATABASE_URL

if (
    $grupo3Uri.Scheme -ne "postgresql" -or

    $grupo3Uri.Host -notin @(
        "localhost",
        "127.0.0.1"
    ) -or

    $grupo3Uri.Port -ne 5433 -or

    $grupo3Uri.AbsolutePath -ne "/footera_billing_qa"
) {
    throw "BANCO_QA_SITE_INCORRETO"
}

$env:NODE_ENV = "test"
$env:MP_ACCESS_TOKEN = ""

$env:BILLING_CREATOR_RECURSO_REAL = "false"
$env:BILLING_CANCELAMENTO_INSCRICAO_REGISTRO_REAL = "false"
$env:BILLING_CANCELAMENTO_INSCRICAO_EXECUCAO_REAL = "false"
$env:BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED = "false"
$env:ENABLE_EVENT_REFUNDS_REAL = "false"
$env:BILLING_CANCELAMENTO_REAL_HABILITADO = "false"
$env:BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO = "false"

Write-Host "AMBIENTE QA SITE CONFIGURADO" `
    -ForegroundColor Green

Write-Host "Banco: /footera_billing_qa"

Write-Host "Estornos reais: DESATIVADOS"