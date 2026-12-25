# ==============================================================================
# QAssistly MongoDB Production Restore Script (PowerShell)
# Usage: .\scripts\restore.ps1 -ArchiveFile ".\backups\qassistly_backup_xxxx.archive.gz" [-Force]
# ==============================================================================

param(
    [Parameter(Mandatory=$true)]
    [string]$ArchiveFile,
    [switch]$Force
)

$ErrorActionPreference = "Stop"

if (!(Test-Path $ArchiveFile)) {
    Write-Error "[restore] Archive file '$ArchiveFile' does not exist."
}

if (!$Force) {
    $confirmation = Read-Host "WARNING: Restoring will overwrite existing data in 'qassistly'. Proceed? (y/N)"
    if ($confirmation -ne 'y' -and $confirmation -ne 'Y') {
        Write-Host "[restore] Operation aborted by user." -ForegroundColor Yellow
        exit 0
    }
}

Write-Host "[restore] Restoring MongoDB data from $ArchiveFile..." -ForegroundColor Cyan

$runningContainers = docker ps --format '{{.Names}}' 2>$null
if ($runningContainers -and ($runningContainers -match "qassistly-mongo")) {
    Write-Host "[restore] Restoring to Docker container 'qassistly-mongo'..." -ForegroundColor Gray
    Get-Content -Path $ArchiveFile -AsByteStream | docker exec -i qassistly-mongo mongorestore --gzip --drop --archive
} else {
    $MongoUri = if ($env:MONGODB_URI) { $env:MONGODB_URI } else { "mongodb://localhost:27017/qassistly" }
    Write-Host "[restore] Restoring to URI $MongoUri..." -ForegroundColor Gray
    mongorestore --uri="$MongoUri" --gzip --drop --archive="$ArchiveFile"
}

Write-Host "[restore] Database restore completed successfully." -ForegroundColor Green
