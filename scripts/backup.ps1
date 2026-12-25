# ==============================================================================
# QAssistly MongoDB Production Backup Script (PowerShell)
# Usage: .\scripts\backup.ps1 [-BackupDir ".\backups"] [-RetentionDays 7]
# ==============================================================================

param(
    [string]$BackupDir = ".\backups",
    [int]$RetentionDays = 7
)

$ErrorActionPreference = "Stop"

if (!(Test-Path $BackupDir)) {
    New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
}

$Timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$BackupFile = Join-Path $BackupDir "qassistly_backup_$Timestamp.archive.gz"

Write-Host "[backup] Starting QAssistly MongoDB backup at $(Get-Date -Format 'o')..." -ForegroundColor Cyan

$runningContainers = docker ps --format '{{.Names}}' 2>$null
if ($runningContainers -and ($runningContainers -match "qassistly-mongo")) {
    Write-Host "[backup] Dumping from Docker container 'qassistly-mongo'..." -ForegroundColor Gray
    docker exec qassistly-mongo mongodump --db=qassistly --archive --gzip | Set-Content -Path $BackupFile -AsByteStream
} else {
    $MongoUri = if ($env:MONGODB_URI) { $env:MONGODB_URI } else { "mongodb://localhost:27017/qassistly" }
    Write-Host "[backup] Dumping from URI $MongoUri..." -ForegroundColor Gray
    mongodump --uri="$MongoUri" --archive="$BackupFile" --gzip
}

if (Test-Path $BackupFile) {
    $fileSize = (Get-Item $BackupFile).Length / 1KB
    Write-Host "[backup] Backup completed successfully: $BackupFile ($([Math]::Round($fileSize, 2)) KB)" -ForegroundColor Green
} else {
    Write-Error "[backup] Backup failed: archive file was not created."
}

# Retention cleanup
$cutoffDate = (Get-Date).AddDays(-$RetentionDays)
Get-ChildItem -Path $BackupDir -Filter "qassistly_backup_*.archive.gz" |
    Where-Object { $_.LastWriteTime -lt $cutoffDate } |
    ForEach-Object {
        Write-Host "[backup] Removing expired backup: $($_.Name)" -ForegroundColor Yellow
        Remove-Item $_.FullName -Force
    }

Write-Host "[backup] Retention policy applied ($RetentionDays days)." -ForegroundColor Cyan
