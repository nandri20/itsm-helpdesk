# ==============================================================================
# Migrasi perubahan ITSM Helpdesk ke Docker VM Ubuntu
# Hanya menyalin file yang berubah. TIDAK menyentuh:
#   .env, .env.docker, docker-compose.yml, Dockerfile, nginx, PostgreSQL,
#   systemd, data/uploads, dan skrip deploy lama.
# ==============================================================================

param(
    [string]$ServerIP = "192.168.100.125",
    [string]$User = "user-it",
    [string]$RemoteDir = "/opt/itsm-helpdesk"
)

Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host "  MIGRASI PERUBAHAN ITSM HELPDESK KE DOCKER VM UBUNTU" -ForegroundColor Yellow
Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Konfigurasi Ubuntu/server TIDAK akan diubah." -ForegroundColor Green
Write-Host "Hanya file kode yang berubah yang akan disalin." -ForegroundColor Green
Write-Host ""

$inputIP = Read-Host "IP Server VM (ENTER untuk '$ServerIP')"
if (![string]::IsNullOrWhiteSpace($inputIP)) { $ServerIP = $inputIP.Trim() }

$inputUser = Read-Host "Username SSH (ENTER untuk '$User')"
if (![string]::IsNullOrWhiteSpace($inputUser)) { $User = $inputUser.Trim() }

$inputDir = Read-Host "Direktori proyek di server (ENTER untuk '$RemoteDir')"
if (![string]::IsNullOrWhiteSpace($inputDir)) { $RemoteDir = $inputDir.Trim() }

$target = "$User@$ServerIP"
$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$archiveName = "itsm-migration-$stamp.tar.gz"

# Daftar file yang benar-benar berubah pada migrasi ini.
$changedFiles = @(
    "server/db.js",
    "server/index.js",
    "server/routes/api.js",
    "docker/init-schema.sql",
    "docker-compose.override.yml",
    "public/index.html",
    "public/js/app.js",
    "public/css/style.css",
    "package.json",
    "package-lock.json",
    "README.md",
    "scripts/fix-ticket-times.js"
)

Write-Host ""
Write-Host "Target        : $target`:$RemoteDir" -ForegroundColor Green
Write-Host "Arsip lokal   : $archiveName" -ForegroundColor Green
Write-Host "File diubah   : $($changedFiles.Count) file" -ForegroundColor Green
Write-Host "--------------------------------------------------------------------"

# 1. Buat arsip HANYA file yang berubah
Write-Host "`n[1/3] Mengompres file yang berubah..." -ForegroundColor Cyan
if (Test-Path $archiveName) { Remove-Item $archiveName -Force }

tar -czf $archiveName $changedFiles
if (-not (Test-Path $archiveName)) {
    Write-Host "[ERROR] Gagal membuat arsip." -ForegroundColor Red
    return
}
$sizeKb = [math]::Round((Get-Item $archiveName).Length / 1KB, 2)
Write-Host "OK - $archiveName ($sizeKb KB)" -ForegroundColor Green

# 2. Unggah arsip
Write-Host "`n[2/3] Mengunggah arsip ke server..." -ForegroundColor Cyan
scp $archiveName "$target`:$RemoteDir/"
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Gagal mengunggah via SCP." -ForegroundColor Red
    Remove-Item $archiveName -Force -ErrorAction SilentlyContinue
    return
}
Write-Host "OK - arsip berhasil diunggah." -ForegroundColor Green

# 3. Backup file lama di server, ekstrak, rebuild app container, health check
Write-Host "`n[3/3] Backup file lama + rebuild container di server..." -ForegroundColor Cyan
$fileList = $changedFiles -join ' '
$remoteCommands = "cd $RemoteDir && mkdir -p backups && (tar -czf backups/pre_migration_$stamp.tar.gz $fileList 2>/dev/null || true) && tar -xzf $archiveName && rm -f $archiveName && sudo env PORT=3002 docker compose up -d --build app && sleep 5 && sudo docker compose ps && curl -kfsS https://localhost:3001/ >/dev/null && echo 'HEALTH CHECK OK'"

ssh -t $target $remoteCommands
$sshCode = $LASTEXITCODE

Remove-Item $archiveName -Force -ErrorAction SilentlyContinue

if ($sshCode -ne 0) {
    Write-Host "`n[ERROR] Migrasi gagal. Periksa log: sudo docker compose logs -f app" -ForegroundColor Red
    Write-Host "Backup file lama: $RemoteDir/backups/pre_migration_$stamp.tar.gz" -ForegroundColor Yellow
    return
}

Write-Host ""
Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host "  MIGRASI SELESAI - konfigurasi Ubuntu tidak diubah." -ForegroundColor Green
Write-Host "  Backup file lama : $RemoteDir/backups/pre_migration_$stamp.tar.gz" -ForegroundColor Yellow
Write-Host "  Akses aplikasi   : http://$ServerIP`:3001" -ForegroundColor Yellow
Write-Host "====================================================================" -ForegroundColor Cyan
