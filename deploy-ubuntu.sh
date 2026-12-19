#!/bin/bash
# ==============================================================================
# Deploy ITSM Helpdesk LANGSUNG di Ubuntu (tanpa Docker) - instalasi awal
# ------------------------------------------------------------------------------
# Untuk VM yang SUDAH memakai Docker, gunakan:
#   - deploy-docker.sh        (dijalankan di server)
#   - deploy-to-server.ps1 / deploy.bat  (dijalankan dari laptop)
#
# Skrip ini TIDAK menimpa konfigurasi nginx/systemd/.env yang sudah ada.
# ==============================================================================

set -e

echo ">>> [1/5] Menyiapkan paket sistem..."
sudo apt-get update -y
if ! command -v node &> /dev/null; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
fi
sudo apt-get install -y nodejs nginx git ufw

echo ">>> [2/5] Memasang dependensi aplikasi..."
cd /opt/itsm-helpdesk || exit 1
npm install --omit=dev

echo ">>> [3/5] Mengatur systemd daemon (hanya jika belum ada)..."
if [ ! -f /etc/systemd/system/itsm-helpdesk.service ]; then
    sudo cp itsm-helpdesk.service /etc/systemd/system/
    sudo systemctl daemon-reload
    sudo systemctl enable itsm-helpdesk
    echo "✅ Service baru dibuat."
else
    echo "✅ Service sudah ada, tidak diubah."
fi
sudo systemctl restart itsm-helpdesk || true

echo ">>> [4/5] Konfigurasi Nginx Reverse Proxy (hanya jika belum ada)..."
if [ ! -f /etc/nginx/sites-available/itsm ]; then
    sudo tee /etc/nginx/sites-available/itsm > /dev/null << 'EOF'
server {
    listen 80;
    server_name _;

    client_max_body_size 10M;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
EOF
    sudo ln -sf /etc/nginx/sites-available/itsm /etc/nginx/sites-enabled/itsm
    echo "✅ Konfigurasi nginx baru dibuat."
else
    echo "✅ Konfigurasi nginx sudah ada, tidak diubah."
fi
sudo nginx -t && sudo systemctl reload nginx

echo ">>> [5/5] Health check..."
sleep 3
if curl -fsS http://localhost:3001/ > /dev/null 2>&1 || curl -fsS http://localhost/ > /dev/null 2>&1; then
    echo "✅ Aplikasi merespons."
else
    echo "⚠️  Aplikasi belum merespons. Cek: sudo systemctl status itsm-helpdesk"
fi

echo "=========================================================="
echo " Deployment selesai. Konfigurasi existing tidak ditimpa."
echo " Cek status: sudo systemctl status itsm-helpdesk"
echo "=========================================================="
