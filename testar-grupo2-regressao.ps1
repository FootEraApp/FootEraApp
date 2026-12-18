$ErrorActionPreference = "Stop"

Set-Location $PSScriptRoot

$env:NODE_ENV = "test"
$env:MP_ACCESS_TOKEN = ""

$env:BILLING_CUPOM_RESERVA_QA = "true"
$env:BILLING_SHOW_LEARNING_PLANS = "true"

$env:ENABLE_BILLING_SCHEDULER = "false"
$env:ENABLE_MP_CONCILIACAO_SCHEDULER = "false"
$env:ENABLE_EVENT_REFUNDS_REAL = "false"
$env:ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED = "false"
$env:BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED = "false"
$env:ENABLE_ACCOUNT_PURGE = "false"

$env:BILLING_CANCELAMENTO_REAL_HABILITADO = "false"
$env:BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO = "false"
$env:BILLING_CANCELAMENTO_COM_COMPRADORES_QA = "false"

$env:BILLING_QA_PREPARAR_AUTORIZACAO = "false"
$env:BILLING_QA_TESTAR_TENTATIVA_CANCELAMENTO = "false"

$db = [System.Uri]$env:DATABASE_URL

if (
    $db.Scheme -ne "postgresql" -or
    $db.Host -notin @("localhost", "127.0.0.1") -or
    $db.Port -ne 5433 -or
    $db.AbsolutePath -ne "/footera_billing_qa"
) {
    throw "BANCO_QA_INCORRETO"
}

$banco = docker exec footera-db psql `
    -U postgres `
    -d footera_billing_qa `
    -At `
    -v ON_ERROR_STOP=1 `
    -c "SELECT current_database();"

if (
    $LASTEXITCODE -ne 0 -or
    "$banco".Trim() -ne "footera_billing_qa"
) {
    throw "BANCO_QA_NAO_CONFIRMADO"
}

function Executar-Teste {
    param(
        [string]$Nome,
        [string]$Arquivo,
        [bool]$CancelamentoQA = $false
    )

    if (!(Test-Path $Arquivo)) {
        throw "ARQUIVO_NAO_ENCONTRADO: $Arquivo"
    }

    $env:BILLING_CANCELAMENTO_COM_COMPRADORES_QA = `
        if ($CancelamentoQA) {
            "true"
        }
        else {
            "false"
        }

    Write-Host "`n===== $Nome =====" `
        -ForegroundColor Cyan

    npx tsx $Arquivo

    if ($LASTEXITCODE -ne 0) {
        throw "TESTE_FALHOU: $Nome"
    }

    Write-Host "$Nome OK" `
        -ForegroundColor Green
}

try {
    Write-Host "`n===== SERVER =====" `
        -ForegroundColor Cyan

    npx tsc --noEmit --project .\server\tsconfig.json

    if ($LASTEXITCODE -ne 0) {
        throw "ERRO_SERVER"
    }

    Write-Host "`n===== CLIENT =====" `
        -ForegroundColor Cyan

    npx tsc --noEmit --project .\client\tsconfig.json

    if ($LASTEXITCODE -ne 0) {
        throw "ERRO_CLIENT"
    }

    git --no-pager diff --check

    if ($LASTEXITCODE -ne 0) {
        throw "ERRO_GIT_DIFF"
    }

    Executar-Teste `
        "EVIDENCIAS" `
        ".\server\scripts\testBillingCancelamentoEvidenciaQa.ts"

    Executar-Teste `
        "TRANSPORTE" `
        ".\server\scripts\testBillingCancelamentoTransporteQa.ts"

    Executar-Teste `
        "SEGURANCA WEBHOOK" `
        ".\server\scripts\testBillingWebhookSegurancaQa.ts"

    Executar-Teste `
        "COMPENSACOES" `
        ".\server\scripts\testBillingCompensacaoGrupo2Qa.ts"

    Executar-Teste `
        "CANCELAMENTOS" `
        ".\server\scripts\testBillingCancelamentoRecursoQa.ts"

    Executar-Teste `
        "WEBHOOK INTEGRADO" `
        ".\server\scripts\testBillingWebhookIntegradoGrupo2Qa.ts"

    Executar-Teste `
        "CHECKOUT CONCORRENTE" `
        ".\server\scripts\testBillingCheckoutCancelamentoGrupo2Qa.ts"

    Executar-Teste `
        "ARQUIVAMENTO" `
        ".\server\scripts\testBillingArquivamentoFinanceiroQa.ts" `
        $true

    Executar-Teste `
        "LIVES VINCULADAS" `
        ".\server\scripts\testBillingLiveVinculadaGrupo2Qa.ts" `
        $true

    Executar-Teste `
        "EXECUTOR INTEGRADO" `
        ".\server\scripts\testBillingExecutorIntegradoGrupo2Qa.ts" `
        $true

    Write-Host "`nREGRESSAO GRUPO 2 APROVADA" `
        -ForegroundColor Green
}
finally {
    $env:BILLING_CANCELAMENTO_COM_COMPRADORES_QA = "false"
    $env:BILLING_CANCELAMENTO_REAL_HABILITADO = "false"
    $env:BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO = "false"
}