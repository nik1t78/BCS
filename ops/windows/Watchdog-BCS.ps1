$ErrorActionPreference = 'Continue'
$ProjectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$LogDir = Join-Path $ProjectRoot 'ops\logs'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$LogFile = Join-Path $LogDir 'watchdog.log'
function Write-Log($Message) { Add-Content -Path $LogFile -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $Message" }
Set-Location $ProjectRoot

try { docker info *> $null } catch { Write-Log 'Docker CLI unavailable.'; exit 1 }
if ($LASTEXITCODE -ne 0) { Write-Log 'Docker engine unavailable; startup task will retry.'; exit 1 }

# Compose reconciles stopped/missing core containers without rebuilding images.
docker compose up -d --remove-orphans *> $null
if ($LASTEXITCODE -ne 0) { Write-Log 'WARNING: compose reconciliation failed.'; exit 2 }

$containers = @('vks-backend','vks-nginx','vks-queue','vks-scheduler','vks-redis')
foreach ($name in $containers) {
    $exists = docker inspect $name 2>$null
    if ($LASTEXITCODE -ne 0) { Write-Log "Container missing after compose up: $name"; continue }
    $state = docker inspect --format '{{.State.Status}}' $name 2>$null
    $health = docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' $name 2>$null
    if ($state -ne 'running') {
        Write-Log "Container $name state=$state; compose will recreate it."
        docker compose up -d $name *> $null
    } elseif ($health -eq 'unhealthy') {
        Write-Log "Container $name is unhealthy; restarting container."
        docker restart $name *> $null
    }
}

# Never blindly restart MySQL because an unhealthy probe can be caused by a
# slow recovery or disk pressure. Report it and preserve database integrity.
$dbState = docker inspect --format '{{.State.Status}}' vks-mysql 2>$null
$dbHealth = docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' vks-mysql 2>$null
if ($dbState -ne 'running' -or $dbHealth -eq 'unhealthy') {
    Write-Log "CRITICAL: MySQL state=$dbState health=$dbHealth. No forced restart performed. Check disk and MySQL logs."
}

Write-Log 'Watchdog check completed.'
exit 0
