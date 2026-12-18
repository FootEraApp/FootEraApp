[CmdletBinding()]
param(
    [string]$BaseUrl = "http://localhost:3001",

    [switch]$BancoLocalTesteConfirmado
)

$ErrorActionPreference = "Stop"

Set-Location $PSScriptRoot

if (!$BancoLocalTesteConfirmado) {
    throw "CONFIRME_O_BACKEND_QA"
}

$uri = [uri]$BaseUrl

if (
    $uri.Scheme -ne "http" -or
    $uri.Host -notin @("localhost", "127.0.0.1") -or
    $uri.AbsolutePath -ne "/" -or
    $uri.Query -or
    $uri.Fragment -or
    $uri.UserInfo
) {
    throw "API_LOCAL_OBRIGATORIA"
}

$BaseUrl = $BaseUrl.TrimEnd("/")

$db = [System.Uri]$env:DATABASE_URL

if (
    $db.Scheme -ne "postgresql" -or
    $db.Host -notin @("localhost", "127.0.0.1") -or
    $db.Port -ne 5433 -or
    $db.AbsolutePath -ne "/footera_billing_qa"
) {
    throw "BANCO_QA_INCORRETO"
}

$run = [guid]::NewGuid().ToString("N").Substring(0,12)

$script:total = 0

