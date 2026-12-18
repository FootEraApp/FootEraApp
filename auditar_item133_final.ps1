param(
 [string]$AulaId = 'd0d457d6-3970-4e00-a8af-9dc09474f274',
 [string]$EventoId = '1e2e4f62-065d-473a-b21a-7b98b2298006',
 [string]$ApiBase = 'http://localhost:3001'
)
$ErrorActionPreference='Stop'
if ($AulaId -notmatch '^[0-9a-fA-F-]{36}$' -or $EventoId -notmatch '^[0-9a-fA-F-]{36}$') { throw 'IDs invalidos' }
$sql = @"
BEGIN READ ONLY;
DO `$`$ BEGIN IF current_database() <> 'footera_billing_qa' THEN RAISE EXCEPTION 'BANCO_QA_INCORRETO'; END IF; END `$`$;
SELECT 'VINCULO' AS etapa, e.id AS "eventoId",e.tipo,e.status AS "statusEvento",a.id AS "aulaId",a.status AS "statusAula",a."contextoTipo",(a."ivsChannelArn" IS NOT NULL) AS "canal",a."ivsRecordingStatus",a."replayDisponivel",(a."videoGravadoUrl" IS NOT NULL) AS "temReplay"
FROM public."Evento" e LEFT JOIN public."AulaAoVivo" a ON a.id=e."aulaAoVivoId" WHERE e.id='$EventoId' AND a.id='$AulaId';
SELECT 'PRESENCA' AS etapa, p."usuarioId",round(p."segundosAoVivoAcumulados"::numeric,2) AS segundos,p."ultimoPingReproduzindo",p."saiuEm" FROM public."AulaAoVivoPresenca" p WHERE p."aulaAoVivoId"='$AulaId' ORDER BY segundos DESC;
SELECT 'REPLAY' AS etapa, p."usuarioId",p.concluido,p."posicaoSegundos",p."duracaoSegundos",p."trechosAssistidos" FROM public."AulaAoVivoProgressoVideo" p WHERE p."aulaAoVivoId"='$AulaId';
COMMIT;
"@
Write-Host '=== QA PostgreSQL ===' -ForegroundColor Cyan
$sql | docker exec -i footera-db psql -X -v ON_ERROR_STOP=1 -U postgres -d footera_billing_qa
if ($LASTEXITCODE -ne 0) { throw 'AUDITORIA_SQL_FALHOU' }
Write-Host '=== API PUBLICA (resposta aninhada ou plana) ===' -ForegroundColor Cyan
$a = Invoke-RestMethod -Uri "$ApiBase/api/learning/eventos/aulas/$AulaId" -TimeoutSec 15
$aula = if ($a.item) { $a.item } elseif ($a.aula) { $a.aula } else { $a }
$e = Invoke-RestMethod -Uri "$ApiBase/api/eventos/$EventoId" -TimeoutSec 15
$evento = if ($e.item) { $e.item } elseif ($e.evento) { $e.evento } else { $e }
[pscustomobject]@{AulaId=$aula.id;Status=$aula.status;Acesso=$aula.acesso.temAcesso;PossuiURLStream=![string]::IsNullOrWhiteSpace([string]$aula.urlStream);ReplayDisponivel=$aula.replayDisponivel;ReplayExpirado=$aula.replayExpirado;PossuiURLReplay=![string]::IsNullOrWhiteSpace([string]$aula.videoGravadoUrl);EventoId=$evento.id;EventoTipo=$evento.tipo;AulaVinculada=$evento.aulaAoVivoId} | Format-List
if ([string]$evento.aulaAoVivoId -ne $AulaId) { throw 'VINCULO_INCORRETO' }
Write-Host 'AUDITORIA_CONCLUIDA: resultado de leitura; nao comprova pontuacao nem reproducao real' -ForegroundColor Green
