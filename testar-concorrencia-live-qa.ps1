param(
    [Parameter(Mandatory = $true)]
    [string]$AulaId,

    [string]$EventoId = "",

    [switch]$BancoLocalTesteConfirmado
)

$ErrorActionPreference = "Stop"

if (-not $BancoLocalTesteConfirmado) {
    throw "Confirme o ambiente QA."
}

if ($AulaId -notmatch '^[a-zA-Z0-9_-]+$') {
    throw "ID de live invalido."
}

$BaseUrl = "http://localhost:3001"

function Read-TokenSeguro([string]$Label) {
    $secure = Read-Host $Label -AsSecureString

    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR(
        $secure
    )

    try {
        return (
            [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
                $ptr
            ).Trim() -replace '^Bearer\s+', ''
        )
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR(
            $ptr
        )
    }
}

$tokenA = Read-TokenSeguro "Token participante A"
$tokenB = Read-TokenSeguro "Token participante B"

if (
    -not $tokenA -or
    -not $tokenB -or
    $tokenA -eq $tokenB
) {
    throw "Informe tokens de duas contas QA diferentes."
}

$urlA = "$BaseUrl/api/learning/eventos/aulas/$AulaId/comprar"

$urlB = $urlA

if ($EventoId) {

    if ($EventoId -notmatch '^[a-zA-Z0-9_-]+$') {
        throw "ID de evento invalido."
    }

    $eventoInicial = Invoke-RestMethod `
        -Uri "$BaseUrl/api/eventos/$EventoId" `
        -Method GET `
        -Headers @{
            Authorization = "Bearer $tokenA"
        } `
        -TimeoutSec 30 -MaximumRedirection 0

    if ($eventoInicial.aulaAoVivoId -ne $AulaId) {
        throw "O evento informado nao pertence a esta live."
    }

    if (
        $eventoInicial.status -ne "ABERTO" -or
        $eventoInicial.vagas -ne 1 -or
        $eventoInicial.totalInscritos -ne 0 -or
        $eventoInicial.vagasDisponiveis -ne 1
    ) {
        throw "Utilize um evento aberto, vazio e com exatamente uma vaga."
    }

    if (
        [decimal]$eventoInicial.valorInscricao -ne 0
    ) {
        throw "O evento precisa ser gratuito."
    }

    if ($eventoInicial.linkInscricao) {
        throw "O evento nao pode possuir inscricao externa."
    }

    if ($eventoInicial.inscricoesAbertas -ne $true) {
        throw "As inscricoes precisam estar abertas."
    }

    Write-Host `
        "PASS: Evento e live vinculados corretamente." `
        -ForegroundColor Green

    Write-Host `
        "PASS: Evento gratuito com uma vaga livre." `
        -ForegroundColor Green

    $urlB = "$BaseUrl/api/eventos/$EventoId/participar"
}

function Get-LiveQA([string]$Token) {
    Invoke-RestMethod -Uri "$BaseUrl/api/learning/eventos/aulas/$AulaId" `
        -Method GET -Headers @{ Authorization = "Bearer $Token" } `
        -TimeoutSec 30 -MaximumRedirection 0
}

foreach ($participante in @(@{Nome='A'; Token=$tokenA}, @{Nome='B'; Token=$tokenB})) {
    $live = Get-LiveQA $participante.Token
    $acesso = $live.acesso
    if ($null -eq $acesso -or $null -eq $live.item) {
        throw "Resposta da live incompleta."
    }
    if ($acesso.isOwner -or $acesso.isConvidadoFootEra -or $acesso.temAcesso) {
        throw "Participante $($participante.Nome) ja tem acesso ou e organizador/convidado. Use outra conta QA."
    }
    if ($live.item.status -ne 'AGENDADA' -or $live.item.arquivadoEm -or
        $live.item.vagas -ne 1 -or $live.item.vagasDisponiveis -ne 1 -or
        $live.item.linkInscricao -or $live.item.inscricoesAbertas -ne $true -or
        $acesso.produtoTipo -ne 'AULA_AO_VIVO' -or $null -eq $acesso.preco -or
        [decimal]$acesso.preco -ne 0 -or $acesso.precisaInscricao -ne $true) {
        throw "Use uma live gratuita, agendada, com inscricao aberta e uma vaga livre, sem link externo."
    }
}

$requisicao = {
    param($Url, $Token, $Participante, $Inicio)

    while ([DateTime]::UtcNow -lt $Inicio) {
        Start-Sleep -Milliseconds 10
    }

    try {
        $resposta = Invoke-WebRequest `
            -Uri $Url `
            -Method POST `
            -Headers @{
                Authorization = "Bearer $Token"
            } `
            -ContentType "application/json" `
            -Body '{}' `
            -UseBasicParsing `
            -MaximumRedirection 0 `
            -TimeoutSec 30 `
            -ErrorAction Stop

        [pscustomobject]@{
            Participante = $Participante
            Status = [int]$resposta.StatusCode
            Resposta = $resposta.Content
        }
    }
    catch {
        $status = 0

        if ($_.Exception.Response) {
            $status = [int]$_.Exception.Response.StatusCode
        }

        [pscustomobject]@{
            Participante = $Participante
            Status = $status
            Resposta = $_.ErrorDetails.Message
        }
    }
}

$inicio = [DateTime]::UtcNow.AddSeconds(5)

$jobs = @()

try {
    $jobs += Start-Job `
        -ScriptBlock $requisicao `
        -ArgumentList $urlA, $tokenA, "A", $inicio

    $jobs += Start-Job `
        -ScriptBlock $requisicao `
        -ArgumentList $urlB, $tokenB, "B", $inicio

    $null = Wait-Job -Job $jobs -Timeout 45

    if (@(
        $jobs | Where-Object {
            $_.State -ne "Completed"
        }
    ).Count -gt 0) {
        throw "Uma requisicao nao foi concluida."
    }

    $resultados = @(
        $jobs | Receive-Job
    )

    $resultados |
        Select-Object Participante, Status, Resposta |
        Format-List

    $sucessos = @(
        $resultados | Where-Object {
            $_.Status -in @(200, 201)
        }
    )

    $recusados = @(
        $resultados | Where-Object {

            if ($_.Status -ne 409) {
                return $false
            }

            try {
                $dados = $_.Resposta |
                    ConvertFrom-Json -ErrorAction Stop

                return (
                    $dados.code -eq "EVENT_FULL"
                )
            }
            catch {
                return $false
            }
        }
    )

    if ($resultados.Count -ne 2 -or $sucessos.Count -ne 1 -or $recusados.Count -ne 1) {
        throw "FAIL: Esperado exatamente um sucesso e um HTTP 409 EVENT_FULL."
    }

    $finalA = Get-LiveQA $tokenA
    $finalB = Get-LiveQA $tokenB
    if ($finalA.item.vagasDisponiveis -ne 0 -or $finalB.item.vagasDisponiveis -ne 0) {
        throw "FAIL: Ainda existem vagas disponiveis."
    }
    if (($finalA.acesso.temAcesso -eq $true) -eq ($finalB.acesso.temAcesso -eq $true)) {
        throw "FAIL: Exatamente uma conta deve ter acesso."
    }
    if (($sucessos[0].Participante -eq 'A' -and $finalA.acesso.temAcesso -ne $true) -or
        ($sucessos[0].Participante -eq 'B' -and $finalB.acesso.temAcesso -ne $true)) {
        throw "FAIL: Acesso final nao corresponde ao vencedor."
    }
    if ($EventoId) {
        $eventoAtual = Invoke-RestMethod -Uri "$BaseUrl/api/eventos/$EventoId" `
            -Method GET -Headers @{ Authorization = "Bearer $tokenA" } `
            -TimeoutSec 30 -MaximumRedirection 0
        if ($eventoAtual.totalInscritos -ne 1 -or $eventoAtual.vagasDisponiveis -ne 0) {
            throw "FAIL: Contagem final incorreta."
        }
    }
    Write-Host "PASS: Uma inscricao confirmada, outra recusada por EVENT_FULL e nenhuma vaga restante." -ForegroundColor Green
}
finally {
    if ($jobs.Count -gt 0) {
        $jobs |
            Remove-Job -Force -ErrorAction SilentlyContinue
    }
}