function Pass([string]$Nome) {
    $script:total++

    Write-Host "[PASS] $Nome" `
        -ForegroundColor Green
}

function Assert-QA(
    [bool]$Condicao,
    [string]$Mensagem
) {
    if (!$Condicao) {
        throw $Mensagem
    }
}

function Read-Token([string]$Nome) {
    $secure = Read-Host `
        "Token JWT de $Nome" `
        -AsSecureString

    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR(
        $secure
    )

    try {
        $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
            $ptr
        ).Trim() -replace "^Bearer\s+", ""

        if (!$token) {
            throw "TOKEN_OBRIGATORIO"
        }

        return $token
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR(
            $ptr
        )
    }
}

function Call-Api(
    [string]$Method,
    [string]$Path,
    [string]$Token,
    $Body = $null
) {
    $headers = @{}

    if ($Token) {
        $headers.Authorization = "Bearer $Token"
    }

    $request = @{
        Uri = "$BaseUrl$Path"
        Method = $Method
        Headers = $headers
        UseBasicParsing = $true
        TimeoutSec = 30
        MaximumRedirection = 0
        ErrorAction = "Stop"
    }

    if ($null -ne $Body) {
        $request.ContentType = "application/json"

        $request.Body = (
            $Body |
            ConvertTo-Json -Depth 12 -Compress
        )
    }

    try {
        $r = Invoke-WebRequest @request

        $data = $null

        if ($r.Content) {
            $data = $r.Content | ConvertFrom-Json
        }

        return @{
            Status = [int]$r.StatusCode
            Data = $data
        }
    }
    catch {
        if (!$_.Exception.Response) {
            throw "FALHA_TRANSPORTE: $Method $Path"
        }

        $data = $null

        try {
            $data = $_.ErrorDetails.Message |
                ConvertFrom-Json
        }
        catch {}

        return @{
            Status = [int]$_.Exception.Response.StatusCode
            Data = $data
        }
    }
}

function Expect($Resultado, [int[]]$Codigos) {
    if ($Resultado.Status -notin $Codigos) {
        throw (
            "HTTP $($Resultado.Status); " +
            "esperado=$($Codigos -join '/'); " +
            "code=$($Resultado.Data.code); " +
            "message=$($Resultado.Data.message)"
        )
    }
}

function New-Evento(
    [string]$Tipo,
    [decimal]$Valor
) {
    return @{
        titulo = "QA-G2-$run-$Tipo-$([guid]::NewGuid().ToString('N').Substring(0,6))"
        tipo = $Tipo
        status = "ABERTO"
        dataEvento = [DateTime]::UtcNow.AddDays(7).ToString("o")
        valorInscricao = $Valor
        vagas = 20
        requisitos = @()
        descricao = "Fixture exclusiva Grupo 2 QA"
        gravacaoAtiva = $false
        chatAtivo = $false
    }
}

function New-Live([decimal]$Valor) {
    return @{
        titulo = "QA-G2-$run-LIVE-$([guid]::NewGuid().ToString('N').Substring(0,6))"
        dataInicio = [DateTime]::UtcNow.AddDays(7).ToString("o")
        dataFim = [DateTime]::UtcNow.AddDays(7).AddHours(1).ToString("o")
        precoAcesso = $Valor
        acessoPago = ($Valor -gt 0)
        vagas = 20
        gravacaoAtiva = $false
        chatAtivo = $false
    }
}

Write-Host "`n===== AUTENTICACAO =====" `
    -ForegroundColor Cyan

$organizador = Read-Token "ORGANIZADOR"

$comprador = Read-Token "PARTICIPANTE"

Assert-QA (
    $organizador -ne $comprador
) "UTILIZE_DOIS_USUARIOS_DIFERENTES"

$contexto = Call-Api `
    GET `
    "/api/usuarios/me/contextos" `
    $organizador

Expect $contexto @(200)

$permissoes = Call-Api `
    GET `
    "/api/permissoes/me" `
    $organizador

Expect $permissoes @(200)

Assert-QA (
    $permissoes.Data.permissions.CRIAR_EVENTO -eq $true
) "ORGANIZADOR_SEM_PERMISSAO_EVENTOS"

Assert-QA (
    $permissoes.Data.permissions.CRIAR_AULA_AO_VIVO -eq $true
) "ORGANIZADOR_SEM_PERMISSAO_LIVES"

$contextoComprador = Call-Api `
    GET `
    "/api/usuarios/me/contextos" `
    $comprador

Expect $contextoComprador @(200)

Assert-QA (
    $null -ne $contexto.Data.activeContext
) "ORGANIZADOR_SEM_CONTEXTO"

Assert-QA (
    $null -ne $contextoComprador.Data.activeContext
) "PARTICIPANTE_SEM_CONTEXTO"

Pass "Autenticacao e contexto do organizador"

# ======================================================
# EVENTO GRATUITO COM PARTICIPANTE
# ======================================================

Write-Host "`n===== EVENTO GRATUITO =====" `
    -ForegroundColor Cyan

$r = Call-Api `
    POST `
    "/api/eventos/contexto" `
    $organizador `
    (New-Evento "EVENTO" 0)

Expect $r @(201)

$eventoId = [string]$r.Data.id

Assert-QA (
    [bool]$eventoId
) "EVENTO_SEM_ID"

Write-Host "Evento gratuito: $eventoId"

Pass "Criar evento gratuito"

$r = Call-Api `
    POST `
    "/api/eventos/$eventoId/participar" `
    $comprador `
    @{}

Expect $r @(201)

Assert-QA (
    $r.Data.status -eq "CONFIRMADA"
) "INSCRICAO_NAO_CONFIRMADA"

Pass "Participante inscrito gratuitamente"

$r = Call-Api `
    POST `
    "/api/eventos/contexto/$eventoId/arquivar" `
    $organizador `
    @{}

Expect $r @(409)

Pass "Arquivamento com inscricao ativa bloqueado"

$r = Call-Api `
    POST `
    "/api/eventos/contexto/$eventoId/cancelar" `
    $comprador `
    @{}

Expect $r @(403,404)

Pass "Outro usuario nao pode cancelar evento"

$r = Call-Api `
    POST `
    "/api/eventos/contexto/$eventoId/cancelar" `
    $organizador `
    @{}

Expect $r @(200)

Assert-QA (
    $r.Data.status -eq "CANCELADO"
) "EVENTO_NAO_CANCELADO"

Assert-QA (
    $r.Data.financeiro.exigeEstorno -eq $false
) "ESTORNO_INDEVIDO_EVENTO_GRATUITO"

Pass "Evento gratuito com participante cancelado"

$r = Call-Api `
    POST `
    "/api/eventos/$eventoId/participar" `
    $comprador `
    @{}

Expect $r @(409)

Pass "Nova inscricao em evento cancelado bloqueada"

$r = Call-Api `
    POST `
    "/api/eventos/contexto/$eventoId/arquivar" `
    $organizador `
    @{}

Expect $r @(200)

Pass "Evento gratuito cancelado arquivado"

$r = Call-Api `
    GET `
    "/api/eventos/$eventoId" `
    $comprador

Expect $r @(404)

Pass "Evento arquivado indisponivel no detalhe publico"

# ======================================================
# LIVE GRATUITA AVULSA
# ======================================================

Write-Host "`n===== LIVE GRATUITA =====" `
    -ForegroundColor Cyan

$r = Call-Api `
    POST `
    "/api/aulas-ao-vivo" `
    $organizador `
    (New-Live 0)

Expect $r @(201)

$liveId = [string]$r.Data.item.id

Assert-QA (
    [bool]$liveId
) "LIVE_SEM_ID"

Write-Host "Live gratuita: $liveId"

Pass "Criar live gratuita"

$r = Call-Api `
    POST `
    "/api/learning/eventos/aulas/$liveId/comprar" `
    $comprador `
    @{}

Expect $r @(200)

Assert-QA (
    $r.Data.acesso.temAcesso -eq $true
) "ACESSO_GRATUITO_NAO_LIBERADO"

Pass "Aquisicao gratuita de live"

$r = Call-Api `
    DELETE `
    "/api/aulas-ao-vivo/$liveId" `
    $organizador

Expect $r @(409)

Pass "Arquivamento de live com acesso ativo bloqueado"

$r = Call-Api `
    POST `
    "/api/aulas-ao-vivo/$liveId/cancelar" `
    $comprador `
    @{}

Expect $r @(403,404)

Pass "Outro usuario nao pode cancelar live"

$r = Call-Api `
    POST `
    "/api/aulas-ao-vivo/$liveId/cancelar" `
    $organizador `
    @{}

Expect $r @(200)

Assert-QA (
    $r.Data.item.status -eq "CANCELADA"
) "LIVE_NAO_CANCELADA"

Assert-QA (
    $r.Data.financeiro.exigeEstorno -eq $false
) "ESTORNO_INDEVIDO_LIVE_GRATUITA"

Pass "Live gratuita com participante cancelada"

$r = Call-Api `
    POST `
    "/api/learning/eventos/aulas/$liveId/comprar" `
    $comprador `
    @{}

Expect $r @(409)

Pass "Nova aquisicao de live cancelada bloqueada"

$r = Call-Api `
    DELETE `
    "/api/aulas-ao-vivo/$liveId" `
    $organizador

Expect $r @(200)

Pass "Live gratuita cancelada arquivada"

$r = Call-Api `
    GET `
    "/api/aulas-ao-vivo/$liveId" `
    $organizador

Expect $r @(404)

Pass "Live arquivada indisponivel"

# ======================================================
# LIVE GRATUITA VINCULADA A EVENTO
# ======================================================

Write-Host "`n===== LIVE VINCULADA GRATUITA =====" `
    -ForegroundColor Cyan

$r = Call-Api `
    POST `
    "/api/eventos/contexto" `
    $organizador `
    (New-Evento "AULA_AO_VIVO" 0)

Expect $r @(201)

$vinculadoId = [string]$r.Data.id

$vinculadaLiveId = [string]$r.Data.aulaAoVivoId

Assert-QA (
    [bool]$vinculadoId -and
    [bool]$vinculadaLiveId
) "VINCULO_NAO_CRIADO"

Write-Host "Evento vinculado: $vinculadoId"

Write-Host "Live vinculada: $vinculadaLiveId"

Pass "Criar evento com live vinculada"

$r = Call-Api `
    POST `
    "/api/eventos/$vinculadoId/participar" `
    $comprador `
    @{}

Expect $r @(201)

Pass "Inscricao gratuita na live vinculada"

$r = Call-Api `
    POST `
    "/api/eventos/contexto/$vinculadoId/cancelar" `
    $organizador `
    @{}

Expect $r @(200)

$r = Call-Api `
    GET `
    "/api/aulas-ao-vivo/$vinculadaLiveId" `
    $organizador

Expect $r @(200)

Assert-QA (
    $r.Data.item.status -eq "CANCELADA"
) "LIVE_VINCULADA_NAO_CANCELADA"

Pass "Cancelamento conjunto de evento e live"

$r = Call-Api `
    POST `
    "/api/eventos/contexto/$vinculadoId/arquivar" `
    $organizador `
    @{}

Expect $r @(200)

$r = Call-Api `
    GET `
    "/api/aulas-ao-vivo/$vinculadaLiveId" `
    $organizador

Expect $r @(404)

Pass "Arquivamento conjunto de evento e live"

# ======================================================
# EVENTO PAGO SEM COMPRADORES
# ======================================================

Write-Host "`n===== EVENTO PAGO SEM COMPRADORES =====" `
    -ForegroundColor Cyan

$r = Call-Api `
    POST `
    "/api/eventos/contexto" `
    $organizador `
    (New-Evento "EVENTO" 25)

Expect $r @(201)

$eventoPagoId = [string]$r.Data.id

Assert-QA (
    [bool]$eventoPagoId
) "EVENTO_PAGO_SEM_ID"

Pass "Criar evento pago"

$r = Call-Api `
    POST `
    "/api/eventos/$eventoPagoId/participar" `
    $comprador `
    @{}

Expect $r @(402)

Pass "Evento pago exige pagamento"

$r = Call-Api `
    POST `
    "/api/eventos/contexto/$eventoPagoId/cancelar" `
    $organizador `
    @{}

Expect $r @(200)

Assert-QA (
    $r.Data.financeiro.exigeEstorno -eq $false
) "ESTORNO_INDEVIDO_SEM_COMPRADORES"

Pass "Cancelar evento pago sem compradores"

$r = Call-Api `
    POST `
    "/api/eventos/contexto/$eventoPagoId/arquivar" `
    $organizador `
    @{}

Expect $r @(200)

Pass "Arquivar evento pago sem compradores"

# ======================================================
# LIVE PAGA SEM COMPRADORES
# ======================================================

Write-Host "`n===== LIVE PAGA SEM COMPRADORES =====" `
    -ForegroundColor Cyan

$r = Call-Api `
    POST `
    "/api/aulas-ao-vivo" `
    $organizador `
    (New-Live 25)

Expect $r @(201)

$livePagaId = [string]$r.Data.item.id

Assert-QA (
    [bool]$livePagaId
) "LIVE_PAGA_SEM_ID"

Pass "Criar live paga"

$r = Call-Api `
    POST `
    "/api/learning/eventos/aulas/$livePagaId/comprar" `
    $comprador `
    @{}

Expect $r @(402)

Pass "Live paga exige pagamento"

$r = Call-Api `
    POST `
    "/api/aulas-ao-vivo/$livePagaId/cancelar" `
    $organizador `
    @{}

Expect $r @(200)

Assert-QA (
    $r.Data.financeiro.exigeEstorno -eq $false
) "ESTORNO_INDEVIDO_LIVE_SEM_COMPRADORES"

Pass "Cancelar live paga sem compradores"

$r = Call-Api `
    DELETE `
    "/api/aulas-ao-vivo/$livePagaId" `
    $organizador

Expect $r @(200)

Pass "Arquivar live paga sem compradores"

Write-Host "`n===== IDENTIFICACAO DA EXECUCAO ====="

Write-Host "RUN=$run"
Write-Host "EVENTO_GRATUITO=$eventoId"
Write-Host "LIVE_GRATUITA=$liveId"
Write-Host "EVENTO_VINCULADO=$vinculadoId"
Write-Host "LIVE_VINCULADA=$vinculadaLiveId"
Write-Host "EVENTO_PAGO=$eventoPagoId"
Write-Host "LIVE_PAGA=$livePagaId"

Write-Host "`nTOTAL APROVADO: $script:total" `
    -ForegroundColor Green

Write-Host "API GRUPO 2 - FLUXOS BASICOS OK" `
    -ForegroundColor Green