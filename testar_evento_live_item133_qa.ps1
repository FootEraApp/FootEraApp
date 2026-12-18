param(
  [string]$AulaId = "",
  [string]$EventoId = "",
  [string]$ApiBase = "http://localhost:3001"
)
$ErrorActionPreference = "Stop"
$db = 'footera_billing_qa'
$check = @'
DO $$ BEGIN
 IF current_database() <> 'footera_billing_qa' THEN
   RAISE EXCEPTION 'BANCO_QA_INCORRETO';
 END IF;
END $$;
'@
function Run-QA([string]$sql) {
  $check + "`n" + $sql | docker exec -i footera-db psql -X -v ON_ERROR_STOP=1 -U postgres -d $db
  if ($LASTEXITCODE -ne 0) { throw 'CONSULTA_QA_FALHOU' }
}
Write-Host "=== BANCO QA: EVENTOS E LIVES ===" -ForegroundColor Cyan
Run-QA @'
SELECT e.id AS "eventoId", e.titulo, e.tipo, e."clubeId", e."escolinhaId",
 e."aulaAoVivoId", a.status AS "statusAula", a."contextoKind", a."contextoTipo",
 a."contextoOrganizacaoId", a."contextoLegacyOrganizationId"
FROM public."Evento" e
LEFT JOIN public."AulaAoVivo" a ON a.id = e."aulaAoVivoId"
WHERE e.tipo = 'AULA_AO_VIVO'
ORDER BY e."dataEvento" DESC LIMIT 15;
'@
if ($AulaId) {
 if ($AulaId -notmatch '^[0-9a-fA-F-]{36}$') { throw 'AULA_ID_INVALIDO' }
 Write-Host "=== STATUS, PRESENCA E REPLAY DA AULA ===" -ForegroundColor Cyan
 $sql = @'
SELECT id,titulo,status,"replayDisponivel",
 ("videoGravadoUrl" IS NOT NULL AND BTRIM("videoGravadoUrl") <> '') AS "temVideo",
 "metodologiaId","metodologiaAvulsaId","estruturaId","estruturaAvulsaId","itemId","itemAvulsaId"
FROM public."AulaAoVivo" WHERE id='__AULA_ID__';
SELECT "usuarioId",ROUND("segundosAoVivoAcumulados"::numeric,1) AS segundos,
 "ultimoPingReproduzindo","ultimoPingEm","saiuEm"
FROM public."AulaAoVivoPresenca" WHERE "aulaAoVivoId"='__AULA_ID__'
ORDER BY "ultimoPingEm" DESC;
SELECT "usuarioId",ROUND("posicaoSegundos"::numeric,1) AS posicao,
 "duracaoSegundos",concluido,"trechosAssistidos"
FROM public."AulaAoVivoProgressoVideo" WHERE "aulaAoVivoId"='__AULA_ID__';
'@
 Run-QA ($sql.Replace('__AULA_ID__',$AulaId))
 Write-Host "=== API: AULA PUBLICA (SEM TOKEN) ===" -ForegroundColor Cyan
 try {
  $url = "$($ApiBase.TrimEnd('/'))/api/learning/eventos/aulas/$AulaId"
  $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 15
  $j = $response.Content | ConvertFrom-Json
  [pscustomobject]@{
   HTTP = [int]$response.StatusCode
   aulaId = $j.item.id
   status = $j.item.status
   preco = $j.item.acesso.preco
   temAcesso = $j.item.acesso.temAcesso
   replayDisponivel = $j.item.replayDisponivel
  } | Format-List
 } catch { Write-Warning "API: $($_.Exception.Message)" }
}
if ($EventoId) {
 if ($EventoId -notmatch '^[0-9a-fA-F-]{36}$') { throw 'EVENTO_ID_INVALIDO' }
 Write-Host "=== API: DETALHE DO EVENTO ===" -ForegroundColor Cyan
 try {
  $url = "$($ApiBase.TrimEnd('/'))/api/eventos/$EventoId"
  $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 15
  $j = $response.Content | ConvertFrom-Json
  [pscustomobject]@{
   HTTP = [int]$response.StatusCode
   eventoId = $j.id
   tipo = $j.tipo
   aulaAoVivoId = $j.aulaAoVivoId
  } | Format-List
 } catch { Write-Warning "API de evento: $($_.Exception.Message)" }
}
Write-Host 'AUDITORIA_QA_CONCLUIDA (SOMENTE LEITURA)' -ForegroundColor Green
