[CmdletBinding()]
param(
    [string]$BaseUrl = 'http://localhost',
    [switch]$IncludeBot
)

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$report = Join-Path $root "BCS-QA-$stamp.txt"

function Write-NotRun {
    param([string]$Name, [string]$Details)
    $line = "[NOT RUN] $Name :: $Details"
    Write-Host $line -ForegroundColor Cyan
    Add-Content -Path $report -Value $line -Encoding UTF8
}

function Write-Result {
    param(
        [string]$Name,
        [bool]$Ok,
        [string]$Details
    )

    if ($Ok) {
        $status = 'PASS'
        $color = 'Green'
    }
    else {
        $status = 'FAIL'
        $color = 'Yellow'
    }

    $line = "[$status] $Name :: $Details"
    Write-Host $line -ForegroundColor $color
    Add-Content -Path $report -Value $line -Encoding UTF8
}

"BCS release diagnostics $(Get-Date -Format o)" | Set-Content -Path $report -Encoding UTF8
Write-Host "BCS diagnostics. Root: $root" -ForegroundColor Cyan

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Result -Name 'Docker CLI' -Ok $false -Details 'Docker не найден. Установите Docker Desktop и повторите.'
    Write-Host "Отчёт: $report"
    exit 2
}

$dockerInfo = docker info 2>&1
Write-Result -Name 'Docker Engine' -Ok ($LASTEXITCODE -eq 0) -Details (($dockerInfo | Select-Object -Last 2) -join ' ')
if ($LASTEXITCODE -ne 0) {
    Write-Host "Отчёт: $report"
    exit 2
}

$compose = docker compose config 2>&1
Write-Result -Name 'Compose config' -Ok ($LASTEXITCODE -eq 0) -Details (($compose | Select-Object -Last 3) -join ' ')
if ($LASTEXITCODE -ne 0) {
    Write-Host "Проверьте .env и отчёт: $report"
    exit 2
}

$ps = docker compose ps --format json 2>&1
Write-Result -Name 'Compose services' -Ok ($LASTEXITCODE -eq 0) -Details 'Список контейнеров записан ниже в отчёт'
Add-Content -Path $report -Value ($ps -join "`n")

$mysql = docker compose exec -T mysql mysqladmin ping -h 127.0.0.1 2>&1
Write-Result -Name 'MySQL' -Ok ($LASTEXITCODE -eq 0) -Details (($mysql -join ' ').Trim())

$redis = docker compose exec -T redis sh -lc 'redis-cli ping' 2>&1
$redisOk = ($LASTEXITCODE -eq 0) -and (($redis -join '') -match 'PONG')
Write-Result -Name 'Redis' -Ok $redisOk -Details (($redis -join ' ').Trim())

$artisan = docker compose exec -T backend php artisan migrate:status --no-ansi 2>&1
Write-Result -Name 'Laravel migrations' -Ok ($LASTEXITCODE -eq 0) -Details (($artisan | Select-Object -Last 2) -join ' ')
Add-Content -Path $report -Value ($artisan -join "`n")

try {
    $home = Invoke-WebRequest -Uri $BaseUrl -TimeoutSec 10 -UseBasicParsing
    Write-Result -Name 'HTTP homepage' -Ok ($home.StatusCode -eq 200) -Details "HTTP $($home.StatusCode)"
}
catch {
    Write-Result -Name 'HTTP homepage' -Ok $false -Details $_.Exception.Message
}

try {
    $apiUrl = "$($BaseUrl.TrimEnd('/'))/api/health"
    $api = Invoke-WebRequest -Uri $apiUrl -TimeoutSec 10 -UseBasicParsing
    Write-Result -Name 'API health' -Ok ($api.StatusCode -eq 200) -Details "HTTP $($api.StatusCode)"
}
catch {
    Write-Result -Name 'API health' -Ok $false -Details $_.Exception.Message
}

$envText = ''
if (Test-Path '.env') {
    $envText = Get-Content '.env' -Raw
}

# Manual VKS links do not require Yandex Telemost OAuth configuration.
Write-NotRun -Name 'Manual VKS link workflow' -Details 'Требуется вход под обычным пользователем и администратором, создание тестовой встречи и проверка уведомлений в интерфейсе. Скрипт не выдаёт PASS без этого сценария.'
$hasMaxToken = $envText -match '(?m)^MAX_BOT_TOKEN=.+

Write-Host "`nDiagnostics complete. Report: $report" -ForegroundColor Cyan
Write-Host "The script does not change or delete the database or Docker volumes."

Write-Result -Name 'MAX token configured (delivery not tested)' -Ok $hasMaxToken -Details 'Проверено только наличие настройки; фактическая доставка требует тестового сообщения в чат организации.'

Write-Host "`nDiagnostics complete. Report: $report" -ForegroundColor Cyan
Write-Host "The script does not change or delete the database or Docker volumes."
