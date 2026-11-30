$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$LogDir = Join-Path $ProjectRoot 'ops\logs'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$LogFile = Join-Path $LogDir 'backup-copy.log'
function Write-Log($Message) { Add-Content -Path $LogFile -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $Message" }
function Test-VerifiedArchive([System.IO.FileInfo]$Archive) {
    $metaFile = "$($Archive.FullName).json"
    if (-not (Test-Path $metaFile)) { return $false }
    try {
        $meta = Get-Content $metaFile -Raw | ConvertFrom-Json
        $actual = (Get-FileHash -Path $Archive.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        return ($actual -eq ([string]$meta.sha256).ToLowerInvariant() -and $Archive.Length -gt 0)
    } catch { return $false }
}
Set-Location $ProjectRoot
$destinationFile = Join-Path $PSScriptRoot 'backup-destination.txt'
$destination = if (Test-Path $destinationFile) { (Get-Content $destinationFile -Raw).Trim() } else { '' }
if ([string]::IsNullOrWhiteSpace($destination)) { Write-Log 'ERROR: external backup destination is not configured. Local Docker-volume backups are unaffected; set ops\windows\backup-destination.txt to a separate disk or NAS path.'; exit 2 }
if (-not (Test-Path $destination)) { New-Item -ItemType Directory -Force -Path $destination | Out-Null }

docker inspect vks-backend *> $null
if ($LASTEXITCODE -ne 0) { throw 'Backend container is not available.' }
$containerDate = (docker compose exec -T backend date +%F).Trim()
if ($LASTEXITCODE -ne 0 -or $containerDate -notmatch '^\d{4}-\d{2}-\d{2}$') { throw 'Unable to determine backend local date.' }

$temp = Join-Path $env:TEMP ('bcs-backup-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp | Out-Null
try {
    # Reuse the scheduler backup. If the machine was off at 02:30, create one
    # only when today's verified archive is missing; avoid a second daily dump.
    docker cp 'vks-backend:/var/www/html/storage/app/backups/.' $temp
    if ($LASTEXITCODE -ne 0) { throw 'Unable to copy backup files from Docker volume.' }
    $todayPattern = 'backup-{0}_*.sql.gz' -f $containerDate
    $todayBackup = Get-ChildItem $temp -Filter $todayPattern -File | Where-Object { Test-VerifiedArchive $_ } | Select-Object -First 1
    if (-not $todayBackup) {
        docker compose exec -T backend php artisan db:backup --keep=14
        if ($LASTEXITCODE -ne 0) { throw 'Unable to create a fresh verified database backup.' }
        docker cp 'vks-backend:/var/www/html/storage/app/backups/.' $temp
        if ($LASTEXITCODE -ne 0) { throw 'Unable to copy the newly created backup from Docker volume.' }
    }

    $verified = 0
    Get-ChildItem $temp -Filter '*.sql.gz' -File | Where-Object { $_.Name -match '^(backup|weekly)-.*\.sql\.gz$' } | ForEach-Object {
        $archive = $_
        if (-not (Test-VerifiedArchive $archive)) { Write-Log "Skipped unverified archive: $($archive.Name)"; return }
        Copy-Item $archive.FullName -Destination $destination -Force
        Copy-Item "$($archive.FullName).json" -Destination $destination -Force
        $verified++
    }
    if ($verified -eq 0) { throw 'No verified SQL backups found to copy.' }
    Get-ChildItem $destination -Filter '*.sql.gz' -File | Where-Object { $_.Name -match '^(backup|weekly)-.*\.sql\.gz$' -and $_.LastWriteTime -lt (Get-Date).AddDays(-30) } | ForEach-Object {
        Remove-Item $_.FullName -Force
        if (Test-Path "$($_.FullName).json") { Remove-Item "$($_.FullName).json" -Force }
    }
    Write-Log "Copied $verified verified backup(s) to $destination."
} finally { Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue }
