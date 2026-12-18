# FootEra - QA HTTP Grupo 1. Windows PowerShell 5.1 / PowerShell 7.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)]
    [string]$BaseUrl,

    [switch]$BancoLocalTesteConfirmado,

    [ValidateSet(
        'Creator',
        'Professor',
        'Olheiro',
        'Clube',
        'Escolinha',
        'Marca',
        'Federacao'
    )]
    [string[]]$Perfis = @(
        'Creator',
        'Professor',
        'Olheiro',
        'Clube',
        'Escolinha',
        'Marca',
        'Federacao'
    )
)
$ErrorActionPreference = 'Stop'
$uri = [uri]$BaseUrl
if ($uri.Scheme -ne 'http' -or $uri.Host -notin @('localhost','127.0.0.1','[::1]','::1') -or $uri.AbsolutePath -ne '/' -or $uri.Query -or $uri.Fragment -or $uri.UserInfo) { throw 'Use apenas a URL HTTP local do backend, sem /api.' }
if (!$BancoLocalTesteConfirmado) { throw 'Confirme que o PROCESSO do backend usa banco de teste descartavel e integracoes externas desativadas. Use -BancoLocalTesteConfirmado.' }
$BaseUrl = $BaseUrl.TrimEnd('/')
$run = [guid]::NewGuid().ToString('N').Substring(0,12)
$results = New-Object 'System.Collections.Generic.List[object]'
$created = New-Object 'System.Collections.Generic.List[object]'
function Read-Token([string]$label) {
 $secure = Read-Host "Token JWT de $label (ENTER para pular)" -AsSecureString
 $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
 try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr).Trim() -replace '^Bearer\s+','' }
 finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
# Usar apenas depois que a API autenticou o JWT. Nao substitui validacao no servidor.
function Get-TokenAccountId([string]$jwt) {
    $partes = $jwt.Split('.')
    if ($partes.Count -ne 3) { throw 'Formato JWT invalido.' }
    $payload = $partes[1].Replace('-', '+').Replace('_', '/')
    $payload = $payload.PadRight($payload.Length + ((4 - ($payload.Length % 4)) % 4), '=')
    $dados = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
    foreach ($campo in @('id','sub','userId')) {
        if ($dados.$campo) { return [string]$dados.$campo }
    }
    throw 'JWT sem identificador de conta.'
}
function Call-Api([string]$method,[string]$path,[string]$token,$body=$null) {
 $headers = @{}
 if ($token) { $headers.Authorization = "Bearer $token" }
 $args = @{Uri="$BaseUrl$path"; Method=$method; Headers=$headers; UseBasicParsing=$true; TimeoutSec=20; MaximumRedirection=0; ErrorAction='Stop'}
 if ($null -ne $body) { $args.ContentType='application/json'; $args.Body=($body | ConvertTo-Json -Depth 12 -Compress) }
 try {
  $r = Invoke-WebRequest @args
  $data=$null; if ($r.Content) { $data=$r.Content | ConvertFrom-Json }
  return @{Status=[int]$r.StatusCode; Data=$data}
 } catch {
  if (!$_.Exception.Response) { throw "Falha de transporte: $method $path" }
  $status=[int]$_.Exception.Response.StatusCode
  $data=$null
  try { $data=$_.ErrorDetails.Message | ConvertFrom-Json } catch {}
  return @{Status=$status; Data=$data}
 }
}
function Expect($r,[int[]]$codes) {
    if ($r.Status -notin $codes) {

        $mensagem = $r.Data.message

        if (-not $mensagem) {
            $mensagem = $r.Data.error
        }

        throw (
            "HTTP $($r.Status); " +
            "esperado $($codes -join '/'); " +
            "code=$($r.Data.code); " +
            "message=$mensagem"
        )
    }
}
function Assert-QA([bool]$ok,[string]$message) { if (!$ok) { throw $message } }
function Test-QA([string]$name,[scriptblock]$action) {
 try { & $action; $results.Add([pscustomobject]@{Perfil=$profile; Teste=$name; Resultado='PASS'; Detalhe='' }); Write-Host "PASS $profile - $name" -ForegroundColor Green }
 catch { $results.Add([pscustomobject]@{Perfil=$profile; Teste=$name; Resultado='FAIL'; Detalhe=$_.Exception.Message }); Write-Host "FAIL $profile - $name : $($_.Exception.Message)" -ForegroundColor Red }
}
function Skip-QA([string]$name) { $results.Add([pscustomobject]@{Perfil=$profile; Teste=$name; Resultado='SKIP'; Detalhe='Sem token ou pre-requisito'}); Write-Host "SKIP $profile - $name" -ForegroundColor Yellow }
function New-Body([string]$type,[string]$suffix) {
 return @{titulo="QA-G1-$run-$profile-$suffix"; tipo=$type; status='ABERTO'; dataEvento=[DateTime]::UtcNow.AddDays(7).ToString('o'); inscricaoInicio=[DateTime]::UtcNow.AddDays(1).ToString('o'); inscricaoFim=[DateTime]::UtcNow.AddDays(3).ToString('o'); valorInscricao=0; vagas=20; descricao='Fixture de QA'; gravacaoAtiva=$false}
}
# Tokens mantidos somente em memoria durante esta execucao.
$contasQA = New-Object 'System.Collections.Generic.List[object]'
$profile='Sem login'
Test-QA 'Criacao exige autenticacao' { $r=Call-Api POST '/api/eventos/contexto' '' (New-Body EVENTO 'anon'); Expect $r @(401,403) }
foreach ($profile in $Perfis) {
 $token=$null; $other=$null; $originalKey=$null; $selectedKey=$null
 try {
    $tipoEsperado = switch ($profile) {
        'Clube'      { @('CLUBE') }
        'Escolinha'  { @('ESCOLA', 'ESCOLINHA') }
        'Marca'      { @('MARCA') }
        'Federacao'  { @('FEDERACAO') }
        default      { @($profile.ToUpperInvariant()) }
    }

    $kindEsperado = if (
        $profile -in @(
            'Clube',
            'Escolinha',
            'Marca',
            'Federacao'
        )
    ) {
        'ORGANIZATION'
    }
    else {
        'PERSONAL'
    }

    # Procurar contextos de contas ja informadas, sem alterar o contexto ainda.
    $candidatos = @()
    foreach ($conta in $contasQA) {
        $consulta = Call-Api GET '/api/usuarios/me/contextos' $conta.Token
        if ($consulta.Status -ne 200) { continue }
        foreach ($c in @($consulta.Data.contexts)) {
            if (!$c -or $c.kind -ne $kindEsperado) { continue }
            $tipo = if ($c.kind -eq 'ORGANIZATION') { [string]$c.organizationType } else { [string]$c.tipoUsuario }
            if ($tipo.ToUpperInvariant() -in $tipoEsperado) {
                $candidatos += [pscustomobject]@{ Token=$conta.Token; Contexto=$c }
            }
        }
    }
    Write-Host "`n===== $profile =====" -ForegroundColor Cyan
    if ($candidatos.Count -gt 0) {
        for ($i=0; $i -lt $candidatos.Count; $i++) {
            $c = $candidatos[$i].Contexto
            Write-Host "$($i+1) - $($c.label) [$($c.key)]"
        }
        $escolha = Read-Host 'Numero do contexto (ENTER = informar outro JWT; P = pular)'
        if ($escolha -eq 'P') { Skip-QA 'Suite do perfil'; continue }
        if ($escolha) {
            $numero = 0
            if (-not [int]::TryParse($escolha,[ref]$numero) -or $numero -lt 1 -or $numero -gt $candidatos.Count) { throw 'Selecao invalida.' }
            $token = $candidatos[$numero-1].Token
            $selectedKey = [string]$candidatos[$numero-1].Contexto.key
        }
    }
    if (!$token) {
        $token = Read-Token $profile
        if (!$token) { Skip-QA 'Suite do perfil'; continue }
    }
    $ctx = Call-Api GET '/api/usuarios/me/contextos' $token
    Expect $ctx @(200)
    $originalKey = [string]$ctx.Data.activeContext.key
    if (!$originalKey) { throw 'Nenhum contexto original ativo; nao sera feita troca automatica.' }
    if (@($contasQA | Where-Object { $_.Token -ceq $token }).Count -eq 0) {
        $contasQA.Add([pscustomobject]@{Token=$token})
    }
    $opcoes = @($ctx.Data.contexts | Where-Object {
        $tipo = if ($_.kind -eq 'ORGANIZATION') { [string]$_.organizationType } else { [string]$_.tipoUsuario }
        $_.kind -eq $kindEsperado -and $tipo.ToUpperInvariant() -in $tipoEsperado
    })
    if ($opcoes.Count -eq 0) { throw "A conta nao possui contexto $profile disponivel." }
    if (!$selectedKey) {
        if ($opcoes.Count -eq 1) { $selectedKey = [string]$opcoes[0].key }
        else {
            for ($i=0; $i -lt $opcoes.Count; $i++) { Write-Host "$($i+1) - $($opcoes[$i].label) [$($opcoes[$i].key)]" }
            $escolha = Read-Host 'Escolha a organizacao/perfil pelo numero'
            $numero = 0
            if (-not [int]::TryParse($escolha,[ref]$numero) -or $numero -lt 1 -or $numero -gt $opcoes.Count) { throw 'Selecao invalida.' }
            $selectedKey = [string]$opcoes[$numero-1].key
        }
    }
    if ($selectedKey -cnotin @($opcoes | ForEach-Object { $_.key })) { throw 'Contexto selecionado nao esta mais disponivel.' }
    if ($originalKey -cne $selectedKey) {
        $troca = Call-Api PATCH '/api/usuarios/me/contexto-ativo' $token @{contextKey=$selectedKey}
        Expect $troca @(200)
        Assert-QA ($troca.Data.activeContext.key -ceq $selectedKey) 'PATCH retornou contexto diferente.'
    }
    $ctx = Call-Api GET '/api/usuarios/me/contextos' $token
    Expect $ctx @(200)
    $ativo = $ctx.Data.activeContext
    Assert-QA ($ativo.key -ceq $selectedKey) 'Contexto confirmado pelo GET difere do selecionado.'
    $perms = Call-Api GET '/api/permissoes/me' $token
    Expect $perms @(200)
    $tipoAtual = if ($ativo.kind -eq 'ORGANIZATION') { [string]$ativo.organizationType } else { [string]$ativo.tipoUsuario }

    Write-Host "`nContexto identificado pelo servidor:" `
        -ForegroundColor Cyan

    $ativo |
        Select-Object `
            key, `
            label, `
            kind, `
            tipoUsuario, `
            organizationType, `
            organizationRole |
        Format-List

    if (
        $ativo.kind -ne $kindEsperado -or
        $tipoAtual.ToUpperInvariant() -notin $tipoEsperado
    ) {
        throw (
            "CONTEXTO_INCORRETO: " +
            "Esperado=$($tipoEsperado -join '/'); " +
            "KindEsperado=$kindEsperado; " +
            "Atual=$tipoAtual; " +
            "KindAtual=$($ativo.kind)"
        )
    }

    if (
        $perms.Data.permissions.CRIAR_EVENTO -ne $true
    ) {
        throw "O contexto selecionado nao possui CRIAR_EVENTO."
    }

    Write-Host "CONTEXTO E PERMISSAO DE EVENTOS OK" `
        -ForegroundColor Green

    Write-Host (
        "CRIAR_AULA_AO_VIVO: " +
        $perms.Data.permissions.CRIAR_AULA_AO_VIVO
    )
 $other=Read-Token 'OUTRO usuario sem acesso a este contexto (opcional)'
 if ($other) {
    # A lista de contextos deve excluir o contexto alvo; a mesma conta nao serve como terceiro.
    $outroCtx = Call-Api GET '/api/usuarios/me/contextos' $other
    Expect $outroCtx @(200)
    if (($other -ceq $token) -or (($selectedKey -like 'organization:*') -and ($selectedKey -cin @($outroCtx.Data.contexts | ForEach-Object { $_.key })))) {
        throw 'Use uma conta distinta, sem acesso a organizacao testada.'
    }
    $meId = Get-TokenAccountId $token
    $outroId = Get-TokenAccountId $other
    if ($meId -eq $outroId) { throw 'O token de terceiro pertence a mesma conta.' }
 }
 $liveAnswer=Read-Host 'Este perfil deve possuir CRIAR_AULA_AO_VIVO? (s/n; ENTER pula lives)'
 if (
    $liveAnswer -eq 's' -and
    $perms.Data.permissions.CRIAR_AULA_AO_VIVO -ne $true
) {
    throw "O contexto selecionado nao possui CRIAR_AULA_AO_VIVO."
}

if (
    $liveAnswer -eq 'n' -and
    $perms.Data.permissions.CRIAR_AULA_AO_VIVO -eq $true
) {
    throw "O contexto selecionado possui CRIAR_AULA_AO_VIVO. Revise a resposta."
}
 $confirmacao = Call-Api GET '/api/usuarios/me/contextos' $token
 Expect $confirmacao @(200)
 Assert-QA ($confirmacao.Data.activeContext.key -ceq $selectedKey) 'Contexto mudou durante a preparacao; nenhuma fixture criada nesta rodada.'
 $id=$null; $aulaId=$null
 Test-QA 'Listagem autenticada' { $r=Call-Api GET '/api/eventos/contexto' $token; Expect $r @(200) }
 Test-QA 'Data passada recusada' { $b=New-Body EVENTO 'passado'; $b.dataEvento=[DateTime]::UtcNow.AddDays(-1).ToString('o'); Expect (Call-Api POST '/api/eventos/contexto' $token $b) @(400) }
 Test-QA 'Inscricoes invertidas recusadas' { $b=New-Body EVENTO 'datas'; $b.inscricaoInicio=[DateTime]::UtcNow.AddDays(4).ToString('o'); Expect (Call-Api POST '/api/eventos/contexto' $token $b) @(400) }
 Test-QA 'Convidado em evento comum recusado' { $b=New-Body EVENTO 'convidado'; $b.convidados=@(@{nome='QA Externo'}); Expect (Call-Api POST '/api/eventos/contexto' $token $b) @(400) }
 # Atribuicoes precisam ocorrer fora do escopo filho de Test-QA.
 $b=New-Body EVENTO 'normal'
 $r=Call-Api POST '/api/eventos/contexto' $token $b
 if ($r.Status -eq 201 -and $r.Data.id) { $id=[string]$r.Data.id; $created.Add([pscustomobject]@{Perfil=$profile; Tipo='Evento'; Id=$id}); }
 Test-QA 'Criar evento gratuito' { Expect $r @(201); Assert-QA ([bool]$id) 'Sem ID de evento' }
 if ($id) {
  $path="/api/eventos/contexto/$id"
  Test-QA 'Duplicidade recusada' { Expect (Call-Api POST '/api/eventos/contexto' $token $b) @(409) }
  Test-QA 'Editar titulo e preservar inscricoes' { $before=Call-Api GET $path $token; Expect $before @(200); Expect (Call-Api PUT $path $token @{titulo="$($b.titulo)-editado"}) @(200); $after=Call-Api GET $path $token; Expect $after @(200); Assert-QA ($after.Data.titulo -eq "$($b.titulo)-editado") 'Titulo nao persistido'; Assert-QA ($after.Data.inscricaoInicio -eq $before.Data.inscricaoInicio -and $after.Data.inscricaoFim -eq $before.Data.inscricaoFim) 'Datas mudaram' }
  Test-QA 'Preco imutavel' { Expect (Call-Api PUT $path $token @{valorInscricao=1}) @(400) }
  if ($other) { Test-QA 'Outro usuario nao edita' { Expect (Call-Api PUT $path $other @{titulo='QA tentativa negada'}) @(403,404) }; Test-QA 'Outro usuario nao arquiva' { Expect (Call-Api POST "$path/arquivar" $other @{}) @(403,404) } } else { Skip-QA 'Autorizacao cruzada' }
  Test-QA 'Cancelar evento' { Expect (Call-Api POST "$path/cancelar" $token @{}) @(200); $a=Call-Api GET $path $token; Expect $a @(200); Assert-QA ($a.Data.status -eq 'CANCELADO') 'Status incorreto' }
  Test-QA 'Evento cancelado nao editavel' { Expect (Call-Api PUT $path $token @{titulo='QA proibido'}) @(409) }
  Test-QA 'Arquivar evento' { Expect (Call-Api POST "$path/arquivar" $token @{}) @(200) }
  Test-QA 'Arquivado fora da listagem e detalhe publico' { $a=Call-Api GET '/api/eventos/contexto' $token; Expect $a @(200); Assert-QA ($id -notin @($a.Data.items | ForEach-Object {$_.id})) 'Evento ainda listado'; Expect (Call-Api GET "/api/eventos/$id" '') @(404); Expect (Call-Api PUT $path $token @{titulo='QA proibido'}) @(403,404) }
 } else { Skip-QA 'Ciclo de evento (criacao falhou)' }
 if ($liveAnswer -eq 'n') { Test-QA 'Perfil sem permissao nao cria live vinculada' { Expect (Call-Api POST '/api/eventos/contexto' $token (New-Body AULA_AO_VIVO 'negada')) @(403) }; continue }
 if ($liveAnswer -ne 's') { Skip-QA 'Suite lives'; continue }
 $b=New-Body AULA_AO_VIVO 'live'; $b.convidados=@(@{nome='QA Externo'; descricao='Fixture'; usuarioId=$null}); $b.dataFim=[DateTime]::UtcNow.AddDays(8).ToString('o')
 $r=Call-Api POST '/api/eventos/contexto' $token $b
 $id=[string]$r.Data.id; $aulaId=[string]$r.Data.aulaAoVivoId
 if ($id) { $created.Add([pscustomobject]@{Perfil=$profile; Tipo='EventoLive'; Id=$id; AulaId=$aulaId}) }
 Test-QA 'Criar evento com live e convidado' { Expect $r @(201); Assert-QA ([bool]($id -and $aulaId)) 'IDs ausentes' }
 if ($id -and $aulaId) {
  $path="/api/eventos/contexto/$id"; $ap="/api/aulas-ao-vivo/$aulaId"
  Test-QA 'Convidado persistido e replay indisponivel' { $a=Call-Api GET $path $token; Expect $a @(200); Assert-QA (@($a.Data.convidados | Where-Object {$_.nome -eq 'QA Externo'}).Count -eq 1) 'Convidado ausente'; $live=Call-Api GET $ap $token; Expect $live @(200); Assert-QA ($live.Data.item.replayDisponivel -eq $false) 'Replay indevido' }
  Test-QA 'Editar evento sincroniza live e preserva convidado' { Expect (Call-Api PUT $path $token @{titulo="$($b.titulo)-editado"}) @(200); $a=Call-Api GET $ap $token; Expect $a @(200); Assert-QA ($a.Data.item.titulo -eq "$($b.titulo)-editado") 'Titulo da live divergente'; $e=Call-Api GET $path $token; Expect $e @(200); Assert-QA (@($e.Data.convidados | Where-Object {$_.nome -eq 'QA Externo'}).Count -eq 1) 'Convidado perdido' }
  Test-QA 'Editar vagas de live vinculada' {
        Expect (
            Call-Api PUT $path $token @{
                vagas = 30
            }
        ) @(200)

        $a = Call-Api GET $path $token

        Expect $a @(200)

        Assert-QA `
            ($a.Data.vagas -eq 30) `
            'Quantidade de vagas nao persistida'
    }

    Test-QA 'Local de live vinculada imutavel' {
        Expect (
            Call-Api PUT $path $token @{
                local = 'QA Local indevido'
            }
        ) @(400)
    }

    Test-QA 'Link invalido recusado' {
        Expect (
            Call-Api PUT $path $token @{
                linkInscricao = 'http://example.com/qa'
            }
        ) @(400)
    }

    Test-QA 'Editar link externo da live vinculada' {
        $link = 'https://example.com/qa'

        Expect (
            Call-Api PUT $path $token @{
                linkInscricao = $link
            }
        ) @(200)

        $a = Call-Api GET $path $token

        Expect $a @(200)

        Assert-QA `
            ($a.Data.linkInscricao -eq $link) `
            'Link nao persistido'
    }
  Test-QA 'Live vinculada aceita 1000 vagas' {
        Expect (
            Call-Api PUT $path $token @{
                vagas = 1000
            }
        ) @(200)

        $a = Call-Api GET $path $token

        Expect $a @(200)

        Assert-QA `
            ($a.Data.vagas -eq 1000) `
            'Limite de 1000 vagas nao persistido'
    }

    Test-QA 'Live vinculada recusa 1001 vagas' {
        Expect (
            Call-Api PUT $path $token @{
                vagas = 1001
            }
        ) @(400)
    }

    Test-QA 'Live vinculada recusa vagas booleanas' {
        Expect (
            Call-Api PUT $path $token @{
                vagas = $true
            }
        ) @(400)
    }

  if ($other) {
    Test-QA 'Inscricao antes do prazo recusada' {

            Expect (
                Call-Api PUT $path $token @{
                    linkInscricao = $null
                }
            ) @(200)

            Expect (
                Call-Api POST `
                    "/api/learning/eventos/aulas/$aulaId/comprar" `
                    $other `
                    @{}
            ) @(409)
        }
    }
    else {
        Skip-QA 'Inscricao antes do prazo'
    }
  Test-QA 'Edicao direta de live vinculada recusada' { Expect (Call-Api PUT $ap $token @{titulo='QA proibido'; dataInicio=$b.dataEvento}) @(409) }
  Test-QA 'Cancelar evento cancela live' { Expect (Call-Api POST "$path/cancelar" $token @{}) @(200); $a=Call-Api GET $ap $token; Expect $a @(200); Assert-QA ($a.Data.item.status -eq 'CANCELADA') 'Live nao cancelada' }
  Test-QA 'Arquivar evento remove live das minhas' { Expect (Call-Api POST "$path/arquivar" $token @{}) @(200); $a=Call-Api GET '/api/aulas-ao-vivo/minhas' $token; Expect $a @(200); Assert-QA ($aulaId -notin @($a.Data.items | ForEach-Object {$_.id})) 'Live ainda listada'; Expect (Call-Api GET $ap $token) @(404) }
 } else { Skip-QA 'Ciclo vinculado' }
 $b=New-Body AULA_AO_VIVO 'avulsa'
 $av=@{titulo=$b.titulo; dataInicio=$b.dataEvento; dataFim=[DateTime]::UtcNow.AddDays(8).ToString('o'); inscricaoInicio=$b.inscricaoInicio; inscricaoFim=$b.inscricaoFim; precoAcesso=0; acessoPago=$false; gravacaoAtiva=$false; replayDisponivel=$true; convidados=@(@{nome='QA Externo'})}
 $r=Call-Api POST '/api/aulas-ao-vivo' $token $av; $aulaId=[string]$r.Data.item.id
 if ($aulaId) { $created.Add([pscustomobject]@{Perfil=$profile; Tipo='LiveAvulsa'; Id=$aulaId}) }
 Test-QA 'Criar live avulsa' { Expect $r @(201); Assert-QA ([bool]$aulaId) 'Sem ID de live' }
 if ($aulaId) {
  $ap="/api/aulas-ao-vivo/$aulaId"
  Test-QA 'Payload nao libera replay antecipado' { $a=Call-Api GET $ap $token; Expect $a @(200); Assert-QA ($a.Data.item.replayDisponivel -eq $false) 'Replay liberado pelo payload' }
  Test-QA 'Editar live avulsa' { Expect (Call-Api PUT $ap $token @{titulo="$($av.titulo)-editado"; dataInicio=$av.dataInicio}) @(200); $a=Call-Api GET $ap $token; Expect $a @(200); Assert-QA ($a.Data.item.titulo -eq "$($av.titulo)-editado") 'Titulo nao persistido' }
  Test-QA 'Editar vagas de live avulsa' {
        Expect (
            Call-Api PUT $ap $token @{
                vagas = 15
            }
        ) @(200)

        $a = Call-Api GET $ap $token

        Expect $a @(200)

        Assert-QA `
            ($a.Data.item.vagas -eq 15) `
            'Vagas da live avulsa nao persistidas'

        Assert-QA `
            ($null -ne $a.Data.item.dataFim) `
            'Data final foi removida indevidamente'

        Assert-QA `
            (
                ([DateTimeOffset]$a.Data.item.dataFim).ToUnixTimeMilliseconds() `
                -eq
                ([DateTimeOffset]$av.dataFim).ToUnixTimeMilliseconds()
            ) `
            'Data final foi alterada indevidamente'
    }

    Test-QA 'Live avulsa aceita 1000 vagas' {
        Expect (
            Call-Api PUT $ap $token @{
                vagas = 1000
            }
        ) @(200)

        $a = Call-Api GET $ap $token

        Expect $a @(200)

        Assert-QA `
            ($a.Data.item.vagas -eq 1000) `
            'Limite de 1000 vagas nao persistido'
    }

    Test-QA 'Live avulsa recusa 1001 vagas' {
        Expect (
            Call-Api PUT $ap $token @{
                vagas = 1001
            }
        ) @(400)
    }

    Test-QA 'Live avulsa recusa vagas booleanas' {
        Expect (
            Call-Api PUT $ap $token @{
                vagas = $true
            }
        ) @(400)
    }

    Test-QA 'Vagas negativas recusadas' {
        Expect (
            Call-Api PUT $ap $token @{
                vagas = -1
            }
        ) @(400)
    }

    Test-QA 'Vagas fracionadas recusadas' {
        Expect (
            Call-Api PUT $ap $token @{
                vagas = 2.5
            }
        ) @(400)
    }

    Test-QA 'Preco da live avulsa imutavel' {
        Expect (
            Call-Api PUT $ap $token @{
                precoAcesso = 50
            }
        ) @(400)
    }

    Test-QA 'Replay da live avulsa imutavel' {
        Expect (
            Call-Api PUT $ap $token @{
                replayDisponivel = $true
            }
        ) @(400)
    }

    Test-QA 'Editar link externo da live avulsa' {
        $link = 'https://example.com/qa'

        Expect (
            Call-Api PUT $ap $token @{
                linkInscricao = $link
            }
        ) @(200)

        $a = Call-Api GET $ap $token

        Expect $a @(200)

        Assert-QA `
            ($a.Data.item.linkInscricao -eq $link) `
            'Link externo nao persistido'
    }

    Test-QA 'Remover link externo sem participantes' {
        Expect (
            Call-Api PUT $ap $token @{
                linkInscricao = $null
            }
        ) @(200)

        $a = Call-Api GET $ap $token

        Expect $a @(200)

        Assert-QA `
            ($null -eq $a.Data.item.linkInscricao) `
            'Link externo nao removido'
    }
  Test-QA 'Cancelar live avulsa' { Expect (Call-Api POST "$ap/cancelar" $token @{}) @(200); $a=Call-Api GET $ap $token; Expect $a @(200); Assert-QA ($a.Data.item.status -eq 'CANCELADA') 'Status incorreto' }
  Test-QA 'Arquivar live avulsa' { Expect (Call-Api DELETE $ap $token) @(200); Expect (Call-Api GET $ap $token) @(404) }
    if ($other) {
        Test-QA 'Live arquivada nao permite nova aquisicao' {
            Expect (
                Call-Api POST `
                    "/api/learning/eventos/aulas/$aulaId/comprar" `
                    $other `
                    @{}
            ) @(404,409,410)
        }
    }
    else {
        Skip-QA 'Aquisicao de live arquivada'
    }
 } else { Skip-QA 'Ciclo avulsa' }
 } catch {
    $results.Add([pscustomobject]@{Perfil=$profile; Teste='Preparacao ou execucao da suite'; Resultado='FAIL'; Detalhe=$_.Exception.Message})
    Write-Host "FAIL $profile - $($_.Exception.Message)" -ForegroundColor Red
 } finally {
    if ($token -and $originalKey -and $selectedKey -and $originalKey -cne $selectedKey) {
        try {
            $atual = Call-Api GET '/api/usuarios/me/contextos' $token
            Expect $atual @(200)
            if ($atual.Data.activeContext.key -ceq $selectedKey) {
                $restaurar = Call-Api PATCH '/api/usuarios/me/contexto-ativo' $token @{contextKey=$originalKey}
                Expect $restaurar @(200)
                Assert-QA ($restaurar.Data.activeContext.key -ceq $originalKey) 'Contexto original nao confirmado.'
                Write-Host 'Contexto original restaurado.' -ForegroundColor Cyan
            } elseif ($atual.Data.activeContext.key -cne $originalKey) {
                throw 'Contexto alterado externamente; restauracao automatica ignorada.'
            }
        } catch {
            $results.Add([pscustomobject]@{Perfil=$profile; Teste='Restaurar contexto original'; Resultado='FAIL'; Detalhe=$_.Exception.Message})
            Write-Host "FAIL restauracao de contexto: $($_.Exception.Message)" -ForegroundColor Red
        }
    }
    $token=$null; $other=$null
 }
}
$contasQA.Clear()
$candidatos=$null; $conta=$null
$report=Join-Path (Get-Location) "qa-grupo1-$run.json"
@{Execucao=$run; Resultados=@($results.ToArray()); RecursosCriados=@($created.ToArray())} | ConvertTo-Json -Depth 8 | Set-Content -Path $report -Encoding UTF8
$results | Group-Object Resultado | Select-Object Name,Count | Format-Table
Write-Host "Relatorio: $report"
Write-Host 'Fixtures ficam arquivadas; falhas podem deixar fixtures abertas. Nenhum registro preexistente e apagado.'
if (@($results | Where-Object {$_.Resultado -eq 'FAIL'}).Count -gt 0) { exit 1 }
if (@($results | Where-Object {$_.Resultado -eq 'SKIP'}).Count -gt 0) { exit 2 }
exit 0
