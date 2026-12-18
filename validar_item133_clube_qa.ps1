param(
  [string]$AulaId = 'd0d457d6-3970-4e00-a8af-9dc09474f274',
  [string]$EventoId = '1e2e4f62-065d-473a-b21a-7b98b2298006',
  [string]$ApiBase = 'http://localhost:3001',
  [int]$MonitorarSegundos = 0,
  [int]$IntervaloSegundos = 12
)
$ErrorActionPreference = 'Stop'
if ($AulaId -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' -or
    $EventoId -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') {
  throw 'IDs invalidos: forneca UUIDs completos.'
}
if ($MonitorarSegundos -lt 0 -or $MonitorarSegundos -gt 900) { throw 'MonitorarSegundos deve estar entre 0 e 900.' }
if ($IntervaloSegundos -lt 2 -or $IntervaloSegundos -gt 60) { throw 'IntervaloSegundos deve estar entre 2 e 60.' }
function Query-QA([string]$Sql) {
  $guard = @'
BEGIN READ ONLY;
DO $$ BEGIN
  IF current_database() <> 'footera_billing_qa' THEN
    RAISE EXCEPTION 'BANCO_QA_INCORRETO';
  END IF;
END $$;
'@
  $cmd = $guard + "`n" + $Sql + "`nCOMMIT;"
  $output = $cmd | docker exec -i footera-db psql -X -v ON_ERROR_STOP=1 -U postgres -d footera_billing_qa 2>&1
  if ($LASTEXITCODE -ne 0) { throw "Falha na consulta ao banco QA: $output" }
  return $output
}
function Test-Api([string]$Path) {
  try {
    $r = Invoke-WebRequest -Uri ($ApiBase.TrimEnd('/') + $Path) -UseBasicParsing -TimeoutSec 15
    return [pscustomobject]@{ Http = [int]$r.StatusCode; Body = ($r.Content | ConvertFrom-Json) }
  } catch { throw "Falha em $Path : $($_.Exception.Message)" }
}
Write-Host "=== PRE-FLIGHT: BANCO E VINCULO (SOMENTE LEITURA) ===" -ForegroundColor Cyan
$sql = @'
SELECT e.id AS "eventoId", e.tipo, e."aulaAoVivoId", a.status AS "statusAula",
 a."contextoKind", a."contextoTipo", a."contextoOrganizacaoId", a."contextoLegacyOrganizationId",
 a."metodologiaId", a."metodologiaAvulsaId"
FROM public."Evento" e JOIN public."AulaAoVivo" a ON a.id=e."aulaAoVivoId"
WHERE e.id='__EVENTO__' AND a.id='__AULA__';
'@
Query-QA ($sql.Replace('__EVENTO__',$EventoId).Replace('__AULA__',$AulaId)) | Out-Host
Write-Host "=== API PUBLICA ===" -ForegroundColor Cyan
$aula = Test-Api "/api/learning/eventos/aulas/$AulaId"
$evento = Test-Api "/api/eventos/$EventoId"
[pscustomobject]@{
  AulaHTTP=$aula.Http; EventoHTTP=$evento.Http;
  AulaId=$aula.Body.item.id; AulaStatus=$aula.Body.item.status;
  Preco=$aula.Body.item.acesso.preco; AcessoPublico=$aula.Body.item.acesso.temAcesso;
  EventoTipo=$evento.Body.tipo; EventoAulaId=$evento.Body.aulaAoVivoId
} | Format-List
if ($aula.Http -ne 200 -or $evento.Http -ne 200 -or
    [string]$evento.Body.aulaAoVivoId -ne $AulaId -or
    [string]$aula.Body.item.id -ne $AulaId -or
    [string]$evento.Body.tipo -ne 'AULA_AO_VIVO') { throw 'FALHA_VINCULO_OU_API' }
Write-Host 'VINCULO_E_API_APROVADOS' -ForegroundColor Green
Write-Host "=== NEGATIVO: SEM TOKEN NAO PODE REGISTRAR PRESENCA ===" -ForegroundColor Cyan
try {
  $r = Invoke-WebRequest -Uri ($ApiBase.TrimEnd('/') + "/api/aulas-ao-vivo/$AulaId/presenca") -Method POST -ContentType 'application/json' -Body '{"reproduzindo":true}' -UseBasicParsing -TimeoutSec 15
  throw "FALHA_SEGURANCA: presenca sem token retornou HTTP $($r.StatusCode)"
} catch [System.Net.WebException] {
  $http = [int]$_.Exception.Response.StatusCode
  Write-Host "Presenca sem token: HTTP $http" 
  if ($http -ne 401 -and $http -ne 403) { throw "Resposta inesperada para presenca sem token: HTTP $http" }
}
Write-Host 'AUTENTICACAO_BASICA_APROVADA' -ForegroundColor Green
Write-Host '=== PRESENCA E PROGRESSO GRAVADOS (SOMENTE LEITURA) ===' -ForegroundColor Cyan
$sql = @'
SELECT a.id, a.status, a."replayDisponivel", (a."videoGravadoUrl" IS NOT NULL) AS "possuiVideo",
 p."usuarioId", ROUND(p."segundosAoVivoAcumulados"::numeric,2) AS "segundos",
 p."ultimoPingReproduzindo", p."ultimoPingEm", p."saiuEm"
FROM public."AulaAoVivo" a LEFT JOIN public."AulaAoVivoPresenca" p ON p."aulaAoVivoId"=a.id
WHERE a.id='__AULA__' ORDER BY p."ultimoPingEm" DESC NULLS LAST;
SELECT "usuarioId", "posicaoSegundos", "duracaoSegundos", concluido, "trechosAssistidos"
FROM public."AulaAoVivoProgressoVideo" WHERE "aulaAoVivoId"='__AULA__';
'@
Query-QA ($sql.Replace('__AULA__',$AulaId)) | Out-Host
if ($MonitorarSegundos -gt 0) {
  Write-Host "=== MONITORANDO O BANCO POR $MonitorarSegundos SEGUNDOS ===" -ForegroundColor Cyan
  $deadline = (Get-Date).AddSeconds($MonitorarSegundos)
  while ((Get-Date) -lt $deadline) {
    $q = @'
SELECT now() AS "momento", "usuarioId", ROUND("segundosAoVivoAcumulados"::numeric,1) AS "segundos",
 "ultimoPingReproduzindo", "ultimoPingEm", "saiuEm"
FROM public."AulaAoVivoPresenca" WHERE "aulaAoVivoId"='__AULA__'
ORDER BY "ultimoPingEm" DESC;
'@
    Query-QA ($q.Replace('__AULA__',$AulaId)) | Out-Host
    Start-Sleep -Seconds $IntervaloSegundos
  }
}
Write-Host 'QA_LEITURA_E_AUTENTICACAO_APROVADOS' -ForegroundColor Green
Write-Host 'NAO_TESTADOS: inicio real IVS, 300s de reproducao legitima, replay, pontuacao de metodologia e concorrencia de primeira conclusao.' -ForegroundColor Yellow
