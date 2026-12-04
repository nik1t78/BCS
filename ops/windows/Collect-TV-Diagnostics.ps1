[CmdletBinding()]
param(
    [string]$BaseUrl = 'http://localhost',
    [string]$RoomId = '15'
)

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$report = Join-Path $root "BCS-TV-DIAGNOSTICS-$stamp.txt"

function Redact-Secrets {
    param([string]$Text)
    $safe = $Text
    $safe = [regex]::Replace($safe, '(?i)([?&]token=)[^&\s"''<>]+', '$1[REDACTED]')
    $safe = [regex]::Replace($safe, '(?i)(authorization\s*:\s*bearer\s+)[^\s"''<>]+', '$1[REDACTED]')
    $safe = [regex]::Replace($safe, '(?i)((?:APP_KEY|DB_PASSWORD|DB_ROOT_PASSWORD|REDIS_PASSWORD|MAX_BOT_TOKEN)\s*[=:]\s*)[^\s"''<>]+', '$1[REDACTED]')
    $safe = [regex]::Replace($safe, '(?i)((?:password|passwd|secret)\s*[=:]\s*)[^\s"''<>]+', '$1[REDACTED]')
    return $safe
}

function Add-Report {
    param([string]$Title, [object]$Value)
    Add-Content -Path $report -Value ([Environment]::NewLine + "===== $Title =====") -Encoding UTF8
    $safe = Redact-Secrets (($Value | Out-String).TrimEnd())
    if ([string]::IsNullOrWhiteSpace($safe)) { $safe = '(нет вывода)' }
    Add-Content -Path $report -Value $safe -Encoding UTF8
    Write-Host "Собрано: $Title"
}

"BCS TV diagnostics $(Get-Date -Format o)" | Set-Content -Path $report -Encoding UTF8
Add-Report 'Project' @("Path: $root", "Base URL: $BaseUrl", "Room: $RoomId")

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Add-Report 'Docker' 'Docker CLI не найден.'
    Write-Host "Отчёт: $report"
    exit 2
}

$info = docker info 2>&1
$dockerExit = $LASTEXITCODE
Add-Report 'Docker Engine' $info
if ($dockerExit -ne 0) {
    Write-Host 'Docker Engine не запущен. Отчёт сохранён.'
    Write-Host "Отчёт: $report"
    exit 2
}

$compose = docker compose ps 2>&1
Add-Report 'Docker Compose services' $compose

$routes = docker compose exec -T backend php artisan route:list --path=tv --no-ansi 2>&1
Add-Report 'TV routes' $routes

$diagnose = docker compose exec -T backend php artisan tv:diagnose $RoomId --no-ansi 2>&1
Add-Report "Laravel tv:diagnose $RoomId" $diagnose

$backendLogs = docker compose logs --since=30m --tail=250 backend 2>&1
Add-Report 'Backend logs (last 30 minutes)' $backendLogs

$nginxLogs = docker compose logs --since=30m --tail=150 nginx 2>&1
Add-Report 'Nginx logs (last 30 minutes)' $nginxLogs

try {
    $health = Invoke-WebRequest -Uri "$($BaseUrl.TrimEnd('/'))/api/health" -TimeoutSec 10 -UseBasicParsing
    Add-Report 'API health' "HTTP $($health.StatusCode)"
} catch {
    $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 'нет HTTP-ответа' }
    Add-Report 'API health' "Ошибка: $status; $($_.Exception.Message)"
}

try {
    $page = Invoke-WebRequest -Uri "$($BaseUrl.TrimEnd('/'))/tv/$RoomId" -TimeoutSec 10 -UseBasicParsing
    Add-Report "TV page /tv/$RoomId without token" "HTTP $($page.StatusCode)"
} catch {
    $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 'нет HTTP-ответа' }
    Add-Report "TV page /tv/$RoomId without token" "HTTP/status: $status"
}

$secureToken = Read-Host "Для проверки TV API введите токен зала (Enter — пропустить)" -AsSecureString
$ptr = [IntPtr]::Zero
try {
    if ($secureToken.Length -gt 0) {
        $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
        $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
        $encoded = [uri]::EscapeDataString($token)
        foreach ($endpoint in @('next', 'all')) {
            $uri = "$($BaseUrl.TrimEnd('/'))/api/tv/$RoomId/$endpoint" + '?token=' + $encoded
            try {
                $response = Invoke-WebRequest -Uri $uri -TimeoutSec 15 -UseBasicParsing
                Add-Report "TV API $endpoint" "HTTP $($response.StatusCode)"
            } catch {
                $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 'нет HTTP-ответа' }
                Add-Report "TV API $endpoint" "HTTP/status: $status; проверьте backend logs в отчёте"
            }
        }
        $uri = "$($BaseUrl.TrimEnd('/'))/tv/$RoomId" + '?token=' + $encoded
        try {
            $response = Invoke-WebRequest -Uri $uri -TimeoutSec 15 -UseBasicParsing
            Add-Report 'TV HTML with token' "HTTP $($response.StatusCode)"
        } catch {
            $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 'нет HTTP-ответа' }
            Add-Report 'TV HTML with token' "HTTP/status: $status"
        }
    } else {
        Add-Report 'TV API with room token' 'ПРОПУЩЕНО: токен не вводился.'
    }
} finally {
    if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    $token = $null
    $encoded = $null
    $uri = $null
}

Add-Report 'Sharing reminder' 'Перед отправкой отчёта вручную проверьте его на персональные данные и внутренние адреса. Токены и основные секреты автоматически маскируются. Файл .env в отчёт не включается.'
Write-Host ''
Write-Host "Диагностика завершена. Отчёт: $report" -ForegroundColor Green
Write-Host 'Скрипт не изменяет .env, базу данных, миграции или Docker volumes.'
