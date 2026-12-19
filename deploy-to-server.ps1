# ==============================================================================
# Deploy pembaruan ITSM Helpdesk dari laptop ke Docker VM Ubuntu
# ------------------------------------------------------------------------------
# PostgreSQL berjalan di host Ubuntu (bukan container db).
# Nginx: https :3001 -> app :3002.
# Hanya file yang berubah disalin. .env, docker-compose.yml, nginx, dan
# konfigurasi Ubuntu lain TIDAK diubah.
# ==============================================================================



Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host "   🚀 DEPLOY PEMBARUAN ITSM HELPDESK KE DOCKER VM UBUNTU            " -ForegroundColor Yellow
Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "DB: PostgreSQL host Ubuntu (127.0.0.1) | App: port 3002 | Nginx: 3001" -ForegroundColor Green
Write-Host "Konfigurasi existing TIDAK diubah." -ForegroundColor Green
Write-Host ""

$inputIP = Read-Host "Masukkan IP Server VM (ENTER untuk '$ServerIP')"
if (![string]::IsNullOrWhiteSpace($inputIP)) { $ServerIP = $inputIP.Trim() }

$inputUser = Read-Host "Masukkan Username SSH (ENTER untuk '$User')"
if (![string]::IsNullOrWhiteSpace($inputUser)) { $User = $inputUser.Trim() }

$target = "$User@$ServerIP"
$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$archiveName = "itsm-update-$stamp.tar.gz"

# Hanya file yang berubah / perlu diperbarui di server.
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
Write-Host "Target      : $target`:$RemoteDir" -ForegroundColor Green
Write-Host "Arsip       : $archiveName" -ForegroundColor Green
Write-Host "File diubah : $($changedFiles.Count) file" -ForegroundColor Green
Write-Host "--------------------------------------------------------------------"

# 1. Kompres hanya file yang berubah
Write-Host "`n[1/3] Mengompres kode sumber terbaru..." -ForegroundColor Cyan
if (Test-Path $archiveName) { Remove-Item $archiveName -Force }

tar -czf $archiveName $changedFiles
if (-not (Test-Path $archiveName)) {
    Write-Host "[ERROR] Gagal membuat arsip kode sumber!" -ForegroundColor Red
    return
}
$sizeKb = [math]::Round((Get-Item $archiveName).Length / 1KB, 2)
Write-Host "OK - $archiveName ($sizeKb KB)" -ForegroundColor Green

# 2. Unggah via SCP
Write-Host "`n[2/3] Mengunggah arsip ke $target`:$RemoteDir/..." -ForegroundColor Cyan
scp $archiveName "$target`:$RemoteDir/"
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Gagal mengirim file via SCP ke server!" -ForegroundColor Red
    Remove-Item $archiveName -Force -ErrorAction SilentlyContinue
    return
}
Write-Host "OK - arsip berhasil diunggah." -ForegroundColor Green

# 3. Backup file lama, ekstrak, rebuild app saja, health check lewat nginx
Write-Host "`n[3/3] Backup + rebuild container di server..." -ForegroundColor Cyan
$fileList = $changedFiles -join ' '
$remoteCommands = "cd $RemoteDir && mkdir -p backups && (tar -czf backups/pre_deploy_$stamp.tar.gz $fileList 2>/dev/null || true) && tar -xzf $archiveName && rm -f $archiveName && sudo docker compose up -d --build app && sleep 5 && sudo docker compose ps && curl -kfsS https://localhost:3001/ >/dev/null && echo 'HEALTH CHECK OK'"

ssh -t $target $remoteCommands
$sshCode = $LASTEXITCODE

Remove-Item $archiveName -Force -ErrorAction SilentlyContinue

if ($sshCode -ne 0) {
    Write-Host "`n[ERROR] Deploy gagal. Cek log: sudo docker compose logs -f app" -ForegroundColor Red
    Write-Host "Backup file lama: $RemoteDir/backups/pre_deploy_$stamp.tar.gz" -ForegroundColor Yellow
    return
}

Write-Host ""
Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host "  🎉 BERHASIL! Perubahan diterapkan di Docker server VM.            " -ForegroundColor Green
Write-Host "  Backup file lama : $RemoteDir/backups/pre_deploy_$stamp.tar.gz" -ForegroundColor Yellow
Write-Host "  Akses aplikasi   : https://$ServerIP`:3001" -ForegroundColor Yellow
Write-Host "====================================================================" -ForegroundColor Cyan
