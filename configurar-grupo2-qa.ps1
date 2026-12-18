$ErrorActionPreference = "Stop"

$db = [System.Uri]$env:DATABASE_URL

if (
    $db.Scheme -ne "postgresql" -or
    $db.Host -notin @("localhost", "127.0.0.1") -or
    $db.Port -ne 5433 -or
    $db.AbsolutePath -ne "/footera_billing_qa"
) {
    throw "BANCO_QA_INCORRETO"
}

$env:NODE_ENV = "test"
$env:MP_ACCESS_TOKEN = ""

$env:FOOTERA_QA_EVENTOS = "true"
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
$env:IVS_OPERACOES_REAIS_HABILITADAS = "false"

$env:BILLING_CANCELAMENTO_COM_COMPRADORES_QA = "true"

$env:BILLING_REFUND_REQUESTER_IDS = "318946c5-1159-4513-b723-e14c317d8f5b"

$env:BILLING_REFUND_APPROVER_IDS = "e7d89777-0a0c-4bb2-93e1-f979fb62bd1b"

$env:BILLING_REFUND_EXECUTOR_IDS = "e7d89777-0a0c-4bb2-93e1-f979fb62bd1b"

$env:BILLING_REFUND_MAX_CENTAVOS = "10000"

Write-Host "AMBIENTE GRUPO 2 QA CONFIGURADO" `
    -ForegroundColor Green

Write-Host "Banco: $($db.AbsolutePath)"
Write-Host "Estornos reais: DESATIVADOS"