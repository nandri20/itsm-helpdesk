#!/bin/bash
# ==============================================================================
# Deploy ITSM Helpdesk di VM Ubuntu (Docker)
# ------------------------------------------------------------------------------
# PostgreSQL berjalan LANGSUNG di host Ubuntu (di luar Docker).
# Nginx sudah meneruskan https://<host>:3001 -> 127.0.0.1:3002.
#
# Skrip ini TIDAK mengubah:
#   .env yang sudah ada, docker-compose.yml, nginx, systemd, maupun PostgreSQL.
# File override (docker-compose.override.yml) hanya dibuat bila belum ada.
# ==============================================================================

set -e

echo "=================================================================="
echo "    🚀 DEPLOYMENT ITSM HELPDESK (DOCKER - DB DI HOST UBUNTU)       "
echo "=================================================================="

# 1. Cek dan pasang Docker bila belum ada
if ! command -v docker &> /dev/null; then
    echo ">>> [1/5] Docker belum terpasang. Memasang Docker Engine resmi..."
    sudo apt-get update -y
    sudo apt-get install -y ca-certificates curl gnupg lsb-release

    sudo install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg --yes
    sudo chmod a+r /etc/apt/keyrings/docker.gpg

    echo \
      "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
      $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
      sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

    sudo apt-get update -y
    sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
    sudo usermod -aG docker "$USER" || true
    echo "✅ Docker Engine dan Docker Compose Plugin berhasil dipasang."
else
    echo "✅ [1/5] Docker Engine sudah terpasang: $(docker --version)"
fi

# 2. Siapkan environment (JANGAN timpa .env existing)
echo ">>> [2/5] Menyiapkan environment..."
if [ ! -f .env ]; then
    cp .env.docker .env
    echo "✅ File .env dibuat dari .env.docker (konfigurasi baru)."
else
    echo "✅ File .env yang sudah ada DIPERTIMBANGKAN / tidak diubah."
fi

# Override compose: DB di host Ubuntu + port app 3002 (nginx proxy 3001 -> 3002)
if [ ! -f docker-compose.override.yml ]; then
    cat > docker-compose.override.yml <<'EOF'
services:
  app:
    environment:
      DB_HOST: 127.0.0.1
      PORT: 3002
EOF
    echo "✅ docker-compose.override.yml dibuat (file baru, compose lama tidak diubah)."
else
    echo "✅ docker-compose.override.yml sudah ada, tidak diubah."
fi

# 3. Backup kode lama sebelum rebuild
echo ">>> [3/5] Membuat backup kode sebelum deployment..."
mkdir -p backups
STAMP=$(date +%Y%m%d_%H%M%S)
if tar -czf "backups/pre_deploy_${STAMP}.tar.gz" server public docker package.json package-lock.json README.md 2>/dev/null; then
    echo "✅ Backup tersimpan di backups/pre_deploy_${STAMP}.tar.gz"
else
    echo "⚠️  Gagal membuat backup, melanjutkan deployment..."
    rm -f "backups/pre_deploy_${STAMP}.tar.gz"
fi

# 4. Build & jalankan HANYA service app (database & nginx tidak disentuh)
echo ">>> [4/5] Build image dan menjalankan container app..."
sudo docker compose up -d --build app

# 5. Tunggu aplikasi siap lewat nginx (https port 3001)
echo ">>> [5/5] Menunggu aplikasi merespons..."
APP_READY=0
for i in $(seq 1 30); do
    if curl -kfsS https://localhost:3001/ > /dev/null 2>&1; then
        APP_READY=1
        break
    fi
    sleep 2
done

sudo docker compose ps

if [ "$APP_READY" -ne 1 ]; then
    echo "❌ Aplikasi belum merespons di https://localhost:3001/. Log terakhir:"
    sudo docker compose logs --tail=100 app
    exit 1
fi

echo "=================================================================="
echo "  🎉 ITSM HELPDESK BERHASIL DIJALANKAN DALAM DOCKER!             "
echo "=================================================================="
echo "  - Akses Web Lokal  : https://localhost:3001"
echo "  - Akses VM Server  : https://$(hostname -I | awk '{print $1}'):3001"
echo "  - Database         : PostgreSQL host Ubuntu (127.0.0.1:5432)"
echo "  - Log Aplikasi     : sudo docker compose logs -f app"
echo "  - Status Container : sudo docker compose ps"
echo "  - Backup Kode      : backups/pre_deploy_${STAMP}.tar.gz"
echo "  - Hentikan         : sudo docker compose stop app"
echo "=================================================================="
