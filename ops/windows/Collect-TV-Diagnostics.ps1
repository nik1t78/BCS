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
    $safe = [regex]::Replace($safe, '(?i)([?&]token=)[^&\s]+', '$1[REDACTED]')
    $safe = [regex]::Replace($safe, '(?i)(authorization\s*:\s*bearer\s+)\S+', '$1[REDACTED]')
    $safe = [regex]::Replace($safe, '(?i)((?:APP_KEY|DB_PASSWORD|DB_ROOT_PASSWORD|REDIS_PASSWORD|MAX_BOT_TOKEN)\s*[=:]\s*)\S+', '$1[REDACTED]')
    $safe = [regex]::Replace($safe, '(?i)((?:password|passwd|secret)\s*[=:]\s*)\S+', '$1[REDACTED]')
    return $safe
}

function Add-Report {
    param([string]$Title, [object]$Value)
    Add-Content -Path $report -Value ([Environment]::NewLine + "===== $Title =====") -Encoding UTF8
    $safe = Redact-Secrets (($Value | Out-String).TrimEnd())
    if ([string]::IsNullOrWhiteSpace($safe)) { $safe = '(no output)' }
    Add-Content -Path $report -Value $safe -Encoding UTF8
    Write-Host "Collected: $Title"
}

"BCS TV diagnostics $(Get-Date -Format o)" | Set-Content -Path $report -Encoding UTF8
Add-Report 'Project' @("Path: $root", "Base URL: $BaseUrl", "Room: $RoomId")

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Add-Report 'Docker' 'Docker CLI not found.'
    Write-Host "Report: $report"
    exit 2
}

$info = docker info 2>&1
$dockerExit = $LASTEXITCODE
Add-Report 'Docker Engine' $info
if ($dockerExit -ne 0) {
    Write-Host 'Docker Engine is not running. Report saved.'
    Write-Host "Report: $report"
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
    $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 'no HTTP response' }
    Add-Report 'API health' "Status: $status"
}

try {
    $page = Invoke-WebRequest -Uri "$($BaseUrl.TrimEnd('/'))/tv/$RoomId" -TimeoutSec 10 -UseBasicParsing
    Add-Report "TV page /tv/$RoomId without token" "HTTP $($page.StatusCode)"
} catch {
    $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 'no HTTP response' }
    Add-Report "TV page /tv/$RoomId without token" "HTTP/status: $status"
}

$secureToken = Read-Host 'Enter room TV token (hidden input; press Enter to skip)' -AsSecureString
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
                $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 'no HTTP response' }
                Add-Report "TV API $endpoint" "HTTP/status: $status; inspect backend logs in this report"
            }
        }
        $uri = "$($BaseUrl.TrimEnd('/'))/tv/$RoomId" + '?token=' + $encoded
        try {
            $response = Invoke-WebRequest -Uri $uri -TimeoutSec 15 -UseBasicParsing
            Add-Report 'TV HTML with token' "HTTP $($response.StatusCode)"
        } catch {
            $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 'no HTTP response' }
            Add-Report 'TV HTML with token' "HTTP/status: $status"
        }
    } else {
        Add-Report 'TV API with room token' 'SKIPPED: no token entered.'
    }
} finally {
    if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    $token = $null
    $encoded = $null
    $uri = $null
}

Add-Report 'Sharing reminder' 'Review the report for personal data and internal addresses before sharing. Common secrets and token query parameters are masked. The .env file is not included.'
Write-Host ''
Write-Host "Diagnostics complete. Report: $report" -ForegroundColor Green
Write-Host 'This script does not change .env, database, migrations, or Docker volumes.'
