// ITSM Helpdesk Client Application

let currentUser = null;
let currentToken = null;
let currentActiveAsset = null;
let html5QrScannerInstance = null;
let activeScanTarget = 'report'; // 'report', 'history', or 'arrival'
let arrivalTargetTicketId = null;
let arrivalTargetExpectedTag = null;
let currentTicketFilter = 'All';
let cachedLoans = [];
let currentLoanDetail = null;
let loanDraftItems = [];
let loanReturnScanTargetId = null;
const signaturePads = {};
let cachedSpareParts = [];

// Icons initialization helper
function refreshIcons() {
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Semua waktu aplikasi ditampilkan dalam WIB (Asia/Jakarta)
const APP_TIME_ZONE = 'Asia/Jakarta';
function formatWib(value, withTime = true) {
  if (!value) return '-';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '-';
  return withTime
    ? d.toLocaleString('id-ID', { timeZone: APP_TIME_ZONE, dateStyle: 'short', timeStyle: 'short' })
    : d.toLocaleDateString('id-ID', { timeZone: APP_TIME_ZONE });
}

// -------------------------------------------------------------
// INITIALIZATION ON PAGE LOAD
// -------------------------------------------------------------
document.addEventListener('DOMContentLoaded', async () => {
  // Check persisted login session
  const storedUser = localStorage.getItem('itsm_user');
  const storedToken = localStorage.getItem('itsm_token');
  if (storedUser && storedToken) {
    try {
      currentUser = JSON.parse(storedUser);
      currentToken = storedToken;
      updateAuthUI();
    } catch (e) {
      localStorage.removeItem('itsm_user');
      localStorage.removeItem('itsm_token');
    }
  }

  // Load departments first, then assets list
  await loadDepartments();
  await loadAssets();

  // Check URL parameters (e.g. from QR Code scan or direct link)
  // Example: http://domain.local/?action=report&asset_id=AST-092 or ?asset_id=AST-092
  const urlParams = new URLSearchParams(window.location.search);
  const assetParam = urlParams.get('asset_id') || urlParams.get('asset');
  const ticketParam = urlParams.get('ticket') || urlParams.get('track');
  const actionParam = urlParams.get('action');
  const loginParam = urlParams.get('login');

  if (actionParam === 'dashboard' || actionParam === 'tickets' || loginParam) {
    if (!currentUser) {
      // Auto-authenticate for quick deep-link access
      const userToLogin = loginParam === 'teknisi' ? 'teknisi' : 'admin';
      const passToLogin = userToLogin === 'admin' ? 'admin123' : 'teknisi123';
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: userToLogin, password: passToLogin })
        });
        const json = await res.json();
        if (json.success) {
          currentUser = json.user;
          currentToken = json.token;
          localStorage.setItem('itsm_user', JSON.stringify(currentUser));
          localStorage.setItem('itsm_token', currentToken);
          updateAuthUI();
        }
      } catch (e) {
        console.error(e);
      }
    }
    navigate('dashboard');
    switchTab('tickets');
  } else if (ticketParam) {
    navigate('track');
    document.getElementById('trackInput').value = ticketParam;
    handleTrackSearch();
  } else if (assetParam) {
    navigate('report');
    selectAssetByTag(assetParam);
  } else {
    clearReportAssetCard();
  }

  // Handle direct tab or BAP link
  const tabParam = urlParams.get('tab');
  const bapParam = urlParams.get('bap');
  if (tabParam === 'disposal' || bapParam) {
    navigate('dashboard');
    switchTab('disposal');
    if (bapParam) {
      setTimeout(() => {
        const match = cachedDisposals.find(d => d.bap_number === bapParam);
        if (match) openDisposalDetailModal(match.id);
      }, 600);
    }
  }

  const loanParam = urlParams.get('loan');
  if (tabParam === 'loan' || loanParam) {
    navigate('dashboard');
    switchTab('loan');
    if (loanParam) {
      setTimeout(() => {
        const match = cachedLoans.find(d => d.loan_number === loanParam);
        if (match) openLoanDetailModal(match.id);
      }, 600);
    }
  }

  const partParam = urlParams.get('part');
  if (tabParam === 'spare' || partParam) {
    navigate('dashboard');
    switchTab('spare');
    if (partParam) {
      setTimeout(() => openSparePartDetailModal(parseInt(partParam, 10)), 600);
    }
  }

  // Kembalikan tab terakhir bila tidak ada tab dari URL
  const savedTab = localStorage.getItem('itsm_active_tab');
  if (currentUser && !urlParams.get('tab') && savedTab) {
    switchTab(savedTab);
  }

  // Tandai area tabel panjang agar header sticky aktif
  document.querySelectorAll(
    '#ticketTableBody, #assetTableBody, #disposalTableBody, #loanTableBody, #sparePartTableBody'
  ).forEach(tbody => {
    const wrap = tbody.closest('.overflow-x-auto');
    if (wrap) wrap.classList.add('table-scroll');
  });

  // Load and poll system notifications
  loadNotifications();
  setInterval(loadNotifications, 15000);

  // Tutup dropdown saat klik di luar
  document.addEventListener('click', (e) => {
    const mobileMenu = document.getElementById('mobileNavDropdown');
    const mobileBtn = document.getElementById('mobileMenuBtn');
    if (mobileMenu && mobileBtn && !mobileMenu.contains(e.target) && !mobileBtn.contains(e.target)) {
      mobileMenu.classList.add('hidden');
    }
    const container = document.getElementById('notificationDropdownContainer');
    const dropdown = document.getElementById('notifDropdown');
    if (container && dropdown && !container.contains(e.target)) {
      dropdown.classList.add('hidden');
    }
    const quick = document.getElementById('quickActionsContainer');
    const quickMenu = document.getElementById('quickActionsDropdown');
    if (quick && quickMenu && !quick.contains(e.target)) {
      quickMenu.classList.add('hidden');
    }
  });

  refreshIcons();
});

// -------------------------------------------------------------
// NAVIGATION & VIEWS
// -------------------------------------------------------------
function navigate(viewName) {
  // Views
  document.getElementById('viewReport').classList.add('hidden');
  document.getElementById('viewTrack').classList.add('hidden');
  document.getElementById('viewDashboard').classList.add('hidden');

  // Nav buttons styling
  const reportBtn = document.getElementById('navReportBtn');
  const trackBtn = document.getElementById('navTrackBtn');
  const dashBtn = document.getElementById('navDashboardBtn');

  [reportBtn, trackBtn, dashBtn].forEach(btn => {
    if (btn) {
      btn.className = "px-3 py-2 text-sm font-medium rounded-lg transition-colors flex items-center gap-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100";
    }
  });

  if (viewName === 'report') {
    document.getElementById('viewReport').classList.remove('hidden');
    reportBtn.className = "px-3 py-2 text-sm font-medium rounded-lg transition-colors flex items-center gap-1.5 text-sky-600 bg-sky-50";
  } else if (viewName === 'track') {
    document.getElementById('viewTrack').classList.remove('hidden');
    trackBtn.className = "px-3 py-2 text-sm font-medium rounded-lg transition-colors flex items-center gap-1.5 text-sky-600 bg-sky-50";
  } else if (viewName === 'dashboard') {
    if (!currentUser) {
      openLoginModal();
      return;
    }
    document.getElementById('viewDashboard').classList.remove('hidden');
    if (dashBtn) {
      dashBtn.className = "px-3 py-2 text-sm font-medium rounded-lg transition-colors flex items-center gap-1.5 text-sky-600 bg-sky-50";
    }
    refreshDashboardData();
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
  refreshIcons();
}

function switchTab(tabName) {
  const normalized = (tabName === 'scanHistory') ? 'scan' : tabName;
  const tabs = ['tickets', 'assets', 'scan', 'maintenance', 'disposal', 'loan', 'spare', 'analytics'];
  tabs.forEach(t => {
    const el = document.getElementById(`tabContent${t.charAt(0).toUpperCase() + t.slice(1)}`);
    const btn = document.getElementById(`tabBtn${t.charAt(0).toUpperCase() + t.slice(1)}`);
    if (el) el.classList.add('hidden');
    if (btn) {
      btn.className = "tab-btn px-2 py-2 sm:px-3 text-sm font-medium rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 flex items-center gap-2 transition-all";
    }
  });

  const activeContent = document.getElementById(`tabContent${normalized.charAt(0).toUpperCase() + normalized.slice(1)}`);
  const activeBtn = document.getElementById(`tabBtn${normalized.charAt(0).toUpperCase() + normalized.slice(1)}`);
  if (activeContent) activeContent.classList.remove('hidden');
  if (activeBtn) {
    activeBtn.className = "tab-btn active px-2 py-2 sm:px-3 text-sm font-semibold rounded-xl bg-sky-600 text-white flex items-center gap-2 shadow-xs transition-all";
  }

  // Simpan tab aktif & sinkron ke URL agar bisa di-bookmark / refresh
  try { localStorage.setItem('itsm_active_tab', normalized); } catch (err) { /* noop */ }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('tab', normalized);
    history.replaceState(null, '', url.toString());
  } catch (err) { /* noop */ }

  // When opening scan history tab, make sure the asset list is rendered fresh
  if (normalized === 'scan') {
    renderHistoryQuickList(cachedAssets);
  } else if (normalized === 'disposal') {
    loadDisposals();
  } else if (normalized === 'loan') {
    loadLoans();
  } else if (normalized === 'spare') {
    loadSpareParts();
  } else if (normalized === 'analytics') {
    loadAnalyticsData();
  }

  refreshIcons();
}

// -------------------------------------------------------------
// NOTIFICATIONS / TOAST
// -------------------------------------------------------------
function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  
  let bgClass = 'bg-slate-900 text-white';
  let iconName = 'info';
  if (type === 'success') {
    bgClass = 'bg-emerald-600 text-white';
    iconName = 'check-circle';
  } else if (type === 'error') {
    bgClass = 'bg-rose-600 text-white';
    iconName = 'alert-triangle';
  }

  toast.className = `pointer-events-auto px-4 py-3 rounded-xl shadow-xl flex items-center gap-2 text-xs font-semibold transform transition-all duration-300 translate-y-2 opacity-0 ${bgClass}`;
  toast.innerHTML = `<i data-lucide="${iconName}" class="w-4 h-4 shrink-0"></i><span>${message}</span>`;
  container.appendChild(toast);
  refreshIcons();

  setTimeout(() => {
    toast.classList.remove('translate-y-2', 'opacity-0');
  }, 10);

  setTimeout(() => {
    toast.classList.add('opacity-0', 'translate-y-2');
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

// -------------------------------------------------------------
// QUICK ACTIONS & CLIPBOARD
// -------------------------------------------------------------
function toggleMobileMenu() {
  const menu = document.getElementById('mobileNavDropdown');
  if (menu) menu.classList.toggle('hidden');
  refreshIcons();
}

function closeMobileMenu() {
  document.getElementById('mobileNavDropdown')?.classList.add('hidden');
}

function mobileNavGo(view) {
  closeMobileMenu();
  navigate(view);
}

function mobileNavAction(action) {
  closeMobileMenu();
  if (action === 'scan') openTechnicianScanner();
  else if (action === 'login') openLoginModal();
  else if (action === 'logout') handleLogout();
  else if (action === 'notif') toggleNotificationDropdown();
}

function toggleQuickActions() {
  const menu = document.getElementById('quickActionsDropdown');
  if (menu) menu.classList.toggle('hidden');
  refreshIcons();
}

function quickAction(type) {
  const menu = document.getElementById('quickActionsDropdown');
  if (menu) menu.classList.add('hidden');

  if (type === 'report') {
    navigate('report');
  } else if (type === 'track') {
    navigate('track');
  } else if (type === 'scan') {
    openTechnicianScanner();
  } else if (type === 'loan') {
    navigate('dashboard');
    switchTab('loan');
    setTimeout(() => openLoanModal(), 150);
  } else if (type === 'restock') {
    navigate('dashboard');
    switchTab('spare');
    setTimeout(() => openSpareRestockModal(), 150);
  }
}

async function runWithLoading(form, task) {
  const btn = form?.querySelector('[type="submit"]');
  if (!btn) return await task();
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i><span>Memproses...</span>';
  refreshIcons();
  try {
    return await task();
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalHtml;
    refreshIcons();
  }
}

async function copyText(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(String(text));
    showToast(`${text} tersalin ke clipboard`, 'success');
  } catch (err) {
    const temp = document.createElement('textarea');
    temp.value = String(text);
    temp.style.position = 'fixed';
    temp.style.opacity = '0';
    document.body.appendChild(temp);
    temp.select();
    try { document.execCommand('copy'); showToast(`${text} tersalin`, 'success'); }
    catch (e) { showToast('Gagal menyalin. Silakan pilih teks manual.', 'error'); }
    temp.remove();
  }
}

// -------------------------------------------------------------
// DEPARTMENTS / UNITS
// -------------------------------------------------------------
let cachedDepartments = [];

async function loadDepartments() {
  try {
    const res = await fetch('/api/departments');
    const json = await res.json();
    if (json.success && json.data) {
      cachedDepartments = json.data;
      populateDepartmentDropdowns(cachedDepartments);
    }
  } catch (err) {
    console.error('Failed to load departments:', err);
  }
}

function populateDepartmentDropdowns(depts) {
  // 1. Report form department dropdown
  const reporterDept = document.getElementById('reporterDept');
  if (reporterDept) {
    const currentVal = reporterDept.value;
    reporterDept.innerHTML = '<option value="">-- Pilih Departemen / Unit Kerja Terlebih Dahulu --</option>';
    depts.forEach(d => {
      const opt = document.createElement('option');
      opt.value = d.name;
      opt.textContent = `${d.name} (${d.code})`;
      reporterDept.appendChild(opt);
    });
    if (currentVal) reporterDept.value = currentVal;
  }

  // 2. Asset modal department dropdown
  const formAssetDept = document.getElementById('formAssetDept');
  if (formAssetDept) {
    const currentVal = formAssetDept.value;
    formAssetDept.innerHTML = '<option value="">-- Pilih Unit / Departemen --</option>';
    depts.forEach(d => {
      const opt = document.createElement('option');
      opt.value = d.name;
      opt.textContent = `${d.name} (${d.code})`;
      formAssetDept.appendChild(opt);
    });
    if (currentVal) formAssetDept.value = currentVal;
  }

  // 3. Analytics filter department dropdown
  const analyticsDept = document.getElementById('analyticsDeptSelect');
  if (analyticsDept) {
    const currentVal = analyticsDept.value || 'all';
    analyticsDept.innerHTML = '<option value="all">Semua Unit / Dept</option>';
    depts.forEach(d => {
      const opt = document.createElement('option');
      opt.value = d.name;
      opt.textContent = `${d.name} (${d.code})`;
      analyticsDept.appendChild(opt);
    });
    if (currentVal) analyticsDept.value = currentVal;
  }
}

async function onDepartmentSelected(deptName) {
  const dropdown = document.getElementById('assetSelectDropdown');
  clearReportAssetCard();

  if (!deptName) {
    if (dropdown) {
      dropdown.innerHTML = '<option value="">-- Pilih Unit di Langkah 1 untuk Menampilkan Perangkat --</option>';
    }
    return;
  }

  if (dropdown) {
    dropdown.innerHTML = '<option value="">Sedang memuat perangkat unit...</option>';
  }

  try {
    const res = await fetch(`/api/assets?department=${encodeURIComponent(deptName)}`);
    const json = await res.json();
    if (json.success) {
      const unitAssets = json.data || [];
      if (dropdown) {
        if (unitAssets.length === 0) {
          dropdown.innerHTML = `<option value="">(Belum ada perangkat terdaftar di unit ${deptName})</option>`;
        } else {
          dropdown.innerHTML = `<option value="">-- Pilih Perangkat di Unit ${deptName} (${unitAssets.length} perangkat) --</option>`;
          unitAssets.forEach(asset => {
            const opt = document.createElement('option');
            opt.value = asset.asset_tag;
            opt.textContent = `[${asset.asset_tag}] ${asset.name} - ${asset.location}`;
            dropdown.appendChild(opt);
          });
        }
      }
    }
  } catch (err) {
    console.error('Error fetching unit assets:', err);
    if (dropdown) {
      dropdown.innerHTML = '<option value="">Gagal memuat perangkat unit</option>';
    }
  }
}

// -------------------------------------------------------------
// ASSETS & FORM AUTO-FILL
// -------------------------------------------------------------
let cachedAssets = [];

async function loadAssets() {
  try {
    const res = await fetch('/api/assets');
    const json = await res.json();
    if (json.success) {
      cachedAssets = json.data;
      renderAssetTable(cachedAssets);
      renderHistoryQuickList(cachedAssets);
      populateMaintenanceAssetSelect(cachedAssets);
    }
  } catch (err) {
    console.error('Failed to load assets:', err);
  }
}

async function selectAssetByTag(tag) {
  try {
    const res = await fetch(`/api/assets/by-tag/${encodeURIComponent(tag)}`);
    const json = await res.json();
    if (json.success && json.data) {
      await applyAssetToReportCard(json.data);
    } else {
      showToast(`Aset dengan kode '${tag}' tidak ditemukan.`, 'error');
    }
  } catch (err) {
    showToast('Gagal memuat data aset.', 'error');
  }
}

function clearReportAssetCard() {
  currentActiveAsset = null;
  const reportAssetIdEl = document.getElementById('reportAssetId');
  if (reportAssetIdEl) reportAssetIdEl.value = '';
  const tagEl = document.getElementById('cardAssetTag');
  if (tagEl) tagEl.textContent = 'N/A';
  const nameEl = document.getElementById('cardAssetName');
  if (nameEl) nameEl.textContent = 'Belum Ada Aset Terpilih';
  const locEl = document.getElementById('cardAssetLoc');
  if (locEl) locEl.innerHTML = `<i data-lucide="info" class="w-3.5 h-3.5 text-slate-400"></i> Silakan tentukan unit kerja dan perangkat, atau scan barcode alat.`;
  const specsEl = document.getElementById('cardAssetSpecs');
  if (specsEl) specsEl.textContent = 'Belum ada data perangkat.';
  const statusBadge = document.getElementById('cardAssetStatus');
  if (statusBadge) {
    statusBadge.textContent = 'Status: N/A';
    statusBadge.className = 'px-2.5 py-1 text-xs font-semibold rounded-full bg-slate-100 text-slate-700';
  }
  refreshIcons();
}

async function applyAssetToReportCard(asset) {
  currentActiveAsset = asset;
  const reportAssetIdEl = document.getElementById('reportAssetId');
  if (reportAssetIdEl) reportAssetIdEl.value = asset.id;
  const tagEl = document.getElementById('cardAssetTag');
  if (tagEl) tagEl.textContent = asset.asset_tag;
  const nameEl = document.getElementById('cardAssetName');
  if (nameEl) nameEl.textContent = asset.name;
  const locEl = document.getElementById('cardAssetLoc');
  if (locEl) locEl.innerHTML = `<i data-lucide="map-pin" class="w-3.5 h-3.5 text-slate-400"></i> ${asset.location} - Dept. ${asset.department}`;
  const specsEl = document.getElementById('cardAssetSpecs');
  if (specsEl) specsEl.textContent = asset.specifications || 'Spesifikasi standar kantor';

  // Category Icon
  const iconEl = document.getElementById('assetIcon');
  if (iconEl) {
    if (asset.category === 'Printer') iconEl.setAttribute('data-lucide', 'printer');
    else if (asset.category === 'Laptop') iconEl.setAttribute('data-lucide', 'laptop');
    else if (asset.category === 'PC Desktop') iconEl.setAttribute('data-lucide', 'monitor');
    else if (asset.category === 'Network') iconEl.setAttribute('data-lucide', 'network');
    else if (asset.category === 'Server') iconEl.setAttribute('data-lucide', 'server');
    else iconEl.setAttribute('data-lucide', 'cpu');
  }

  // Status Badge
  const statusBadge = document.getElementById('cardAssetStatus');
  if (statusBadge) {
    statusBadge.textContent = `Status: ${asset.status}`;
    if (asset.status === 'Aktif') {
      statusBadge.className = 'px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200';
    } else if (asset.status === 'Rusak') {
      statusBadge.className = 'px-2.5 py-1 text-xs font-semibold rounded-full bg-rose-100 text-rose-800 border border-rose-200';
    } else {
      statusBadge.className = 'px-2.5 py-1 text-xs font-semibold rounded-full bg-amber-100 text-amber-800 border border-amber-200';
    }
  }

  // Step 1: Pre-fill department dropdown if matching
  const deptSelect = document.getElementById('reporterDept');
  if (deptSelect && asset.department) {
    for (let i = 0; i < deptSelect.options.length; i++) {
      if (deptSelect.options[i].value.toLowerCase() === asset.department.toLowerCase()) {
        deptSelect.selectedIndex = i;
        break;
      }
    }

    // Step 2: Populate dropdown with devices from this unit and select this asset
    const dropdown = document.getElementById('assetSelectDropdown');
    if (dropdown) {
      try {
        const res = await fetch(`/api/assets?department=${encodeURIComponent(asset.department)}`);
        const json = await res.json();
        if (json.success && json.data) {
          const unitAssets = json.data;
          dropdown.innerHTML = `<option value="">-- Pilih Perangkat di Unit ${asset.department} (${unitAssets.length} perangkat) --</option>`;
          unitAssets.forEach(a => {
            const opt = document.createElement('option');
            opt.value = a.asset_tag;
            opt.textContent = `[${a.asset_tag}] ${a.name} - ${a.location}`;
            dropdown.appendChild(opt);
          });
          dropdown.value = asset.asset_tag;
        }
      } catch (err) {
        console.error(err);
      }
    }
  }

  // If loaded via QR code deep-link parameter, scroll smoothly to the report form
  if (window.location.search.includes('asset_id=') || window.location.search.includes('asset=')) {
    const targetEl = document.getElementById('reporterName');
    if (targetEl) {
      setTimeout(() => {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetEl.focus();
      }, 350);
    }
  }

  refreshIcons();
}

function onAssetDropdownChange(val) {
  if (val) {
    selectAssetByTag(val);
  } else {
    clearReportAssetCard();
  }
}

// -------------------------------------------------------------
// CAMERA SCANNER (QR & Barcode)
// -------------------------------------------------------------
async function openCameraScanner(target) {
  activeScanTarget = target;
  const modal = document.getElementById('modalCameraScanner');
  const alertBox = document.getElementById('scannerPermissionAlert');
  if (alertBox) alertBox.classList.add('hidden');

  const titleEl = document.getElementById('cameraScannerModalTitle');
  if (titleEl) {
    if (target === 'technician') {
      titleEl.textContent = 'Scan Barcode / QR (Mode Teknisi Tangani Tiket)';
    } else if (target === 'arrival') {
      titleEl.textContent = 'Scan Barcode Alat (Validasi Kedatangan Teknisi)';
    } else if (target === 'resolve') {
      titleEl.textContent = 'Scan Barcode Alat (Validasi Selesai Penanganan)';
    } else if (target === 'history') {
      titleEl.textContent = 'Scan Barcode untuk Riwayat Alat';
    } else if (target === 'disposal_add') {
      titleEl.textContent = 'Scan Barcode Tambah Aset ke Bundel BAP';
    } else if (target === 'disposal_verify') {
      titleEl.textContent = 'Scan Barcode Verifikasi Fisik Barang (BAP)';
    } else if (target === 'loan') {
      titleEl.textContent = 'Scan Barcode Perangkat untuk Peminjaman';
    } else if (target === 'loan_return') {
      titleEl.textContent = 'Scan Barcode Perangkat (Verifikasi Pengembalian)';
    } else {
      titleEl.textContent = 'Pemindai Barcode / QR Code Alat';
    }
  }

  modal.classList.remove('hidden');

  // Trigger system permission prompt directly
  await forceRequestCameraPermission();
}

async function forceRequestCameraPermission() {
  const alertBox = document.getElementById('scannerPermissionAlert');
  const helpText = document.getElementById('scannerPermissionHelpText');

  // Check if secure context (HTTPS or localhost)
  const isSecure = window.isSecureContext || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (!isSecure) {
    if (alertBox) alertBox.classList.remove('hidden');
    if (helpText) {
      helpText.innerHTML = `
        Browser HP (Chrome/Safari) secara otomatis membatasi video stream langsung jika web dibuka via <strong>HTTP (IP Wi-Fi lokal)</strong> tanpa HTTPS.<br>
        <strong>Solusi Terbaik & Instan:</strong> Gunakan tombol <strong>'Jepret Foto Barcode (Kamera HP Bawaan)'</strong> di bawah, yang dapat langsung membuka kamera HP Anda tanpa batasan.
      `;
    }
  }

  try {
    // 1. Force the native system browser permission prompt
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } }
      });
      // Permission granted! Stop the test stream so Html5Qrcode can bind
      stream.getTracks().forEach(track => track.stop());
      if (alertBox) alertBox.classList.add('hidden');
    }

    // 2. Start Html5Qrcode Scanner
    startHtml5QrCodeScanner();
  } catch (err) {
    console.warn("Camera permission error:", err);
    if (alertBox) alertBox.classList.remove('hidden');
    if (helpText) {
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        helpText.innerHTML = `
          <strong>Izin Kamera Ditolak:</strong> Silakan buka setelan browser HP Anda (ikon gembok / setelan situs di samping alamat URL) dan ubah izin Kamera menjadi <strong>Izinkan (Allow)</strong>, lalu tekan tombol di bawah untuk meminta ulang.
        `;
      } else {
        helpText.innerHTML = `
          Kamera tidak dapat diakses langsung (${err.message || err.name}). Gunakan opsi <strong>'Jepret Foto Barcode'</strong> di bawah untuk langsung memotret dengan kamera HP.
        `;
      }
    }
    showToast("Izin kamera diperlukan oleh browser.", "error");
  }
}

function startHtml5QrCodeScanner() {
  if (html5QrScannerInstance) {
    try { html5QrScannerInstance.stop(); } catch (e) {}
    html5QrScannerInstance = null;
  }

  if (window.Html5Qrcode) {
    html5QrScannerInstance = new Html5Qrcode("qrReader");
    const config = { fps: 12, qrbox: { width: 250, height: 250 } };

    html5QrScannerInstance.start(
      { facingMode: "environment" },
      config,
      onScanSuccess,
      onScanFailure
    ).catch(err => {
      console.warn("Html5Qrcode start error:", err);
      const alertBox = document.getElementById('scannerPermissionAlert');
      if (alertBox) alertBox.classList.remove('hidden');
    });
  }
}

async function handleScanFromFile(input) {
  if (input.files && input.files[0]) {
    const file = input.files[0];
    showToast('Memproses foto barcode dari kamera HP...', 'info');

    let qrScanner = html5QrScannerInstance;
    if (!qrScanner && window.Html5Qrcode) {
      qrScanner = new Html5Qrcode("qrReader");
    }

    if (qrScanner) {
      try {
        const decodedText = await qrScanner.scanFile(file, true);
        onScanSuccess(decodedText);
      } catch (err) {
        showToast('Barcode tidak terdeteksi pada foto. Pastikan posisi stiker barcode jelas & terang.', 'error');
      }
    }
  }
}

function closeCameraScanner() {
  const modal = document.getElementById('modalCameraScanner');
  modal.classList.add('hidden');
  if (html5QrScannerInstance) {
    html5QrScannerInstance.stop().then(() => {
      html5QrScannerInstance.clear();
      html5QrScannerInstance = null;
    }).catch(e => {
      html5QrScannerInstance = null;
    });
  }
}

function onScanSuccess(decodedText) {
  closeCameraScanner();
  showToast(`Scan Berhasil: ${decodedText}`, 'success');

  let extractedTag = decodedText;
  // If the scanned text is a URL, parse asset_id parameter
  if (decodedText.includes('asset_id=') || decodedText.includes('asset=')) {
    try {
      const url = new URL(decodedText);
      extractedTag = url.searchParams.get('asset_id') || url.searchParams.get('asset');
    } catch (e) {
      // Fallback regex
      const match = decodedText.match(/[?&]asset_id=([^&]+)/);
      if (match) extractedTag = decodeURIComponent(match[1]);
    }
  }

  // Also parse ticket number parameter if scanned from a ticket QR
  if (decodedText.includes('ticket=') || decodedText.includes('track=')) {
    try {
      const url = new URL(decodedText);
      extractedTag = url.searchParams.get('ticket') || url.searchParams.get('track');
    } catch (e) {
      const match = decodedText.match(/[?&](?:ticket|track)=([^&]+)/);
      if (match) extractedTag = decodeURIComponent(match[1]);
    }
  }

  if (activeScanTarget === 'report') {
    selectAssetByTag(extractedTag);
  } else if (activeScanTarget === 'history') {
    inspectAssetHistoryByTag(extractedTag);
  } else if (activeScanTarget === 'arrival') {
    submitArrivalScan(arrivalTargetTicketId, extractedTag);
  } else if (activeScanTarget === 'resolve') {
    submitResolveScan(arrivalTargetTicketId, extractedTag);
  } else if (activeScanTarget === 'technician') {
    handleTechnicianScanGeneral(extractedTag);
  } else if (activeScanTarget === 'disposal_add') {
    handleScanAddDisposalItem(extractedTag);
  } else if (activeScanTarget === 'disposal_verify') {
    handleScanVerifyDisposalItem(extractedTag);
  } else if (activeScanTarget === 'loan') {
    handleScanAddLoanAsset(extractedTag);
  } else if (activeScanTarget === 'loan_return') {
    handleScanVerifyLoanReturn(extractedTag);
  }
}

function openTechnicianScanner() {
  arrivalTargetTicketId = null;
  arrivalTargetExpectedTag = null;
  openCameraScanner('technician');
}

function handleScanArrivalClick(ticketId, assetTag) {
  arrivalTargetTicketId = ticketId;
  arrivalTargetExpectedTag = assetTag;
  openCameraScanner('arrival');
}

function triggerScanArrivalForModal() {
  if (currentManagingTicket) {
    arrivalTargetTicketId = currentManagingTicket.id;
    arrivalTargetExpectedTag = currentManagingTicket.asset_tag;
    openCameraScanner('arrival');
  }
}

function handleScanResolveClick(ticketId, assetTag) {
  arrivalTargetTicketId = ticketId;
  arrivalTargetExpectedTag = assetTag;
  openCameraScanner('resolve');
}

function triggerScanResolveForModal() {
  if (currentManagingTicket) {
    arrivalTargetTicketId = currentManagingTicket.id;
    arrivalTargetExpectedTag = currentManagingTicket.asset_tag;
    openCameraScanner('resolve');
  }
}

async function handleTechnicianScanGeneral(tag) {
  const tech = currentUser ? currentUser.name : 'Teknisi IT';
  try {
    const res = await fetch('/api/tickets/scan-technician', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: tag, technician_name: tech })
    });
    const json = await res.json();
    if (json.success) {
      if (json.has_ticket) {
        showToast(json.message, 'success');
        await refreshDashboardData();
        openTicketActionModal(json.ticket.id);
      } else {
        showToast(json.message, 'info');
        if (json.asset && json.asset.asset_tag) {
          inspectAssetHistoryByTag(json.asset.asset_tag);
        }
      }
    } else {
      showToast(json.message || `Barcode '${tag}' tidak cocok.`, 'error');
    }
  } catch (err) {
    showToast('Gagal memproses scan: ' + err.message, 'error');
  }
}

async function submitArrivalScan(ticketId, scannedTag) {
  const tech = currentUser ? currentUser.name : 'Teknisi IT';
  try {
    const res = await fetch(`/api/tickets/${ticketId}/scan-arrival`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ asset_tag: scannedTag, technician_name: tech })
    });
    const json = await res.json();
    if (json.success) {
      showToast(json.message, 'success');
      refreshDashboardData();
      if (currentManagingTicket && currentManagingTicket.id === ticketId) {
        openTicketActionModal(ticketId);
      }
    } else {
      showToast(json.message || 'Gagal memvalidasi scan kedatangan', 'error');
    }
  } catch (err) {
    showToast('Terjadi kesalahan saat memproses scan kedatangan: ' + err.message, 'error');
  }
}

async function submitResolveScan(ticketId, scannedTag) {
  const tech = currentUser ? currentUser.name : 'Teknisi IT';
  const notesEl = document.getElementById('actionTechnicianNotes');
  const notes = notesEl ? notesEl.value : '';
  try {
    const res = await fetch(`/api/tickets/${ticketId}/scan-resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        asset_tag: scannedTag,
        technician_notes: notes || 'Perbaikan selesai dan fisik alat diverifikasi melalui scan barcode.',
        technician_name: tech
      })
    });
    const json = await res.json();
    if (json.success) {
      showToast(json.message, 'success');
      closeTicketActionModal();
      await refreshDashboardData();
    } else {
      showToast(json.message || 'Gagal memvalidasi scan selesai', 'error');
    }
  } catch (err) {
    showToast('Terjadi kesalahan saat memproses scan selesai: ' + err.message, 'error');
  }
}

function onScanFailure(error) {
  // Silent frame retry
}

// -------------------------------------------------------------
// PHOTO ATTACHMENT
// -------------------------------------------------------------
function handlePhotoSelect(input) {
  if (input.files && input.files[0]) {
    const file = input.files[0];
    const reader = new FileReader();
    reader.onload = function(e) {
      document.getElementById('photoPreview').src = e.target.result;
      document.getElementById('photoPreviewContainer').classList.remove('hidden');
    };
    reader.readAsDataURL(file);
  }
}

function clearPhotoAttachment() {
  document.getElementById('ticketPhoto').value = '';
  document.getElementById('photoPreview').src = '';
  document.getElementById('photoPreviewContainer').classList.add('hidden');
}

// -------------------------------------------------------------
// TICKET SUBMISSION (PUBLIC FORM)
// -------------------------------------------------------------
async function handleReportSubmit(e) {
  e.preventDefault();
  const btn = document.getElementById('btnSubmitReport');
  btn.disabled = true;
  btn.innerHTML = `<i data-lucide="loader-2" class="w-5 h-5 animate-spin"></i><span>Mengirim Laporan...</span>`;
  refreshIcons();

  try {
    const form = document.getElementById('reportIssueForm');
    const formData = new FormData(form);

    const res = await fetch('/api/tickets', {
      method: 'POST',
      body: formData
    });

    const json = await res.json();
    if (json.success) {
      document.getElementById('createdTicketNumberDisplay').textContent = json.ticket_number;
      document.getElementById('modalTicketCreated').classList.remove('hidden');
      
      // Reset form
      form.reset();
      clearPhotoAttachment();
      // Reload assets so broken status reflects
      loadAssets();
    } else {
      showToast(json.message || 'Gagal mengirim laporan', 'error');
    }
  } catch (err) {
    showToast('Terjadi kesalahan jaringan: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<i data-lucide="send" class="w-5 h-5"></i><span>Kirim Laporan & Buat Nomor Tiket Resi</span>`;
    refreshIcons();
  }
}

function closeModalCreatedTicket() {
  document.getElementById('modalTicketCreated').classList.add('hidden');
}

function copyCreatedTicketNumber() {
  const num = document.getElementById('createdTicketNumberDisplay').textContent;
  navigator.clipboard.writeText(num).then(() => {
    showToast(`Nomor Tiket ${num} berhasil disalin!`, 'success');
  });
}

function goToTrackCreatedTicket() {
  const num = document.getElementById('createdTicketNumberDisplay').textContent;
  closeModalCreatedTicket();
  navigate('track');
  document.getElementById('trackInput').value = num;
  handleTrackSearch();
}

// -------------------------------------------------------------
// GUEST TICKET TRACKING
// -------------------------------------------------------------
async function handleTrackSearch() {
  const input = document.getElementById('trackInput').value.trim();
  if (!input) {
    showToast('Masukkan nomor tiket terlebih dahulu', 'error');
    return;
  }

  try {
    const res = await fetch(`/api/tickets/track/${encodeURIComponent(input)}`);
    const json = await res.json();

    if (json.success && json.data) {
      renderTrackingResult(json.data);
    } else {
      showToast(json.message || 'Nomor tiket tidak ditemukan', 'error');
      document.getElementById('trackingResult').classList.add('hidden');
    }
  } catch (err) {
    showToast('Gagal memuat status tiket', 'error');
  }
}

function renderTrackingResult(ticket) {
  const resultCard = document.getElementById('trackingResult');
  resultCard.classList.remove('hidden');

  document.getElementById('trackTicketNumber').textContent = ticket.ticket_number;
  document.getElementById('trackCreatedDate').textContent = `Dibuat pada: ${formatWib(ticket.created_at)}`;
  
  // Status Badge
  const statusBadge = document.getElementById('trackStatusBadge');
  statusBadge.textContent = ticket.status;
  if (ticket.status === 'Open') {
    statusBadge.className = 'inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm font-bold bg-rose-100 text-rose-800 border border-rose-300';
  } else if (ticket.status === 'In Progress') {
    statusBadge.className = 'inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm font-bold bg-amber-100 text-amber-800 border border-amber-300';
  } else if (ticket.status === 'Resolved') {
    statusBadge.className = 'inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm font-bold bg-emerald-100 text-emerald-800 border border-emerald-300';
  } else {
    statusBadge.className = 'inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm font-bold bg-slate-100 text-slate-800 border border-slate-300';
  }

  // Stepper Visualizer
  const stepOpen = document.getElementById('stepDotOpen');
  const stepProg = document.getElementById('stepDotProgress');
  const stepRes = document.getElementById('stepDotResolved');
  const stepClose = document.getElementById('stepDotClosed');

  // Reset steps
  [stepOpen, stepProg, stepRes, stepClose].forEach(s => {
    s.className = "w-10 h-10 rounded-full bg-slate-200 text-slate-400 flex items-center justify-center z-10";
  });

  if (ticket.status === 'Open') {
    stepOpen.className = "w-10 h-10 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-md z-10 pulse-badge";
  } else if (ticket.status === 'In Progress') {
    stepOpen.className = "w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center z-10";
    stepProg.className = "w-10 h-10 rounded-full bg-amber-500 text-white flex items-center justify-center shadow-md z-10 pulse-badge";
  } else if (ticket.status === 'Resolved') {
    stepOpen.className = "w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center z-10";
    stepProg.className = "w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center z-10";
    stepRes.className = "w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-md z-10";
  } else if (ticket.status === 'Closed') {
    stepOpen.className = "w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center z-10";
    stepProg.className = "w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center z-10";
    stepRes.className = "w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center z-10";
    stepClose.className = "w-10 h-10 rounded-full bg-slate-800 text-white flex items-center justify-center shadow-md z-10";
  }

  // Info Details
  document.getElementById('trackAssetName').textContent = `${ticket.asset_name || 'Perangkat Umum'} (${ticket.asset_tag || 'N/A'})`;
  document.getElementById('trackAssetLoc').textContent = ticket.asset_location || '-';
  document.getElementById('trackReporter').textContent = `${ticket.reporter_name} (${ticket.department})`;
  document.getElementById('trackPriority').textContent = ticket.priority;
  document.getElementById('trackIssueDesc').textContent = ticket.issue_description;

  // Tech Notes
  const techNotesEl = document.getElementById('trackTechNotes');
  if (ticket.technician_notes) {
    techNotesEl.textContent = ticket.technician_notes;
    techNotesEl.className = 'text-sm text-slate-800 font-medium leading-relaxed';
  } else {
    techNotesEl.textContent = 'Teknisi belum menambahkan catatan pengerjaan. Tiket sedang berada dalam antrean layanan.';
    techNotesEl.className = 'text-sm text-slate-500 italic leading-relaxed';
  }
  document.getElementById('trackAssignedTo').textContent = ticket.assigned_to || 'Tim IT Helpdesk';

  // Photo
  const photoBox = document.getElementById('trackPhotoBox');
  if (ticket.photo_url) {
    photoBox.classList.remove('hidden');
    document.getElementById('trackPhotoImg').src = ticket.photo_url;
  } else {
    photoBox.classList.add('hidden');
  }

  // Logs
  const logsContainer = document.getElementById('trackLogsContainer');
  logsContainer.innerHTML = '';
  if (ticket.logs && ticket.logs.length > 0) {
    ticket.logs.forEach(log => {
      const item = document.createElement('div');
      item.className = 'border-l-2 border-sky-400 pl-3 py-1 text-xs';
      item.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="font-bold text-slate-800">${log.action}</span>
          <span class="text-slate-400 text-[10px]">${formatWib(log.created_at)}</span>
        </div>
        <p class="text-slate-600 mt-0.5">${log.notes || ''}</p>
        <span class="text-[10px] text-slate-400">Oleh: ${log.actor_name}</span>
      `;
      logsContainer.appendChild(item);
    });
  } else {
    logsContainer.innerHTML = '<p class="text-xs text-slate-400 italic">Belum ada riwayat aktivitas log.</p>';
  }

  refreshIcons();
}

// -------------------------------------------------------------
// AUTHENTICATION & LOGIN PORTAL
// -------------------------------------------------------------
function openLoginModal() {
  document.getElementById('modalLogin').classList.remove('hidden');
  refreshIcons();
}

function closeLoginModal() {
  document.getElementById('modalLogin').classList.add('hidden');
}

function fillLoginForm(user, pass) {
  document.getElementById('loginUsername').value = user;
  document.getElementById('loginPassword').value = pass;
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  const username = document.getElementById('loginUsername').value;
  const password = document.getElementById('loginPassword').value;

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const json = await res.json();

    if (json.success) {
      currentUser = json.user;
      currentToken = json.token;
      localStorage.setItem('itsm_user', JSON.stringify(currentUser));
      localStorage.setItem('itsm_token', currentToken);
      
      closeLoginModal();
      updateAuthUI();
      showToast(`Selamat datang, ${currentUser.name}!`, 'success');
      navigate('dashboard');
    } else {
      showToast(json.message || 'Login gagal', 'error');
    }
  } catch (err) {
    showToast('Terjadi kesalahan saat login', 'error');
  }
}

function updateAuthUI() {
  const authSection = document.getElementById('authSection');
  const userSection = document.getElementById('userSection');

  if (currentUser) {
    authSection.classList.add('hidden');
    userSection.classList.remove('hidden');
    document.getElementById('navUserName').textContent = currentUser.name;
    document.getElementById('navUserRole').textContent = currentUser.role;
    const mobileName = document.getElementById('mobileUserName');
    const mobileRole = document.getElementById('mobileUserRole');
    if (mobileName) mobileName.textContent = currentUser.name;
    if (mobileRole) mobileRole.textContent = currentUser.role === 'admin' ? 'IT Manager' : 'Teknisi IT';
    document.getElementById('mobileLoginBtn')?.classList.add('hidden');
    document.getElementById('mobileLogoutBtn')?.classList.remove('hidden');
  } else {
    authSection.classList.remove('hidden');
    userSection.classList.add('hidden');
    document.getElementById('mobileLoginBtn')?.classList.remove('hidden');
    document.getElementById('mobileLogoutBtn')?.classList.add('hidden');
  }
}

function handleLogout() {
  currentUser = null;
  currentToken = null;
  localStorage.removeItem('itsm_user');
  localStorage.removeItem('itsm_token');
  updateAuthUI();
  navigate('report');
  showToast('Anda telah keluar dari Portal IT', 'info');
}

// -------------------------------------------------------------
// INTERNAL DASHBOARD: DATA REFRESH & STATS
// -------------------------------------------------------------
async function refreshDashboardData() {
  await Promise.all([
    loadStats(),
    loadTicketsQueue(),
    loadAssets(),
    loadMaintenanceSchedules(),
    loadDisposals(),
    loadLoans(),
    loadSpareParts(),
    loadNotifications()
  ]);
}

async function loadStats() {
  try {
    const res = await fetch('/api/stats');
    const json = await res.json();
    if (json.success && json.data) {
      const { assets, tickets, dueMaintenance } = json.data;
      document.getElementById('statOpenTickets').textContent = tickets.open;
      document.getElementById('statProgressTickets').textContent = tickets.inProgress;
      document.getElementById('statActiveAssets').textContent = assets.active;
      document.getElementById('statDueMaintenance').textContent = dueMaintenance;

      document.getElementById('badgeTicketCount').textContent = tickets.open;
      document.getElementById('badgeAssetCount').textContent = assets.total;

      const setCount = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
      };
      setCount('ticketCountAll', tickets.total);
      setCount('ticketCountOpen', tickets.open);
      setCount('ticketCountProgress', tickets.inProgress);
      setCount('ticketCountResolved', tickets.resolved);

      const maintAlert = document.getElementById('badgeMaintenanceAlert');
      if (dueMaintenance > 0) {
        maintAlert.classList.remove('hidden');
        maintAlert.textContent = dueMaintenance;
      } else {
        maintAlert.classList.add('hidden');
      }
    }
  } catch (err) {
    console.error('Failed to load stats:', err);
  }
}

// -------------------------------------------------------------
// TICKETS QUEUE MANAGEMENT (AGENT & ADMIN)
// -------------------------------------------------------------
let allTicketsCache = [];

async function loadTicketsQueue() {
  try {
    let url = '/api/tickets';
    if (currentTicketFilter && currentTicketFilter !== 'All') {
      url += `?status=${encodeURIComponent(currentTicketFilter)}`;
    }
    const res = await fetch(url);
    const json = await res.json();
    if (json.success) {
      allTicketsCache = json.data;
      renderTicketTable(allTicketsCache);
    }
  } catch (err) {
    console.error('Failed to load tickets:', err);
  }
}

function filterTicketsByStatus(status) {
  currentTicketFilter = status;
  // Update button active states
  const buttons = document.querySelectorAll('.filter-status-btn');
  buttons.forEach(btn => {
    if (btn.textContent.trim().toLowerCase() === status.toLowerCase() || (status === 'All' && btn.textContent.trim() === 'Semua')) {
      btn.className = "filter-status-btn active px-3 py-1.5 text-xs font-bold rounded-lg bg-slate-900 text-white";
    } else {
      btn.className = "filter-status-btn px-3 py-1.5 text-xs font-bold rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200";
    }
  });
  loadTicketsQueue();
}

function handleTicketSearch(e) {
  const query = e.target.value.toLowerCase();
  const filtered = allTicketsCache.filter(t => 
    t.ticket_number.toLowerCase().includes(query) ||
    t.reporter_name.toLowerCase().includes(query) ||
    t.asset_name.toLowerCase().includes(query) ||
    t.issue_description.toLowerCase().includes(query)
  );
  renderTicketTable(filtered);
}

function renderTicketTable(tickets) {
  const tbody = document.getElementById('ticketTableBody');
  const empty = document.getElementById('ticketEmptyState');
  tbody.innerHTML = '';

  if (!tickets || tickets.length === 0) {
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  tickets.forEach(t => {
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-50 transition-colors';

    let statusBadge = '';
    if (t.status === 'Open') {
      statusBadge = '<span class="px-2.5 py-1 text-xs font-bold rounded-full bg-rose-100 text-rose-800 border border-rose-200">Open</span>';
    } else if (t.status === 'In Progress') {
      statusBadge = '<span class="px-2.5 py-1 text-xs font-bold rounded-full bg-amber-100 text-amber-800 border border-amber-200">In Progress</span>';
    } else if (t.status === 'Resolved') {
      statusBadge = '<span class="px-2.5 py-1 text-xs font-bold rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">Resolved</span>';
    } else {
      statusBadge = '<span class="px-2.5 py-1 text-xs font-bold rounded-full bg-slate-100 text-slate-700 border border-slate-200">Closed</span>';
    }

    let priorityBadge = '';
    if (t.priority === 'Critical') priorityBadge = '<span class="text-xs font-black text-rose-600">CRITICAL</span>';
    else if (t.priority === 'High') priorityBadge = '<span class="text-xs font-bold text-amber-600">High</span>';
    else if (t.priority === 'Medium') priorityBadge = '<span class="text-xs font-medium text-slate-600">Medium</span>';
    else priorityBadge = '<span class="text-xs text-slate-400">Low</span>';

    let actionBtnHtml = '';
    if (!t.arrived_at && t.status !== 'Resolved' && t.status !== 'Closed') {
      actionBtnHtml = `
        <button onclick="handleScanArrivalClick(${t.id}, '${t.asset_tag}')" class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-xs transition-all flex items-center gap-1.5" title="Pindai Barcode Fisik Alat Saat Tiba di Lokasi">
          <i data-lucide="scan" class="w-3.5 h-3.5"></i>
          <span>Scan Tangani</span>
        </button>
      `;
    } else if (t.arrived_at && t.status === 'In Progress') {
      actionBtnHtml = `
        <button onclick="handleScanResolveClick(${t.id}, '${t.asset_tag}')" class="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-xs font-bold shadow-xs transition-all flex items-center gap-1.5" title="Pindai Barcode Fisik Alat Saat Perbaikan Selesai">
          <i data-lucide="check-circle" class="w-3.5 h-3.5"></i>
          <span>Scan Selesai</span>
        </button>
      `;
    } else {
      actionBtnHtml = `
        <button onclick="openTicketActionModal(${t.id}, true)" class="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold shadow-xs transition-all flex items-center gap-1" title="Lihat Rekap Audit SLA">
          <i data-lucide="file-text" class="w-3.5 h-3.5 text-slate-500"></i>
          <span>Detail</span>
        </button>
      `;
    }

    tr.innerHTML = `
      <td class="py-3 px-4 text-xs font-bold font-mono">
        <button onclick="openTicketActionModal(${t.id}, ${t.status === 'Resolved' || t.status === 'Closed'})" class="text-sky-700 hover:text-sky-900 hover:underline flex items-center gap-1" title="Klik untuk lihat detail tiket">
          <span>${t.ticket_number}</span>
          <i data-lucide="external-link" class="w-3 h-3 text-slate-400"></i>
        </button>
        <button onclick="copyText('${t.ticket_number}')" class="copy-btn ml-1 text-slate-400" title="Salin nomor tiket">
          <i data-lucide="copy" class="w-3 h-3"></i>
        </button>
        ${t.ticket_type === 'Maintenance' ? '<span class="block text-[10px] text-indigo-600 font-sans font-bold mt-0.5">[Maintenance]</span>' : ''}
      </td>
      <td class="py-3 px-4">
        <span class="font-bold text-slate-800">${t.asset_name || 'Alat Umum'}</span>
        <span class="block text-[11px] text-slate-400 font-mono">${t.asset_tag || '-'}</span>
      </td>
      <td class="py-3 px-4">
        <span class="font-medium text-slate-800">${t.reporter_name}</span>
        <span class="block text-[11px] text-slate-500">${t.department}</span>
      </td>
      <td class="py-3 px-4 max-w-xs truncate text-xs text-slate-700" title="${t.issue_description}">
        ${t.issue_description}
      </td>
      <td class="py-3 px-4">${priorityBadge}</td>
      <td class="py-3 px-4">
        ${statusBadge}
        ${t.arrived_at ? `<span class="block text-[10px] font-bold text-emerald-700 mt-0.5">⚡ Tanggap: ${t.response_time_minutes}m</span>` : ''}
        ${t.resolved_at ? `<span class="block text-[10px] font-bold text-indigo-700 mt-0.5">🛠️ Kerja: ${t.work_time_minutes || 0}m (Total ${t.resolution_time_minutes || 0}m)</span>` : ''}
      </td>
      <td class="py-3 px-4 text-right">
        <div class="flex items-center justify-end">
          ${actionBtnHtml}
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });

  refreshIcons();
}

// -------------------------------------------------------------
// TICKET ACTION MODAL (UPDATE STATUS & NOTES)
// -------------------------------------------------------------
let currentManagingTicket = null;

async function openTicketActionModal(ticketId, isDetailMode = false) {
  try {
    const res = await fetch(`/api/tickets/${ticketId}`);
    const json = await res.json();
    if (json.success && json.data) {
      currentManagingTicket = json.data;
      const t = currentManagingTicket;
      const isReadOnly = Boolean(isDetailMode || t.status === 'Resolved' || t.status === 'Closed');

      document.getElementById('actionTicketId').value = t.id;
      document.getElementById('modalActionTicketNumber').textContent = t.ticket_number;
      document.getElementById('modalActionAssetName').textContent = `${t.asset_name} (${t.asset_tag || 'N/A'})`;
      document.getElementById('modalActionReporter').textContent = `${t.reporter_name} (${t.department})`;
      document.getElementById('modalActionDesc').textContent = t.issue_description;

      const subtitleEl = document.getElementById('modalActionHeaderSubtitle');
      if (subtitleEl) {
        subtitleEl.textContent = isReadOnly ? 'Detail & Rekap Penanganan Tiket' : 'Pembaruan Penanganan Tiket';
      }

      // SLA & Metrics display
      document.getElementById('modalSlaCreatedAt').textContent = t.created_at ? formatWib(t.created_at) : '-';
      const arrivalPrompt = document.getElementById('modalScanArrivalPrompt');
      const resolvePrompt = document.getElementById('modalScanResolvePrompt');

      if (t.arrived_at) {
        document.getElementById('modalSlaArrivedAt').textContent = formatWib(t.arrived_at);
        document.getElementById('modalSlaResponseDuration').textContent = `⚡ Waktu Tanggap: ${t.response_time_minutes} Menit`;
        if (arrivalPrompt) arrivalPrompt.classList.add('hidden');
        if (resolvePrompt) {
          if (t.status !== 'Resolved' && t.status !== 'Closed' && !isReadOnly) {
            resolvePrompt.classList.remove('hidden');
          } else {
            resolvePrompt.classList.add('hidden');
          }
        }
      } else {
        document.getElementById('modalSlaArrivedAt').textContent = 'Belum Scan Barcode';
        document.getElementById('modalSlaResponseDuration').textContent = '';
        if (arrivalPrompt) {
          if (isReadOnly) arrivalPrompt.classList.add('hidden');
          else arrivalPrompt.classList.remove('hidden');
        }
        if (resolvePrompt) resolvePrompt.classList.add('hidden');
      }

      if (t.resolved_at) {
        document.getElementById('modalSlaResolvedAt').textContent = formatWib(t.resolved_at);
        document.getElementById('modalSlaWorkDuration').textContent = `🛠️ Pengerjaan: ${t.work_time_minutes || 0}m | Total: ${t.resolution_time_minutes || 0}m`;
        if (arrivalPrompt) arrivalPrompt.classList.add('hidden');
        if (resolvePrompt) resolvePrompt.classList.add('hidden');
      } else {
        document.getElementById('modalSlaResolvedAt').textContent = 'Sedang Dikerjakan';
        document.getElementById('modalSlaWorkDuration').textContent = '';
      }

      const statusSelect = document.getElementById('actionStatusSelect');
      const assignedInput = document.getElementById('actionAssignedTo');
      const notesInput = document.getElementById('actionTechnicianNotes');

      statusSelect.value = t.status;
      assignedInput.value = t.assigned_to || (currentUser ? currentUser.name : '');
      notesInput.value = t.technician_notes || (isReadOnly ? '(Tidak ada catatan teknis)' : '');

      // Toggle Read-Only / Detail view vs Edit view
      const btnSave = document.getElementById('btnSaveTicketAction');
      const btnCancel = document.getElementById('btnCancelTicketAction');
      const btnClose = document.getElementById('btnCloseTicketActionDetail');

      if (isReadOnly) {
        // HIDE SIMPAN & BATAL, SHOW ONLY TUTUP
        if (btnSave) btnSave.classList.add('hidden');
        if (btnCancel) btnCancel.classList.add('hidden');
        if (btnClose) btnClose.classList.remove('hidden');

        statusSelect.disabled = true;
        assignedInput.disabled = true;
        notesInput.disabled = true;
        statusSelect.className = 'w-full text-xs border border-slate-200 rounded-xl p-2.5 bg-slate-100 text-slate-700 font-semibold cursor-not-allowed';
        assignedInput.className = 'w-full text-xs border border-slate-200 rounded-xl p-2.5 bg-slate-100 text-slate-700 cursor-not-allowed';
        notesInput.className = 'w-full text-xs border border-slate-200 rounded-xl p-3 bg-slate-100 text-slate-700 cursor-not-allowed';
      } else {
        // SHOW SIMPAN & BATAL, HIDE TUTUP
        if (btnSave) btnSave.classList.remove('hidden');
        if (btnCancel) btnCancel.classList.remove('hidden');
        if (btnClose) btnClose.classList.add('hidden');

        statusSelect.disabled = false;
        assignedInput.disabled = false;
        notesInput.disabled = false;
        statusSelect.className = 'w-full text-xs border border-slate-300 rounded-xl p-2.5 bg-white font-semibold focus:ring-2 focus:ring-sky-500';
        assignedInput.className = 'w-full text-xs border border-slate-300 rounded-xl p-2.5 bg-white focus:ring-2 focus:ring-sky-500';
        notesInput.className = 'w-full text-xs border border-slate-300 rounded-xl p-3 bg-white focus:ring-2 focus:ring-sky-500';
      }

      const photoWrap = document.getElementById('modalActionPhotoWrapper');
      if (t.photo_url) {
        photoWrap.classList.remove('hidden');
        document.getElementById('modalActionPhotoImg').src = t.photo_url;
        document.getElementById('modalActionPhotoLink').href = t.photo_url;
      } else {
        photoWrap.classList.add('hidden');
      }

      document.getElementById('modalTicketAction').classList.remove('hidden');
      refreshIcons();
    }
  } catch (err) {
    showToast('Gagal memuat detail tiket', 'error');
  }
}

function closeTicketActionModal() {
  document.getElementById('modalTicketAction').classList.add('hidden');
}

async function handleUpdateTicketStatus(e) {
  e.preventDefault();
  const ticketId = document.getElementById('actionTicketId').value;
  const status = document.getElementById('actionStatusSelect').value;
  const assigned_to = document.getElementById('actionAssignedTo').value;
  const technician_notes = document.getElementById('actionTechnicianNotes').value;
  const actor_name = currentUser ? currentUser.name : 'Teknisi IT';

  try {
    await runWithLoading(e.target, async () => {
      const res = await fetch(`/api/tickets/${ticketId}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, assigned_to, technician_notes, actor_name })
      });
      const json = await res.json();
      if (json.success) {
        showToast('Status tiket berhasil diperbarui', 'success');
        closeTicketActionModal();
        refreshDashboardData();
      } else {
        showToast(json.message || 'Gagal memperbarui status', 'error');
      }
    });
  } catch (err) {
    showToast('Terjadi kesalahan jaringan', 'error');
  }
}

// -------------------------------------------------------------
// ASSET MANAGEMENT (TABLE, ADD, EDIT, DELETE)
// -------------------------------------------------------------
function handleAssetSearch(e) {
  const query = e.target.value.toLowerCase();
  const filtered = cachedAssets.filter(a => 
    a.asset_tag.toLowerCase().includes(query) ||
    a.name.toLowerCase().includes(query) ||
    a.location.toLowerCase().includes(query) ||
    a.department.toLowerCase().includes(query)
  );
  renderAssetTable(filtered);
}

let selectedAssetIds = new Set();
let currentBundleAssetsData = [];

function renderAssetTable(assets) {
  const tbody = document.getElementById('assetTableBody');
  const emptyState = document.getElementById('assetEmptyState');
  if (!tbody) return;
  tbody.innerHTML = '';

  if (!assets || assets.length === 0) {
    if (emptyState) emptyState.classList.remove('hidden');
    updateAssetBatchActionBar();
    return;
  }
  if (emptyState) emptyState.classList.add('hidden');

  assets.forEach(a => {
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-50 transition-colors';

    let statusBadge = '';
    if (a.status === 'Aktif') {
      statusBadge = '<span class="px-2 py-0.5 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-800">Aktif</span>';
    } else if (a.status === 'Rusak') {
      statusBadge = '<span class="px-2 py-0.5 text-xs font-semibold rounded-full bg-rose-100 text-rose-800 font-bold">Rusak</span>';
    } else {
      statusBadge = '<span class="px-2 py-0.5 text-xs font-semibold rounded-full bg-amber-100 text-amber-800">Maintenance</span>';
    }

    const isChecked = selectedAssetIds.has(a.id);

    tr.innerHTML = `
      <td class="py-3 px-3 text-center">
        <input type="checkbox" class="asset-checkbox w-4 h-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 cursor-pointer" value="${a.id}" ${isChecked ? 'checked' : ''} onchange="handleAssetCheckboxChange(this, ${a.id})">
      </td>
      <td class="py-3 px-4 font-mono font-bold text-sky-800 text-xs">${a.asset_tag}</td>
      <td class="py-3 px-4">
        <span class="font-bold text-slate-800">${a.name}</span>
        <span class="block text-[11px] text-slate-400 font-mono truncate max-w-xs">${a.specifications || '-'}</span>
      </td>
      <td class="py-3 px-4 text-xs font-medium text-slate-600">${a.category}</td>
      <td class="py-3 px-4">
        <span class="font-medium text-slate-800 text-xs">${a.department}</span>
        <span class="block text-[11px] text-slate-400">${a.location}</span>
      </td>
      <td class="py-3 px-4">${statusBadge}</td>
      <td class="py-3 px-4 text-right">
        <div class="flex items-center justify-end gap-1.5 flex-wrap">
          <button onclick="openPrintStickerModal(${a.id})" title="Cetak Stiker Barcode & QR Satuan" class="px-2.5 py-1 text-sky-700 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg text-xs font-semibold flex items-center gap-1 shadow-xs transition-colors">
            <i data-lucide="qr-code" class="w-3.5 h-3.5"></i>
            <span>Label QR</span>
          </button>
          <button onclick="inspectAssetHistoryById(${a.id})" title="Lihat Riwayat Kerusakan" class="p-1.5 text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 rounded-lg border border-indigo-200">
            <i data-lucide="history" class="w-3.5 h-3.5"></i>
          </button>
          <button onclick="openEditAssetModal(${a.id})" title="Edit Aset" class="px-2.5 py-1 text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors">
            <i data-lucide="edit" class="w-3.5 h-3.5"></i>
            <span>Edit</span>
          </button>
          <button onclick="handleDeleteAsset(${a.id}, '${a.asset_tag}', '${a.name.replace(/'/g, "\\'")}')" title="Hapus Aset" class="px-2.5 py-1 text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors">
            <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
            <span>Hapus</span>
          </button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });

  const allCb = document.getElementById('selectAllAssetsCb');
  if (allCb && assets.length > 0) {
    const checkedCount = assets.filter(a => selectedAssetIds.has(a.id)).length;
    allCb.checked = (checkedCount === assets.length);
  }

  updateAssetBatchActionBar();
  refreshIcons();
}

function handleAssetCheckboxChange(cb, assetId) {
  if (cb.checked) {
    selectedAssetIds.add(assetId);
  } else {
    selectedAssetIds.delete(assetId);
  }

  const allCb = document.getElementById('selectAllAssetsCb');
  if (allCb && cachedAssets && cachedAssets.length > 0) {
    const checkedCount = cachedAssets.filter(a => selectedAssetIds.has(a.id)).length;
    allCb.checked = (checkedCount === cachedAssets.length);
  }

  updateAssetBatchActionBar();
}

function toggleSelectAllAssets(checked) {
  const checkboxes = document.querySelectorAll('.asset-checkbox');
  checkboxes.forEach(cb => {
    const id = parseInt(cb.value, 10);
    cb.checked = checked;
    if (checked) {
      selectedAssetIds.add(id);
    } else {
      selectedAssetIds.delete(id);
    }
  });
  updateAssetBatchActionBar();
}

function clearAssetSelection() {
  selectedAssetIds.clear();
  const allCb = document.getElementById('selectAllAssetsCb');
  if (allCb) allCb.checked = false;
  document.querySelectorAll('.asset-checkbox').forEach(cb => cb.checked = false);
  updateAssetBatchActionBar();
}

function updateAssetBatchActionBar() {
  const bar = document.getElementById('assetBatchActionBar');
  const countText = document.getElementById('assetBatchSelectedCountText');
  const btnText = document.getElementById('assetBatchPrintBtnText');
  if (!bar) return;

  const count = selectedAssetIds.size;
  if (count > 0) {
    bar.classList.remove('hidden');
    if (countText) countText.textContent = `${count} Aset Terpilih`;
    if (btnText) btnText.textContent = `Cetak Bundel Barcode (${count})`;
  } else {
    bar.classList.add('hidden');
  }
}

async function handleDeleteAsset(id, tag, name) {
  const confirmMsg = `Apakah Anda yakin ingin menghapus aset [${tag}] ${name || ''}?\n\nData aset ini akan dihapus permanen dari database PostgreSQL.`;
  if (!confirm(confirmMsg)) {
    return;
  }

  try {
    const res = await fetch(`/api/assets/${id}`, { method: 'DELETE' });
    const json = await res.json();
    if (json.success) {
      showToast(json.message || `Aset [${tag}] berhasil dihapus.`, 'success');
      await refreshDashboardData();
    } else {
      showToast(json.message || 'Gagal menghapus aset', 'error');
    }
  } catch (err) {
    showToast('Terjadi kesalahan saat menghapus aset: ' + err.message, 'error');
  }
}

async function autoGenerateNewAssetTag() {
  const category = document.getElementById('formAssetCategory') ? document.getElementById('formAssetCategory').value : 'Printer';
  try {
    const res = await fetch(`/api/assets/generate-tag?category=${encodeURIComponent(category || '')}`);
    const json = await res.json();
    if (json.success && json.asset_tag) {
      const tagInput = document.getElementById('formAssetTag');
      if (tagInput) tagInput.value = json.asset_tag;
    }
  } catch (e) {
    console.error('Failed to generate asset tag:', e);
  }
}

function onCategoryChangeGenerateTag(category) {
  // Only auto-update tag if adding a new asset
  const isEditing = Boolean(document.getElementById('assetFormId').value);
  if (!isEditing) {
    autoGenerateNewAssetTag();
  }
}

function openAddAssetModal() {
  document.getElementById('assetModalTitle').textContent = 'Tambah Aset IT Baru';
  document.getElementById('assetForm').reset();
  document.getElementById('assetFormId').value = '';
  document.getElementById('formAssetTag').disabled = false;
  document.getElementById('modalAssetForm').classList.remove('hidden');
  
  // Immediately generate unique tag
  autoGenerateNewAssetTag();
  refreshIcons();
}

function openEditAssetModal(assetId) {
  const asset = cachedAssets.find(a => a.id === assetId);
  if (!asset) return;

  document.getElementById('assetModalTitle').textContent = `Edit Aset: ${asset.asset_tag}`;
  document.getElementById('assetFormId').value = asset.id;
  document.getElementById('formAssetTag').value = asset.asset_tag;
  document.getElementById('formAssetTag').disabled = true; // Tag locked
  document.getElementById('formAssetName').value = asset.name;
  document.getElementById('formAssetCategory').value = asset.category;
  document.getElementById('formAssetDept').value = asset.department;
  document.getElementById('formAssetLocation').value = asset.location;
  document.getElementById('formAssetPurchaseDate').value = asset.purchase_date || '';
  document.getElementById('formAssetStatus').value = asset.status;
  document.getElementById('formAssetSpecs').value = asset.specifications || '';

  document.getElementById('modalAssetForm').classList.remove('hidden');
  refreshIcons();
}

function closeAssetModal() {
  document.getElementById('modalAssetForm').classList.add('hidden');
}

async function handleSaveAsset(e) {
  e.preventDefault();
  const id = document.getElementById('assetFormId').value;
  const payload = {
    asset_tag: document.getElementById('formAssetTag').value,
    name: document.getElementById('formAssetName').value,
    category: document.getElementById('formAssetCategory').value,
    department: document.getElementById('formAssetDept').value,
    location: document.getElementById('formAssetLocation').value,
    purchase_date: document.getElementById('formAssetPurchaseDate').value,
    status: document.getElementById('formAssetStatus').value,
    specifications: document.getElementById('formAssetSpecs').value
  };

  try {
    const url = id ? `/api/assets/${id}` : '/api/assets';
    const method = id ? 'PUT' : 'POST';

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const json = await res.json();
    if (json.success) {
      showToast(json.message, 'success');
      closeAssetModal();
      refreshDashboardData();
    } else {
      showToast(json.message || 'Gagal menyimpan aset', 'error');
    }
  } catch (err) {
    showToast('Terjadi kesalahan', 'error');
  }
}

// -------------------------------------------------------------
// PRINT LABEL STIKER (BARCODE & QR GENERATOR)
// -------------------------------------------------------------
async function openPrintStickerModal(assetId) {
  try {
    const res = await fetch(`/api/assets/${assetId}/qr`);
    const json = await res.json();
    if (json.success) {
      const { asset, qrDataUrl, reportUrl } = json;

      document.getElementById('labelAssetName').textContent = `${asset.name} (${asset.asset_tag})`;
      document.getElementById('labelAssetDept').textContent = `${asset.category} - Dept. ${asset.department}`;
      document.getElementById('labelQrImg').src = qrDataUrl;
      const urlTextEl = document.getElementById('labelQrUrlText');
      if (urlTextEl) {
        urlTextEl.textContent = reportUrl || '';
      }

      // Render Barcode with JsBarcode
      if (window.JsBarcode) {
        JsBarcode("#labelBarcodeSvg", asset.asset_tag, {
          format: "CODE128",
          width: 2,
          height: 48,
          displayValue: true,
          fontSize: 14,
          font: "monospace"
        });
      }

      document.getElementById('modalPrintLabel').classList.remove('hidden');
      refreshIcons();
    }
  } catch (err) {
    showToast('Gagal memuat barcode label', 'error');
  }
}

function closePrintModal() {
  document.getElementById('modalPrintLabel').classList.add('hidden');
}

// -------------------------------------------------------------
// BUNDLE / BATCH BARCODE & QR PRINTING (F2.1.2)
// -------------------------------------------------------------
let currentBundleAssets = [];

function openBundlePrintModal(mode = 'auto') {
  const modal = document.getElementById('modalBundlePrintLabel');
  if (!modal) return;

  // Populate department filter dropdown if available
  const bundleDept = document.getElementById('bundleDeptSelect');
  if (bundleDept && Array.isArray(cachedDepartments) && cachedDepartments.length > 0) {
    const currentVal = bundleDept.value || 'all';
    bundleDept.innerHTML = '<option value="all">Semua Departemen</option>';
    cachedDepartments.forEach(d => {
      const opt = document.createElement('option');
      opt.value = d.name;
      opt.textContent = `${d.name} (${d.code})`;
      bundleDept.appendChild(opt);
    });
    bundleDept.value = currentVal;
  }

  // Determine initial filter source
  const sourceSelect = document.getElementById('bundleSourceFilter');
  if (sourceSelect) {
    if (mode === 'selected' || (mode === 'auto' && selectedAssetIds.size > 0)) {
      sourceSelect.value = 'selected';
    } else if (sourceSelect.value === 'selected' && selectedAssetIds.size === 0) {
      sourceSelect.value = 'all';
    }
  }

  handleBundleFilterChange();
  modal.classList.remove('hidden');
  refreshIcons();
}

function closeBundlePrintModal() {
  const modal = document.getElementById('modalBundlePrintLabel');
  if (modal) modal.classList.add('hidden');
}

function handleBundleFilterChange() {
  const source = document.getElementById('bundleSourceFilter')?.value || 'selected';
  const deptWrapper = document.getElementById('bundleDeptFilterWrapper');
  const catWrapper = document.getElementById('bundleCatFilterWrapper');

  if (deptWrapper) {
    if (source === 'department') {
      deptWrapper.classList.remove('hidden');
    } else {
      deptWrapper.classList.add('hidden');
    }
  }

  if (catWrapper) {
    if (source === 'category') {
      catWrapper.classList.remove('hidden');
    } else {
      catWrapper.classList.add('hidden');
    }
  }

  loadAndRenderBundleLabels();
}

async function loadAndRenderBundleLabels() {
  const grid = document.getElementById('bundleStickersGrid');
  const badge = document.getElementById('bundleAssetCountBadge');
  const source = document.getElementById('bundleSourceFilter')?.value || 'selected';

  if (!grid) return;

  if (source === 'selected' && selectedAssetIds.size === 0) {
    currentBundleAssets = [];
    if (badge) badge.textContent = '0 Aset Terpilih';
    grid.className = 'col-span-full py-12 text-center';
    grid.innerHTML = `
      <div class="max-w-md mx-auto p-6 bg-slate-50 border border-dashed border-slate-300 rounded-2xl">
        <i data-lucide="check-square" class="w-10 h-10 text-slate-400 mx-auto mb-2"></i>
        <p class="font-bold text-slate-700 text-sm">Belum Ada Aset yang Dicentang</p>
        <p class="text-xs text-slate-500 mt-1 mb-4">Centang kotak pada baris tabel Master Aset, atau pilih opsi <b>"Semua Aset Aktif"</b> pada pilihan sumber aset di atas.</p>
        <button type="button" onclick="document.getElementById('bundleSourceFilter').value='all'; handleBundleFilterChange();" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold">
          Ganti ke Semua Aset
        </button>
      </div>
    `;
    refreshIcons();
    return;
  }

  if (badge) badge.textContent = 'Mengambil data QR & Barcode...';
  grid.className = 'col-span-full py-12 text-center text-slate-400';
  grid.innerHTML = `
    <div class="flex items-center justify-center gap-2">
      <i data-lucide="loader-2" class="w-5 h-5 animate-spin text-indigo-600"></i>
      <span class="text-xs font-semibold text-slate-600">Menghasilkan kode QR & data label...</span>
    </div>
  `;
  refreshIcons();

  try {
    const payload = {};
    if (source === 'selected') {
      payload.ids = Array.from(selectedAssetIds);
    } else if (source === 'department') {
      payload.department = document.getElementById('bundleDeptSelect')?.value || 'all';
    } else if (source === 'category') {
      payload.category = document.getElementById('bundleCatSelect')?.value || 'all';
    }

    const res = await fetch('/api/assets/bundle-qr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const json = await res.json();
    if (!json.success || !json.data) {
      throw new Error(json.message || 'Gagal mengambil data label');
    }

    currentBundleAssets = json.data;
    if (badge) {
      badge.textContent = `${currentBundleAssets.length} Aset Siap Cetak`;
    }

    renderBundleStickers();
  } catch (err) {
    console.error('Failed to load bundle QR:', err);
    if (badge) badge.textContent = 'Gagal memuat';
    grid.className = 'col-span-full py-8 text-center text-rose-500 text-xs';
    grid.innerHTML = `<p>Error: ${escapeHtml(err.message)}</p>`;
    showToast('Gagal memuat stiker barcode aset', 'error');
  }
}

function handleBundleLayoutChange() {
  renderBundleStickers();
}

function handleBundleLabelTypeChange() {
  renderBundleStickers();
}

function renderBundleStickers() {
  const container = document.getElementById('bundleStickersGrid');
  if (!container) return;

  if (currentBundleAssets.length === 0) {
    container.className = 'col-span-full py-8 text-center text-slate-400 text-xs';
    container.innerHTML = '<p>Tidak ada data aset yang cocok dengan filter yang dipilih.</p>';
    return;
  }

  container.className = 'space-y-6';

  const layout = document.getElementById('bundleLayoutSelect')?.value || 'grid-3-15';
  const labelType = document.getElementById('bundleLabelTypeSelect')?.value || 'full';

  // Determine items per sheet page and grid configuration
  let itemsPerPage = 15;
  let layoutGridClass = 'bundle-grid-3';
  let layoutLabel = '3 Kolom x 5 Baris (15 Label/Lembar)';
  let density = 'normal';

  if (layout === 'grid-3-18') {
    itemsPerPage = 18;
    layoutGridClass = 'bundle-grid-3-dense';
    layoutLabel = '3 Kolom Rapat x 6 Baris (18 Label/Lembar)';
    density = 'compact';
  } else if (layout === 'grid-3-15' || layout === 'grid-3') {
    itemsPerPage = 15;
    layoutGridClass = 'bundle-grid-3';
    layoutLabel = '3 Kolom x 5 Baris (15 Label/Lembar)';
    density = 'normal';
  } else if (layout === 'grid-2-10' || layout === 'grid-2') {
    itemsPerPage = 10;
    layoutGridClass = 'bundle-grid-2';
    layoutLabel = '2 Kolom x 5 Baris (10 Label/Lembar)';
    density = '2col-normal';
  } else if (layout === 'grid-2-8') {
    itemsPerPage = 8;
    layoutGridClass = 'bundle-grid-2';
    layoutLabel = '2 Kolom x 4 Baris (8 Label/Lembar)';
    density = 'large';
  } else if (layout === 'grid-1') {
    itemsPerPage = 99999;
    layoutGridClass = 'bundle-grid-1';
    layoutLabel = 'Thermal Roll (1 Kolom Kontinu)';
    density = 'normal';
  }

  const totalPages = Math.ceil(currentBundleAssets.length / itemsPerPage);
  let html = '';

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    const pageItems = currentBundleAssets.slice(pageIdx * itemsPerPage, (pageIdx + 1) * itemsPerPage);
    const startItem = pageIdx * itemsPerPage + 1;
    const endItem = pageIdx * itemsPerPage + pageItems.length;

    html += `
      <div class="bundle-sheet-page">
        <!-- Sheet Page Banner (Visible only on screen preview, hidden in print) -->
        <div class="sheet-page-banner no-print">
          <div class="flex items-center gap-2">
            <span class="px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 font-bold text-[10px] tracking-wide">
              LEMBAR HALAMAN ${pageIdx + 1} DARI ${totalPages}
            </span>
            <span class="text-slate-600 font-medium text-[11px]">
              (Stiker #${startItem} - #${endItem} dari total ${currentBundleAssets.length} aset)
            </span>
          </div>
          <div class="flex items-center gap-2 text-[10px] text-slate-500 font-semibold">
            <i data-lucide="file-text" class="w-3.5 h-3.5 text-slate-400"></i>
            <span>${layoutLabel}</span>
          </div>
        </div>

        <!-- Grid Container for this Page -->
        <div class="${layoutGridClass}">
    `;

    pageItems.forEach(a => {
      const assetTagSafe = escapeHtml(a.asset_tag || '');
      const assetNameSafe = escapeHtml(a.name || '-');
      const deptSafe = escapeHtml(a.department || '-');
      const locSafe = escapeHtml(a.location || '-');
      const catSafe = escapeHtml(a.category || 'Asset');

      if (labelType === 'barcode-only') {
        html += `
          <div class="asset-sticker-label border border-slate-300 rounded-xl p-2.5 bg-white shadow-2xs flex flex-col justify-between">
            <div class="flex items-center justify-between border-b border-slate-200 pb-1 mb-1 text-[9px]">
              <span class="font-extrabold text-slate-800 uppercase tracking-wider leading-none">ITSM RS HELPDESK</span>
              <span class="font-bold text-indigo-700 bg-indigo-50 px-1 py-0.5 rounded text-[8px]">${catSafe} • ${deptSafe}</span>
            </div>
            <div class="py-1 flex flex-col items-center justify-center">
              <svg id="barcode-bundle-${a.id}" class="max-w-full" data-barcode-h="24" data-barcode-w="1.2" data-barcode-fs="10"></svg>
              <p class="font-bold text-xs text-slate-900 mt-1 truncate max-w-full text-center" title="${assetNameSafe}">${assetNameSafe}</p>
              <p class="text-[9px] text-slate-500 leading-none mt-0.5">${locSafe}</p>
            </div>
            <div class="mt-1 pt-1 border-t border-dashed border-slate-200 text-center">
              <p class="text-[7.5px] text-slate-400 leading-none">Property of IT Dept • Scan Barcode Saat Inspeksi</p>
            </div>
          </div>
        `;
      } else if (labelType === 'qr-only') {
        const qrSize = density === 'compact' ? 'w-16 h-16' : 'w-20 h-20';
        html += `
          <div class="asset-sticker-label border border-slate-300 rounded-xl p-2.5 bg-white shadow-2xs flex flex-col items-center text-center justify-between">
            <div class="w-full flex items-center justify-between border-b border-slate-200 pb-1 mb-1 text-[9px]">
              <span class="font-extrabold text-slate-800 uppercase tracking-wider leading-none">ITSM RS HELPDESK</span>
              <span class="font-bold text-slate-700 font-mono text-[9px]">${assetTagSafe}</span>
            </div>
            <div class="my-0.5 flex flex-col items-center">
              <img src="${a.qrDataUrl}" alt="${assetTagSafe}" class="${qrSize} border border-slate-200 rounded p-0.5 bg-white object-contain mx-auto" />
              <span class="block text-[7.5px] font-bold text-slate-500 mt-0.5 uppercase tracking-tight">Scan Pengaduan</span>
            </div>
            <div class="w-full mt-0.5">
              <p class="font-bold text-xs text-slate-900 truncate" title="${assetNameSafe}">${assetNameSafe}</p>
              <p class="text-[9.5px] text-slate-600 truncate">${deptSafe} • ${locSafe}</p>
            </div>
            <div class="w-full mt-1 pt-1 border-t border-dashed border-slate-200 text-center">
              <p class="text-[7px] text-slate-400 leading-none">Portal IT Helpdesk Cepat</p>
            </div>
          </div>
        `;
      } else {
        // Full mode (QR + Barcode + Info)
        const cardPadding = density === 'compact' ? 'p-1.5' : (density === 'large' ? 'p-3' : 'p-2');
        const qrSize = density === 'compact' ? 'w-14 h-14' : (density === 'large' ? 'w-20 h-20' : 'w-16 h-16');
        const nameFont = density === 'compact' ? 'text-[11px]' : (density === 'large' ? 'text-sm' : 'text-xs');
        const infoFont = density === 'compact' ? 'text-[8.5px]' : (density === 'large' ? 'text-[11px]' : 'text-[9.5px]');
        const barcodeH = density === 'compact' ? 18 : (density === 'large' ? 32 : (density === '2col-normal' ? 26 : 22));
        const barcodeW = density === 'compact' ? 1.15 : (density === 'large' ? 1.35 : 1.22);
        const barcodeFont = density === 'compact' ? 9 : 10;

        html += `
          <div class="asset-sticker-label border border-slate-300 rounded-xl ${cardPadding} bg-white shadow-2xs flex flex-col justify-between">
            <!-- Top Header -->
            <div class="flex items-center justify-between border-b border-slate-200 pb-1 mb-1.5">
              <div class="flex items-center gap-1.5 min-w-0">
                <div class="w-4 h-4 rounded bg-indigo-600 text-white flex items-center justify-center font-black text-[8px] flex-shrink-0 leading-none">IT</div>
                <div class="truncate">
                  <p class="text-[9px] font-extrabold text-slate-800 uppercase tracking-wider leading-none truncate">ITSM RS HELPDESK</p>
                  <p class="text-[7.5px] text-slate-500 leading-none mt-0.5 truncate">Property of IT Dept</p>
                </div>
              </div>
              <span class="text-[8px] font-bold text-indigo-700 bg-indigo-50 px-1 py-0.5 rounded border border-indigo-200 flex-shrink-0">
                ${catSafe}
              </span>
            </div>

            <!-- Body: QR Code Left + Info & Barcode Right -->
            <div class="flex items-start gap-2">
              <div class="flex-shrink-0 text-center">
                <img src="${a.qrDataUrl}" alt="${assetTagSafe}" class="${qrSize} border border-slate-200 rounded p-0.5 bg-white object-contain shadow-2xs" />
                <span class="block text-[7px] font-bold text-slate-500 mt-0.5 leading-none">Scan Pengaduan</span>
              </div>
              <div class="flex-1 min-w-0 flex flex-col justify-between">
                <div>
                  <h4 class="font-bold ${nameFont} text-slate-900 truncate leading-snug" title="${assetNameSafe}">${assetNameSafe}</h4>
                  <p class="${infoFont} text-slate-600 mt-0.5 truncate leading-tight"><span class="font-semibold text-slate-700">Unit:</span> ${deptSafe}</p>
                  <p class="${infoFont} text-slate-600 truncate leading-tight"><span class="font-semibold text-slate-700">Lokasi:</span> ${locSafe}</p>
                </div>
                <div class="mt-1 pt-0.5 border-t border-slate-100 flex items-center justify-center overflow-hidden">
                  <svg id="barcode-bundle-${a.id}" class="max-w-full" data-barcode-h="${barcodeH}" data-barcode-w="${barcodeW}" data-barcode-fs="${barcodeFont}"></svg>
                </div>
              </div>
            </div>

            <!-- Footer hint -->
            <div class="mt-1.5 pt-1 border-t border-dashed border-slate-200 text-center">
              <p class="text-[7px] text-slate-400 leading-tight">Scan QR Code dengan kamera HP / Barcode Scanner untuk otomatis membuka tiket aduan</p>
            </div>
          </div>
        `;
      }
    });

    html += `
        </div>
      </div>
    `;
  }

  container.innerHTML = html;

  // Render barcodes with JsBarcode
  if (window.JsBarcode && (labelType === 'full' || labelType === 'barcode-only')) {
    currentBundleAssets.forEach(a => {
      const svgEl = document.getElementById(`barcode-bundle-${a.id}`);
      if (svgEl && a.asset_tag) {
        try {
          const bH = parseInt(svgEl.getAttribute('data-barcode-h') || '22', 10);
          const bW = parseFloat(svgEl.getAttribute('data-barcode-w') || '1.22');
          const bFs = parseInt(svgEl.getAttribute('data-barcode-fs') || '10', 10);

          JsBarcode(svgEl, a.asset_tag, {
            format: 'CODE128',
            lineColor: '#0f172a',
            width: bW,
            height: bH,
            displayValue: true,
            fontSize: bFs,
            margin: 1
          });
        } catch (e) {
          console.error('Barcode render error for asset', a.asset_tag, e);
        }
      }
    });
  }

  refreshIcons();
}

function printBundleLabels() {
  if (!currentBundleAssets || currentBundleAssets.length === 0) {
    showToast('Tidak ada data aset untuk dicetak', 'warning');
    return;
  }

  // 1. Ensure isolated print container on body
  let isolatedRoot = document.getElementById('bundlePrintIsolatedRoot');
  if (!isolatedRoot) {
    isolatedRoot = document.createElement('div');
    isolatedRoot.id = 'bundlePrintIsolatedRoot';
    document.body.appendChild(isolatedRoot);
  }

  // 2. Clone the printable area DOM nodes directly
  const previewArea = document.getElementById('printableBundleArea');
  if (!previewArea) return;

  isolatedRoot.innerHTML = '';
  // Clone nodes to keep SVG and img states exactly as rendered
  const clone = previewArea.cloneNode(true);
  while (clone.firstChild) {
    isolatedRoot.appendChild(clone.firstChild);
  }

  // 3. Mark body as printing active
  document.body.classList.add('bundle-printing-active');

  const cleanup = () => {
    document.body.classList.remove('bundle-printing-active');
    if (isolatedRoot) isolatedRoot.innerHTML = '';
    window.removeEventListener('afterprint', cleanup);
  };

  window.addEventListener('afterprint', cleanup);

  // Allow browser paint cycle to render the isolated DOM before invoking print
  setTimeout(() => {
    window.print();
    // Safety fallback cleanup
    setTimeout(cleanup, 3000);
  }, 120);
}

// -------------------------------------------------------------
// SCAN FOR HISTORY (TEKNISI INSPECTION - F2.3)
// -------------------------------------------------------------
function renderHistoryQuickList(assets) {
  const container = document.getElementById('historyQuickAssetList');
  if (!container) return;
  container.innerHTML = '';

  assets.forEach(a => {
    const btn = document.createElement('button');
    btn.className = "w-full text-left px-3 py-2 rounded-xl border border-slate-200 hover:border-sky-300 hover:bg-sky-50 transition-colors flex items-center justify-between text-xs";
    btn.onclick = () => inspectAssetHistoryById(a.id);
    btn.innerHTML = `
      <div>
        <span class="font-bold text-slate-800">${a.name}</span>
        <span class="block text-[10px] text-slate-400 font-mono">${a.asset_tag}</span>
      </div>
      <i data-lucide="chevron-right" class="w-3.5 h-3.5 text-slate-400"></i>
    `;
    container.appendChild(btn);
  });
  refreshIcons();
}

async function inspectAssetHistoryByTag(tag) {
  try {
    const res = await fetch(`/api/assets/by-tag/${encodeURIComponent(tag)}`);
    const json = await res.json();
    if (json.success && json.data) {
      inspectAssetHistoryById(json.data.id);
    } else {
      showToast(`Aset '${tag}' tidak ditemukan`, 'error');
    }
  } catch (err) {
    showToast('Gagal memuat history aset', 'error');
  }
}

async function inspectAssetHistoryById(assetId) {
  switchTab('scan');
  try {
    const res = await fetch(`/api/assets/${assetId}`);
    const json = await res.json();
    if (json.success && json.data) {
      const asset = json.data;

      document.getElementById('historyPlaceholder').classList.add('hidden');
      const details = document.getElementById('historyDetails');
      details.classList.remove('hidden');

      // Asset Header Info
      let ticketHistoryHtml = '';
      if (asset.tickets && asset.tickets.length > 0) {
        asset.tickets.forEach(t => {
          let statusBadge = '';
          if (t.status === 'Resolved') statusBadge = '<span class="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full">Selesai</span>';
          else if (t.status === 'In Progress') statusBadge = '<span class="text-[10px] bg-amber-100 text-amber-800 font-bold px-2 py-0.5 rounded-full">In Progress</span>';
          else statusBadge = '<span class="text-[10px] bg-rose-100 text-rose-800 font-bold px-2 py-0.5 rounded-full">Open</span>';

          ticketHistoryHtml += `
            <div class="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
              <div class="flex items-center justify-between">
                <span class="font-mono font-bold text-xs text-sky-700">${t.ticket_number}</span>
                ${statusBadge}
              </div>
              <p class="text-xs text-slate-800 font-semibold">${t.issue_description}</p>
              ${t.technician_notes ? `
                <div class="bg-white p-2.5 rounded-lg border border-slate-200 text-xs text-slate-700">
                  <span class="text-[10px] font-bold text-slate-400 block uppercase">Catatan Penanganan:</span>
                  ${t.technician_notes}
                </div>
              ` : ''}
              <div class="flex items-center justify-between text-[10px] text-slate-400 pt-1">
                <span>Pelapor: ${t.reporter_name} (${t.department})</span>
                <span>${formatWib(t.created_at, false)}</span>
              </div>
            </div>
          `;
        });
      } else {
        ticketHistoryHtml = '<p class="text-xs text-slate-400 italic">Belum pernah tercatat kerusakan pada perangkat ini (Kondisi Prima).</p>';
      }

      let scheduleHtml = '';
      if (asset.schedules && asset.schedules.length > 0) {
        scheduleHtml = asset.schedules.map(s => `
          <div class="p-3 rounded-xl border border-indigo-100 bg-indigo-50/50 flex items-center justify-between text-xs">
            <div>
              <span class="font-bold text-indigo-950">${s.title}</span>
              <p class="text-[11px] text-slate-500 mt-0.5">Siklus: Tiap ${s.frequency_days} Hari ${s.description ? '• ' + s.description : ''}</p>
            </div>
            <span class="font-mono font-bold text-xs bg-white text-indigo-700 px-2.5 py-1 rounded-lg border border-indigo-200 shadow-2xs">
              Jatuh Tempo: ${s.next_due_date || '-'}
            </span>
          </div>
        `).join('');
      } else {
        scheduleHtml = '<p class="text-xs text-slate-400 italic">Belum ada jadwal pemeliharaan rutin terdaftar untuk alat ini.</p>';
      }

      details.innerHTML = `
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <div class="flex items-center gap-2">
              <span class="text-xs font-mono font-bold bg-sky-600 text-white px-2 py-0.5 rounded">${asset.asset_tag}</span>
              <h3 class="text-lg font-bold text-slate-900">${asset.name}</h3>
            </div>
            <p class="text-xs text-slate-500 mt-1">${asset.category} • ${asset.location} (Dept. ${asset.department})</p>
          </div>
          <div class="flex items-center gap-2">
            <button onclick="openPrintStickerModal(${asset.id})" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-lg text-xs flex items-center gap-1.5">
              <i data-lucide="printer" class="w-3.5 h-3.5"></i>
              <span>Cetak Label</span>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-4 rounded-xl border border-slate-200">
          <div><span class="text-slate-400">Status Saat Ini:</span> <strong class="text-slate-800">${asset.status}</strong></div>
          <div><span class="text-slate-400">Tgl Pembelian:</span> <span class="text-slate-800">${asset.purchase_date || '-'}</span></div>
          <div class="col-span-2"><span class="text-slate-400">Spesifikasi:</span> <p class="text-slate-700 font-mono mt-0.5">${asset.specifications || '-'}</p></div>
        </div>

        <div>
          <h4 class="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2 flex items-center gap-1.5">
            <i data-lucide="calendar-clock" class="w-4 h-4 text-indigo-600"></i>
            Jadwal Pemeliharaan Preventif (${asset.schedules ? asset.schedules.length : 0})
          </h4>
          <div class="space-y-2">
            ${scheduleHtml}
          </div>
        </div>

        <div>
          <h4 class="text-xs font-bold text-slate-700 uppercase tracking-wider mb-3 flex items-center gap-1.5">
            <i data-lucide="history" class="w-4 h-4 text-sky-600"></i>
            Riwayat Perbaikan & Kerusakan Alat (${asset.tickets ? asset.tickets.length : 0})
          </h4>
          <div class="space-y-3">
            ${ticketHistoryHtml}
          </div>
        </div>
      `;

      refreshIcons();
    }
  } catch (err) {
    showToast('Gagal memuat detail aset', 'error');
  }
}

// -------------------------------------------------------------
// PREVENTIVE MAINTENANCE
// -------------------------------------------------------------
let maintenanceSchedules = [];

async function loadMaintenanceSchedules() {
  try {
    const res = await fetch('/api/maintenance');
    const json = await res.json();
    if (json.success) {
      maintenanceSchedules = json.data;
      renderMaintenanceTable(maintenanceSchedules);
    }
  } catch (err) {
    console.error('Failed to load maintenance:', err);
  }
}

function renderMaintenanceTable(schedules) {
  const tbody = document.getElementById('maintenanceTableBody');
  if (!tbody) return;
  tbody.innerHTML = '';

  const today = new Date().toISOString().split('T')[0];

  schedules.forEach(m => {
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-50 transition-colors';

    const isDue = m.next_due_date <= today;
    const dueBadge = isDue 
      ? `<span class="px-2 py-0.5 text-xs font-bold rounded-full bg-rose-100 text-rose-800 border border-rose-200">Jatuh Tempo Hari Ini (${m.next_due_date})</span>`
      : `<span class="px-2 py-0.5 text-xs font-medium rounded-full bg-slate-100 text-slate-700">${m.next_due_date}</span>`;

    tr.innerHTML = `
      <td class="py-3 px-4">
        <span class="font-bold text-slate-800">${m.title}</span>
        <span class="block text-[11px] text-slate-400">${m.description || '-'}</span>
      </td>
      <td class="py-3 px-4">
        <span class="font-medium text-slate-800 text-xs">${m.asset_name}</span>
        <span class="block text-[11px] text-slate-400 font-mono">${m.asset_tag} (${m.department})</span>
      </td>
      <td class="py-3 px-4 text-xs text-slate-600">${m.frequency_days} Hari Sekali</td>
      <td class="py-3 px-4 text-xs text-slate-500">${m.last_run_date || 'Belum Pernah'}</td>
      <td class="py-3 px-4">${dueBadge}</td>
      <td class="py-3 px-4 text-right">
        <button onclick="handleDeleteMaintenance(${m.id})" title="Hapus Jadwal" class="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg">
          <i data-lucide="trash-2" class="w-4 h-4"></i>
        </button>
      </td>
    `;
    tbody.appendChild(tr);
  });

  refreshIcons();
}

function populateMaintenanceAssetSelect(assets) {
  const select = document.getElementById('maintAssetSelect');
  if (!select) return;
  select.innerHTML = '';
  assets.forEach(a => {
    const opt = document.createElement('option');
    opt.value = a.id;
    opt.textContent = `[${a.asset_tag}] ${a.name} - ${a.location}`;
    select.appendChild(opt);
  });
}

function openAddMaintenanceModal() {
  document.getElementById('maintenanceForm').reset();
  document.getElementById('maintNextDate').value = new Date().toISOString().split('T')[0];
  document.getElementById('modalMaintenanceForm').classList.remove('hidden');
  refreshIcons();
}

function closeMaintenanceModal() {
  document.getElementById('modalMaintenanceForm').classList.add('hidden');
}

async function handleSaveMaintenance(e) {
  e.preventDefault();
  const payload = {
    title: document.getElementById('maintTitle').value,
    asset_id: document.getElementById('maintAssetSelect').value,
    frequency_days: document.getElementById('maintFrequency').value,
    next_due_date: document.getElementById('maintNextDate').value,
    description: document.getElementById('maintDesc').value
  };

  try {
    const res = await fetch('/api/maintenance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const json = await res.json();
    if (json.success) {
      showToast(json.message, 'success');
      closeMaintenanceModal();
      refreshDashboardData();
    } else {
      showToast(json.message || 'Gagal menyimpan', 'error');
    }
  } catch (err) {
    showToast('Terjadi kesalahan', 'error');
  }
}

async function handleDeleteMaintenance(id) {
  if (!confirm('Apakah Anda yakin ingin menghapus jadwal preventive maintenance ini?')) return;
  try {
    const res = await fetch(`/api/maintenance/${id}`, { method: 'DELETE' });
    const json = await res.json();
    if (json.success) {
      showToast(json.message, 'success');
      refreshDashboardData();
    }
  } catch (err) {
    showToast('Gagal menghapus jadwal', 'error');
  }
}

// F3.2: Trigger Auto-Ticket Generation manually on demand
async function triggerMaintenanceAutoCheck() {
  try {
    const res = await fetch('/api/maintenance/run-check', { method: 'POST' });
    const json = await res.json();
    if (json.success) {
      showToast(json.message, 'success');
      refreshDashboardData();
    }
  } catch (err) {
    showToast('Gagal menjalankan auto-check', 'error');
  }
}

// -------------------------------------------------------------
// NOTIFICATIONS SYSTEM (Real-time bell & alerts)
// -------------------------------------------------------------
let cachedNotifications = [];

async function loadNotifications() {
  try {
    const res = await fetch('/api/notifications');
    const json = await res.json();
    if (json.success) {
      cachedNotifications = json.data || [];
      const unreadCount = json.unread_count || 0;

      const badge = document.getElementById('notifBadge');
      const dropdownBadge = document.getElementById('notifDropdownBadge');

      if (badge) {
        if (unreadCount > 0) {
          badge.textContent = unreadCount > 99 ? '99+' : unreadCount;
          badge.classList.remove('hidden');
        } else {
          badge.classList.add('hidden');
        }
      }

      if (dropdownBadge) {
        dropdownBadge.textContent = `${unreadCount} Baru`;
      }
      const mobileBadge = document.getElementById('mobileNotifBadge');
      if (mobileBadge) {
        mobileBadge.textContent = unreadCount > 99 ? '99+' : unreadCount;
        if (unreadCount > 0) mobileBadge.classList.remove('hidden');
        else mobileBadge.classList.add('hidden');
      }
      const mobilePreview = document.getElementById('mobileNotifPreview');
      if (mobilePreview) {
        const latest = cachedNotifications.slice(0, 3);
        mobilePreview.innerHTML = latest.length === 0
          ? '<p class="text-slate-400">Belum ada pemberitahuan.</p>'
          : latest.map(n => `
              <div class="bg-slate-50 rounded-lg px-2.5 py-2 border border-slate-100">
                <div class="font-semibold text-slate-800 leading-tight">${escapeHtml(n.title)}</div>
                <div class="text-[10px] text-slate-400 mt-0.5">${formatWib(n.created_at)}</div>
              </div>
            `).join('');
      }

      renderNotificationList(cachedNotifications);
    }
  } catch (err) {
    console.error('Error loading notifications:', err);
  }
}

function renderNotificationList(items) {
  const container = document.getElementById('notifListContainer');
  if (!container) return;

  if (items.length === 0) {
    container.innerHTML = `
      <div class="p-6 text-center text-slate-400">
        <i data-lucide="bell-off" class="w-6 h-6 mx-auto mb-2 text-slate-300"></i>
        <p>Tidak ada pemberitahuan sistem</p>
      </div>
    `;
    refreshIcons();
    return;
  }

  container.innerHTML = items.map(n => {
    let iconClass = 'w-4 h-4 text-sky-500';
    let iconName = 'bell';
    let bgIcon = 'bg-sky-50';

    if (n.type === 'ticket_new') {
      iconName = 'alert-circle';
      iconClass = 'w-4 h-4 text-rose-500';
      bgIcon = 'bg-rose-50';
    } else if (n.type === 'ticket_arrived') {
      iconName = 'scan';
      iconClass = 'w-4 h-4 text-amber-500';
      bgIcon = 'bg-amber-50';
    } else if (n.type === 'ticket_resolved') {
      iconName = 'check-circle';
      iconClass = 'w-4 h-4 text-emerald-500';
      bgIcon = 'bg-emerald-50';
    } else if (n.type && n.type.startsWith('disposal')) {
      iconName = 'trash-2';
      iconClass = 'w-4 h-4 text-purple-600';
      bgIcon = 'bg-purple-50';
    }

    const unreadBg = !n.is_read ? 'bg-sky-50/70 font-medium' : 'bg-white hover:bg-slate-50';
    const timeFormatted = formatTimeAgo(n.created_at);

    return `
      <div onclick="openNotificationDetailModal(${n.id})" class="p-3.5 flex items-start gap-3 cursor-pointer transition-colors border-b border-slate-100 ${unreadBg}">
        <div class="w-8 h-8 rounded-lg ${bgIcon} flex items-center justify-center shrink-0 mt-0.5">
          <i data-lucide="${iconName}" class="${iconClass}"></i>
        </div>
        <div class="flex-1 min-w-0">
          <div class="flex items-center justify-between gap-1">
            <span class="font-bold text-slate-900 truncate text-xs">${escapeHtml(n.title)}</span>
            <span class="text-[10px] text-slate-400 shrink-0">${timeFormatted}</span>
          </div>
          <p class="text-slate-600 text-[11px] leading-relaxed mt-0.5 line-clamp-2">${escapeHtml(n.message)}</p>
          <div class="mt-1 flex items-center gap-1 text-[10px] text-sky-600 font-semibold">
            <span>Lihat rincian</span>
            <i data-lucide="chevron-right" class="w-3 h-3"></i>
          </div>
        </div>
        ${!n.is_read ? '<span class="w-2 h-2 rounded-full bg-sky-500 shrink-0 mt-2"></span>' : ''}
      </div>
    `;
  }).join('');

  refreshIcons();
}

let currentSelectedNotification = null;

function openNotificationDetailModal(notifId) {
  const notif = cachedNotifications.find(n => n.id === notifId);
  if (!notif) return;
  currentSelectedNotification = notif;

  // Mark as read in database
  if (!notif.is_read) {
    fetch(`/api/notifications/${notifId}/read`, { method: 'PUT' }).then(() => {
      notif.is_read = true;
      loadNotifications();
    });
  }

  // Populate modal
  document.getElementById('notifDetailTitle').textContent = notif.title;
  document.getElementById('notifDetailMessage').textContent = notif.message;
  document.getElementById('notifDetailTime').textContent = formatWib(notif.created_at) + ` (${formatTimeAgo(notif.created_at)})`;

  const badge = document.getElementById('notifDetailTypeBadge');
  const icon = document.getElementById('notifDetailIcon');
  const iconBox = document.getElementById('notifDetailIconBox');

  let typeName = 'Pemberitahuan Sistem';
  let iconName = 'bell';
  let boxClass = 'w-9 h-9 rounded-xl bg-sky-100 text-sky-600 flex items-center justify-center';

  if (notif.type === 'ticket_new') {
    typeName = 'Tiket Baru Masuk';
    iconName = 'alert-circle';
    boxClass = 'w-9 h-9 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center';
  } else if (notif.type === 'ticket_arrived') {
    typeName = 'Kedatangan Teknisi';
    iconName = 'scan';
    boxClass = 'w-9 h-9 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center';
  } else if (notif.type === 'ticket_resolved') {
    typeName = 'Tiket Selesai';
    iconName = 'check-circle';
    boxClass = 'w-9 h-9 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center';
  } else if (notif.type && notif.type.startsWith('disposal')) {
    typeName = 'Berita Acara Pemusnahan Aset';
    iconName = 'trash-2';
    boxClass = 'w-9 h-9 rounded-xl bg-purple-100 text-purple-600 flex items-center justify-center';
  }

  if (badge) badge.textContent = typeName;
  if (iconBox) iconBox.className = boxClass;
  if (icon) icon.setAttribute('data-lucide', iconName);

  const actionBtn = document.getElementById('notifDetailActionBtn');
  const actionText = document.getElementById('notifDetailActionText');
  if (actionBtn && actionText) {
    if (notif.link_url) {
      actionBtn.classList.remove('hidden');
      if (notif.link_url.includes('tab=disposal') || notif.link_url.includes('bap=')) {
        actionText.textContent = 'Buka Dokumen BAP Pemusnahan';
      } else if (notif.link_url.includes('ticket=')) {
        actionText.textContent = 'Buka & Tangani Tiket';
      } else {
        actionText.textContent = 'Buka Halaman Terkait';
      }
    } else {
      actionBtn.classList.add('hidden');
    }
  }

  const dropdown = document.getElementById('notifDropdown');
  if (dropdown) dropdown.classList.add('hidden');

  const modal = document.getElementById('modalNotificationDetail');
  if (modal) modal.classList.remove('hidden');
  refreshIcons();
}

function closeNotificationDetailModal() {
  const modal = document.getElementById('modalNotificationDetail');
  if (modal) modal.classList.add('hidden');
}

function handleNotificationDetailAction() {
  if (!currentSelectedNotification || !currentSelectedNotification.link_url) {
    closeNotificationDetailModal();
    return;
  }
  const linkUrl = currentSelectedNotification.link_url;
  closeNotificationDetailModal();

  if (linkUrl.includes('tab=disposal') || linkUrl.includes('bap=')) {
    navigate('dashboard');
    switchTab('disposal');
    const match = linkUrl.match(/bap=([^&]+)/);
    if (match && match[1]) {
      const bap = match[1];
      setTimeout(() => {
        const found = cachedDisposals.find(d => d.bap_number === bap);
        if (found) openDisposalDetailModal(found.id);
      }, 400);
    }
  } else if (linkUrl.includes('ticket=')) {
    const match = linkUrl.match(/ticket=([^&]+)/);
    if (match && match[1]) {
      navigate('dashboard');
      switchTab('tickets');
      const searchInput = document.getElementById('ticketSearch');
      if (searchInput) {
        searchInput.value = match[1];
        renderTicketsQueue();
      }
    }
  }
}

function formatTimeAgo(dateString) {
  if (!dateString) return '';
  const now = new Date();
  const date = new Date(dateString);
  const diffSec = Math.floor((now - date) / 1000);
  if (diffSec < 60) return 'Baru saja';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m lalu`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}j lalu`;
  return date.toLocaleDateString('id-ID', { timeZone: APP_TIME_ZONE, day: 'numeric', month: 'short' });
}

function toggleNotificationDropdown() {
  const dropdown = document.getElementById('notifDropdown');
  if (!dropdown) return;
  dropdown.classList.toggle('hidden');
  if (!dropdown.classList.contains('hidden')) {
    loadNotifications();
  }
}

async function markAllNotificationsRead() {
  try {
    const res = await fetch('/api/notifications/read-all', { method: 'PUT' });
    const json = await res.json();
    if (json.success) {
      loadNotifications();
      showToast('Semua notifikasi ditandai dibaca', 'info');
    }
  } catch (e) {
    console.error(e);
  }
}

async function handleNotificationClick(notifId, linkUrl) {
  openNotificationDetailModal(notifId);
}

// -------------------------------------------------------------
// ASSET DISPOSAL / AFKIR & PEMUSNAHAN BARANG RUSAK
// -------------------------------------------------------------
let cachedDisposals = [];
let currentDisposalDetail = null;

async function loadDisposals() {
  try {
    const res = await fetch('/api/disposals');
    const json = await res.json();
    if (json.success) {
      cachedDisposals = json.data || [];

      // Update metrics
      let proposedCount = 0;
      let approvedCount = 0;
      let executedCount = 0;

      cachedDisposals.forEach(d => {
        if (d.status === 'Diajukan') proposedCount++;
        else if (d.status === 'Disetujui') approvedCount++;
        else if (d.status === 'Dimusnahkan') executedCount++;
      });

      const elProp = document.getElementById('statDisposalProposed');
      const elAppr = document.getElementById('statDisposalApproved');
      const elExec = document.getElementById('statDisposalExecuted');
      const elTot = document.getElementById('statDisposalTotal');
      const elBadge = document.getElementById('badgeDisposalCount');

      if (elProp) elProp.textContent = proposedCount;
      if (elAppr) elAppr.textContent = approvedCount;
      if (elExec) elExec.textContent = executedCount;
      if (elTot) elTot.textContent = cachedDisposals.length;
      if (elBadge) elBadge.textContent = proposedCount + approvedCount;

      renderDisposalTable();
    }
  } catch (err) {
    console.error('Error loading disposals:', err);
  }
}

function renderDisposalTable() {
  const tbody = document.getElementById('disposalTableBody');
  if (!tbody) return;

  const searchQuery = (document.getElementById('filterDisposalSearch')?.value || '').toLowerCase().trim();
  const statusFilter = document.getElementById('filterDisposalStatus')?.value || 'all';

  const filtered = cachedDisposals.filter(d => {
    const matchStatus = (statusFilter === 'all' || d.status === statusFilter);
    const matchSearch = !searchQuery || 
      (d.bap_number && d.bap_number.toLowerCase().includes(searchQuery)) ||
      (d.asset_tag && d.asset_tag.toLowerCase().includes(searchQuery)) ||
      (d.asset_name && d.asset_name.toLowerCase().includes(searchQuery)) ||
      (d.department && d.department.toLowerCase().includes(searchQuery)) ||
      (d.proposed_by && d.proposed_by.toLowerCase().includes(searchQuery));
    return matchStatus && matchSearch;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" class="py-12 text-center text-slate-400">
          <i data-lucide="trash-2" class="w-8 h-8 mx-auto mb-2 text-slate-300"></i>
          <p class="font-medium text-slate-600">Tidak ada data Berita Acara Pemusnahan ditemukan</p>
          <p class="text-xs text-slate-400 mt-1">Gunakan tombol "Ajukan Pemusnahan Barang" untuk mencatat aset rusak yang akan dimusnahkan.</p>
        </td>
      </tr>
    `;
    refreshIcons();
    return;
  }

  tbody.innerHTML = filtered.map(item => {
    let statusBadge = '<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">Diajukan</span>';
    if (item.status === 'Disetujui') {
      statusBadge = '<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-sky-100 text-sky-800 border border-sky-300">Disetujui</span>';
    } else if (item.status === 'Dimusnahkan') {
      statusBadge = '<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800 border border-rose-300">Dimusnahkan (Scrap)</span>';
    } else if (item.status === 'Ditolak') {
      statusBadge = '<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-600 border border-slate-300">Ditolak</span>';
    }

    const dateFormatted = item.disposal_date 
      ? formatWib(item.disposal_date, false)
      : formatWib(item.created_at, false);

    return `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="py-3 px-4 font-mono font-bold text-sky-700 text-xs">
          ${escapeHtml(item.bap_number)}
        </td>
        <td class="py-3 px-4">
          <div class="font-bold text-slate-900 leading-tight">${escapeHtml(item.asset_name)}</div>
          <span class="font-mono text-[11px] text-slate-500">${escapeHtml(item.asset_tag)}</span>
        </td>
        <td class="py-3 px-4 text-xs text-slate-600 font-medium">
          ${escapeHtml(item.department || '-')}
        </td>
        <td class="py-3 px-4">
          <span class="inline-block px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">${escapeHtml(item.damage_level || 'Total Loss')}</span>
          <div class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(item.disposal_method || 'Pemusnahan Fisik')}</div>
        </td>
        <td class="py-3 px-4">
          ${statusBadge}
          <div class="text-[10px] text-slate-400 mt-1">${dateFormatted}</div>
        </td>
        <td class="py-3 px-4 text-xs font-medium text-slate-700">
          ${escapeHtml(item.proposed_by)}
        </td>
        <td class="py-3 px-4 text-right space-x-1 whitespace-nowrap">
          <button onclick="openDisposalDetailModal(${item.id})" class="px-2.5 py-1.5 bg-slate-100 hover:bg-sky-600 hover:text-white text-slate-700 text-xs font-semibold rounded-lg transition-all inline-flex items-center gap-1" title="Lihat Dokumen BAP & Log Audit">
            <i data-lucide="eye" class="w-3.5 h-3.5"></i>
            <span>BAP & Log</span>
          </button>
          ${item.status === 'Diajukan' ? `
            <button onclick="quickApproveDisposal(${item.id})" class="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-600 hover:text-white text-emerald-700 border border-emerald-200 text-xs font-semibold rounded-lg transition-all inline-flex items-center gap-1" title="Setujui Pemusnahan">
              <i data-lucide="check" class="w-3.5 h-3.5"></i>
              <span>Setujui</span>
            </button>
          ` : ''}
          ${item.status === 'Disetujui' ? `
            <button onclick="openDisposalDetailModal(${item.id})" class="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 border border-rose-200 text-xs font-semibold rounded-lg transition-all inline-flex items-center gap-1" title="Catat Pemusnahan Fisik">
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
              <span>Eksekusi Fisik</span>
            </button>
          ` : ''}
        </td>
      </tr>
    `;
  }).join('');

  refreshIcons();
}

async function quickApproveDisposal(id) {
  const item = cachedDisposals.find(d => d.id === id);
  if (!item) return;
  if (!confirm(`Setujui pengajuan pemusnahan untuk aset "${item.asset_name}" (${item.bap_number})?`)) return;

  try {
    const actorName = currentUser ? currentUser.name : 'Admin IT';
    const res = await fetch(`/api/disposals/${id}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Disetujui', actor_name: actorName })
    });
    const json = await res.json();
    if (json.success) {
      showToast(json.message, 'success');
      refreshDashboardData();
    } else {
      showToast(json.message || 'Gagal menyetujui', 'error');
    }
  } catch (e) {
    showToast('Terjadi kesalahan', 'error');
  }
}

// -------------------------------------------------------------
// BUNDLE & SCAN DISPOSAL MANAGEMENT
// -------------------------------------------------------------
let disposalBundleItems = [];

function renderDisposalBundleItems() {
  const container = document.getElementById('disposalBundleItemsList');
  const countBadge = document.getElementById('disposalBundleCountBadge');
  if (!container) return;

  if (countBadge) {
    countBadge.textContent = `${disposalBundleItems.length} Barang Terpilih`;
  }

  if (disposalBundleItems.length === 0) {
    container.innerHTML = `
      <div id="disposalBundleEmptyAlert" class="p-4 text-center text-xs text-slate-400 bg-white rounded-xl border border-dashed border-slate-300">
        <i data-lucide="inbox" class="w-6 h-6 mx-auto mb-1 text-slate-300"></i>
        <span>Belum ada barang di dalam bundel. Silakan scan barcode atau pilih aset dari menu di atas.</span>
      </div>
    `;
    refreshIcons();
    return;
  }

  container.innerHTML = disposalBundleItems.map((item, index) => {
    return `
      <div class="p-2.5 bg-white rounded-xl border border-slate-200 flex items-center justify-between gap-2 text-xs shadow-xs">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 font-bold flex items-center justify-center text-[10px] shrink-0">
            ${index + 1}
          </div>
          <div class="min-w-0">
            <div class="font-bold text-slate-900 truncate">${escapeHtml(item.name)}</div>
            <div class="text-[10px] text-slate-500 font-mono flex items-center gap-2">
              <span class="font-bold text-sky-700">${escapeHtml(item.asset_tag)}</span>
              <span>•</span>
              <span>${escapeHtml(item.department || '-')}</span>
            </div>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <select onchange="updateBundleItemDamage(${index}, this.value)" class="text-[10px] border border-slate-200 rounded-lg p-1 bg-slate-50 text-slate-700">
            <option value="Total Loss (Mati Total)" ${item.damage_level === 'Total Loss (Mati Total)' ? 'selected' : ''}>Total Loss</option>
            <option value="Rusak Berat (Tidak Ekonomis Diperbaiki)" ${item.damage_level === 'Rusak Berat (Tidak Ekonomis Diperbaiki)' ? 'selected' : ''}>Rusak Berat</option>
            <option value="Melewati Batas Usia Pakai (EOL/Usang)" ${item.damage_level === 'Melewati Batas Usia Pakai (EOL/Usang)' ? 'selected' : ''}>Usang / EOL</option>
            <option value="Komponen/Sparepart Tidak Tersedia" ${item.damage_level === 'Komponen/Sparepart Tidak Tersedia' ? 'selected' : ''}>Part Kosong</option>
          </select>
          <button type="button" onclick="removeDisposalBundleItem(${index})" class="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors" title="Hapus dari bundel">
            <i data-lucide="trash" class="w-3.5 h-3.5"></i>
          </button>
        </div>
      </div>
    `;
  }).join('');

  refreshIcons();
}

function updateBundleItemDamage(index, value) {
  if (disposalBundleItems[index]) {
    disposalBundleItems[index].damage_level = value;
  }
}

function removeDisposalBundleItem(index) {
  disposalBundleItems.splice(index, 1);
  renderDisposalBundleItems();
}

function startDisposalScanAdd() {
  openCameraScanner('disposal_add');
}

function handleScanAddDisposalItem(tag) {
  const cleanTag = tag.trim().toUpperCase();
  const asset = cachedAssets.find(a => a.asset_tag && a.asset_tag.trim().toUpperCase() === cleanTag);

  if (!asset) {
    showToast(`Perangkat dengan tag barcode [${cleanTag}] tidak ditemukan di Master Aset!`, 'error');
    return;
  }

  // Check duplicate in bundle
  const alreadyIn = disposalBundleItems.find(i => i.asset_id === asset.id);
  if (alreadyIn) {
    showToast(`Barang [${asset.asset_tag}] ${asset.name} sudah ada di dalam bundel ini.`, 'info');
    return;
  }

  const defaultDmg = document.getElementById('disposalDamageLevel')?.value || 'Total Loss (Mati Total)';
  disposalBundleItems.push({
    asset_id: asset.id,
    asset_tag: asset.asset_tag,
    name: asset.name,
    department: asset.department,
    damage_level: defaultDmg,
    notes: ''
  });

  renderDisposalBundleItems();
  showToast(`[${asset.asset_tag}] ${asset.name} berhasil ditambahkan ke bundel!`, 'success');
}

function handleAddSelectedAssetToBundle() {
  const select = document.getElementById('disposalAssetSelect');
  if (!select || !select.value) {
    showToast('Pilih aset terlebih dahulu', 'error');
    return;
  }

  const assetId = parseInt(select.value, 10);
  const asset = cachedAssets.find(a => a.id === assetId);
  if (!asset) return;

  const alreadyIn = disposalBundleItems.find(i => i.asset_id === asset.id);
  if (alreadyIn) {
    showToast(`Barang [${asset.asset_tag}] sudah ada di dalam bundel.`, 'info');
    return;
  }

  const defaultDmg = document.getElementById('disposalDamageLevel')?.value || 'Total Loss (Mati Total)';
  disposalBundleItems.push({
    asset_id: asset.id,
    asset_tag: asset.asset_tag,
    name: asset.name,
    department: asset.department,
    damage_level: defaultDmg,
    notes: ''
  });

  renderDisposalBundleItems();
  showToast(`[${asset.asset_tag}] ${asset.name} ditambahkan ke bundel`, 'success');
}

async function openProposeDisposalModal() {
  if (cachedAssets.length === 0) {
    await loadAssets();
  }
  const select = document.getElementById('disposalAssetSelect');
  if (select) {
    select.innerHTML = '<option value="">-- Pilih Perangkat untuk Tambah ke Bundel --</option>' +
      cachedAssets.map(a => `
        <option value="${a.id}">[${a.asset_tag}] ${a.name} (${a.department || '-'}) - Status: ${a.status}</option>
      `).join('');
  }

  const propByInput = document.getElementById('disposalProposedBy');
  if (propByInput && currentUser) {
    propByInput.value = currentUser.name || 'Teknisi IT';
  }

  // Reset bundle
  disposalBundleItems = [];
  renderDisposalBundleItems();

  const titleInput = document.getElementById('disposalBundleTitle');
  if (titleInput) titleInput.value = '';

  const reasonInput = document.getElementById('disposalReason');
  if (reasonInput) reasonInput.value = '';

  const notesInput = document.getElementById('disposalNotes');
  if (notesInput) notesInput.value = '';

  const modal = document.getElementById('modalProposeDisposal');
  if (modal) modal.classList.remove('hidden');
  refreshIcons();
}

function closeProposeDisposalModal() {
  const modal = document.getElementById('modalProposeDisposal');
  if (modal) modal.classList.add('hidden');
}

function handleDisposalAssetSelected(assetId) {
  // Option selected in dropdown
}

async function handleProposeDisposalSubmit(event) {
  event.preventDefault();

  if (disposalBundleItems.length === 0) {
    showToast('Tambahkan minimal 1 barang ke dalam bundel (bisa via Scan Barcode atau pilih dari menu)', 'error');
    return;
  }

  const bundleTitle = document.getElementById('disposalBundleTitle')?.value.trim() || '';
  const damageLevel = document.getElementById('disposalDamageLevel').value;
  const disposalMethod = document.getElementById('disposalMethod').value;
  const reason = document.getElementById('disposalReason').value.trim();
  const proposedBy = document.getElementById('disposalProposedBy').value.trim();
  const notes = document.getElementById('disposalNotes').value.trim();
  const photoInput = document.getElementById('disposalPhoto');

  if (!reason) {
    showToast('Jelaskan alasan pemusnahan', 'error');
    return;
  }

  try {
    const formData = new FormData();
    formData.append('bundle_title', bundleTitle || `Bundle Pemusnahan (${disposalBundleItems.length} Aset IT)`);
    formData.append('items', JSON.stringify(disposalBundleItems));
    formData.append('damage_level', damageLevel);
    formData.append('disposal_method', disposalMethod);
    formData.append('reason', reason);
    formData.append('proposed_by', proposedBy || 'Teknisi IT');
    formData.append('notes', notes);

    if (photoInput && photoInput.files && photoInput.files[0]) {
      formData.append('photo', photoInput.files[0]);
    }

    const res = await fetch('/api/disposals', {
      method: 'POST',
      body: formData
    });
    const json = await res.json();

    if (json.success) {
      showToast(json.message, 'success');
      closeProposeDisposalModal();
      refreshDashboardData();
    } else {
      showToast(json.message || 'Gagal mengajukan pemusnahan', 'error');
    }
  } catch (err) {
    console.error(err);
    showToast('Terjadi kesalahan saat mengajukan pemusnahan', 'error');
  }
}

async function openDisposalDetailModal(id) {
  try {
    const res = await fetch(`/api/disposals/${id}`);
    const json = await res.json();
    if (!json.success || !json.data) {
      showToast('Data BAP tidak ditemukan', 'error');
      return;
    }

    const d = json.data;
    currentDisposalDetail = d;

    // Header info
    document.getElementById('detailDisposalBapNumber').textContent = d.bap_number;
    document.getElementById('bapPrintNo').textContent = d.bap_number;

    const badge = document.getElementById('detailDisposalStatusBadge');
    if (badge) {
      badge.textContent = d.status;
      if (d.status === 'Diajukan') {
        badge.className = 'ml-2 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300';
      } else if (d.status === 'Disetujui') {
        badge.className = 'ml-2 text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-300';
      } else if (d.status === 'Dimusnahkan') {
        badge.className = 'ml-2 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300';
      } else {
        badge.className = 'ml-2 text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700';
      }
    }

    // Certificate details
    document.getElementById('bapAssetName').textContent = d.bundle_title || d.asset_name;
    document.getElementById('bapAssetTag').textContent = `${d.total_items || (d.items ? d.items.length : 1)} Barang Fisik`;
    document.getElementById('bapDept').textContent = d.department || '-';
    document.getElementById('bapDamageLevel').textContent = d.damage_level || '-';
    document.getElementById('bapMethod').textContent = d.disposal_method || '-';
    document.getElementById('bapStatusText').textContent = d.status;
    document.getElementById('bapReason').textContent = d.reason || '-';

    // Render items in bundle table
    const itemsTbody = document.getElementById('bapDetailItemsTableBody');
    const itemsCountBadge = document.getElementById('bapDetailItemsCountBadge');
    const items = d.items || [];

    if (itemsCountBadge) {
      itemsCountBadge.textContent = `${items.length} Barang`;
    }

    let verifiedCount = 0;
    items.forEach(itm => {
      if (itm.is_verified_destroyed) verifiedCount++;
    });

    if (itemsTbody) {
      if (items.length === 0) {
        itemsTbody.innerHTML = `<tr><td colspan="6" class="p-3 text-center text-slate-400">Tidak ada rincian item.</td></tr>`;
      } else {
        itemsTbody.innerHTML = items.map((itm, idx) => {
          const isVer = itm.is_verified_destroyed;
          const statusBadge = isVer
            ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300"><i data-lucide="check-circle" class="w-3 h-3 text-emerald-600"></i> Terverifikasi Fisik</span>`
            : `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300"><i data-lucide="scan" class="w-3 h-3 text-amber-600"></i> Belum Dipindai</span>`;

          return `
            <tr class="hover:bg-slate-50 transition-colors">
              <td class="py-2 px-2.5 font-bold text-slate-400 text-[10px]">${idx + 1}</td>
              <td class="py-2 px-2.5 font-mono font-bold text-sky-700">${escapeHtml(itm.asset_tag)}</td>
              <td class="py-2 px-2.5 font-bold text-slate-800">${escapeHtml(itm.asset_name)}</td>
              <td class="py-2 px-2.5 text-slate-600">${escapeHtml(itm.department || '-')}</td>
              <td class="py-2 px-2.5 text-slate-700 text-[11px]">${escapeHtml(itm.damage_level || 'Total Loss')}</td>
              <td class="py-2 px-2.5 text-right">${statusBadge}</td>
            </tr>
          `;
        }).join('');
      }
    }

    // Photo
    const photoContainer = document.getElementById('bapPhotoContainer');
    const photoImg = document.getElementById('bapPhotoImg');
    if (d.photo_url) {
      photoImg.src = d.photo_url;
      photoContainer.classList.remove('hidden');
    } else {
      photoContainer.classList.add('hidden');
    }

    // Signatures
    document.getElementById('bapSignProposed').textContent = d.proposed_by || '-';
    document.getElementById('bapSignApproved').textContent = d.approved_by || 'Belum Disetujui';
    document.getElementById('bapSignExecuted').textContent = d.executed_by ? `Eksekutor: ${d.executed_by}` : 'Belum Dimusnahkan';
    document.getElementById('bapSignWitness').textContent = `Saksi: ${d.witness_name || '-'}`;
    document.getElementById('bapDateText').textContent = d.disposal_date 
      ? `Tgl: ${formatWib(d.disposal_date, false)}`
      : 'Tgl: -';

    // Action Workflow Panel
    const stepApproval = document.getElementById('stepApprovalContainer');
    const stepExecution = document.getElementById('stepExecutionContainer');
    const stepCompleted = document.getElementById('stepCompletedContainer');

    stepApproval.classList.add('hidden');
    stepExecution.classList.add('hidden');
    stepCompleted.classList.add('hidden');

    if (d.status === 'Diajukan') {
      stepApproval.classList.remove('hidden');
    } else if (d.status === 'Disetujui') {
      stepExecution.classList.remove('hidden');
      const dateInput = document.getElementById('execDisposalDate');
      if (dateInput) dateInput.value = new Date().toISOString().split('T')[0];

      // Update progress badge
      const verifyBadge = document.getElementById('bapVerifyProgressBadge');
      if (verifyBadge) {
        if (verifiedCount >= items.length && items.length > 0) {
          verifyBadge.className = 'text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
          verifyBadge.textContent = `Semua Terverifikasi Fisik (${verifiedCount}/${items.length})`;
        } else {
          verifyBadge.className = 'text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40';
          verifyBadge.textContent = `${verifiedCount} / ${items.length} Terverifikasi Fisik`;
        }
      }
    } else if (d.status === 'Dimusnahkan') {
      stepCompleted.classList.remove('hidden');
    }

    // Audit logs timeline
    const logsContainer = document.getElementById('disposalAuditLogsList');
    if (logsContainer) {
      const logs = d.logs || [];
      if (logs.length === 0) {
        logsContainer.innerHTML = '<p class="text-slate-400 italic">Belum ada riwayat tercatat.</p>';
      } else {
        logsContainer.innerHTML = logs.map(l => {
          const t = formatWib(l.created_at);
          return `
            <div class="py-2">
              <div class="flex items-center justify-between text-[11px]">
                <span class="font-bold text-slate-800">${escapeHtml(l.action)}</span>
                <span class="text-slate-400 text-[10px]">${t}</span>
              </div>
              <div class="text-[11px] text-slate-500 mt-0.5">
                <span class="font-medium text-slate-700">${escapeHtml(l.actor_name)}:</span> ${escapeHtml(l.notes || '-')}
              </div>
            </div>
          `;
        }).join('');
      }
    }

    const modal = document.getElementById('modalDisposalDetail');
    if (modal) modal.classList.remove('hidden');
    refreshIcons();
  } catch (err) {
    console.error(err);
    showToast('Gagal memuat detail Berita Acara', 'error');
  }
}

function closeDisposalDetailModal() {
  const modal = document.getElementById('modalDisposalDetail');
  if (modal) modal.classList.add('hidden');
}

function startDisposalScanVerify() {
  if (!currentDisposalDetail) return;
  openCameraScanner('disposal_verify');
}

async function handleScanVerifyDisposalItem(tag) {
  if (!currentDisposalDetail) return;
  try {
    const actor = currentUser ? currentUser.name : 'Teknisi IT';
    const res = await fetch(`/api/disposals/${currentDisposalDetail.id}/scan-verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scanned_tag: tag, actor_name: actor })
    });
    const json = await res.json();
    if (json.success) {
      showToast(json.message, 'success');
      await openDisposalDetailModal(currentDisposalDetail.id);
      refreshDashboardData();
    } else {
      showToast(json.message || 'Verifikasi gagal', 'error');
    }
  } catch (err) {
    showToast('Terjadi kesalahan saat verifikasi barcode', 'error');
  }
}

function handleManualScanVerifySubmit() {
  const input = document.getElementById('manualScanVerifyInput');
  if (!input || !input.value.trim()) {
    showToast('Ketik tag barcode terlebih dahulu', 'error');
    return;
  }
  const tag = input.value.trim();
  input.value = '';
  handleScanVerifyDisposalItem(tag);
}

async function approveDisposal() {
  if (!currentDisposalDetail) return;
  if (!confirm(`Setujui pengajuan pemusnahan untuk "${currentDisposalDetail.bundle_title || currentDisposalDetail.asset_name}" (${currentDisposalDetail.bap_number})?`)) return;

  try {
    const actorName = currentUser ? currentUser.name : 'Admin IT';
    const res = await fetch(`/api/disposals/${currentDisposalDetail.id}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Disetujui', actor_name: actorName })
    });
    const json = await res.json();
    if (json.success) {
      showToast(json.message, 'success');
      await openDisposalDetailModal(currentDisposalDetail.id);
      refreshDashboardData();
    } else {
      showToast(json.message || 'Gagal menyetujui', 'error');
    }
  } catch (e) {
    showToast('Terjadi kesalahan', 'error');
  }
}

async function rejectDisposal() {
  if (!currentDisposalDetail) return;
  const reason = prompt('Masukkan alasan penolakan usulan pemusnahan:');
  if (reason === null) return;

  try {
    const actorName = currentUser ? currentUser.name : 'Admin IT';
    const res = await fetch(`/api/disposals/${currentDisposalDetail.id}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Ditolak', actor_name: actorName, notes: reason })
    });
    const json = await res.json();
    if (json.success) {
      showToast(json.message, 'info');
      await openDisposalDetailModal(currentDisposalDetail.id);
      refreshDashboardData();
    } else {
      showToast(json.message || 'Gagal menolak', 'error');
    }
  } catch (e) {
    showToast('Terjadi kesalahan', 'error');
  }
}

async function executeDisposalPhysical() {
  if (!currentDisposalDetail) return;
  const witness = document.getElementById('execWitnessName').value.trim();
  const disposalDate = document.getElementById('execDisposalDate').value;

  if (!witness) {
    alert('Nama saksi pemusnahan wajib diisi untuk legalitas Berita Acara!');
    return;
  }

  const items = currentDisposalDetail.items || [];
  const unverified = items.filter(i => !i.is_verified_destroyed);
  if (unverified.length > 0) {
    const ok = confirm(`Perhatian: Masih ada ${unverified.length} dari ${items.length} barang yang belum dipindai verifikasi fisiknya.\n\nApakah Anda yakin ingin tetap melanjutkan pemusnahan resmi untuk seluruh barang dalam bundel ini?`);
    if (!ok) return;
  } else {
    if (!confirm(`Konfirmasi eksekusi fisik pemusnahan barang [${currentDisposalDetail.bap_number}]? Status seluruh aset dalam bundel akan diubah permanen menjadi 'Scrap'.`)) {
      return;
    }
  }

  try {
    const actorName = currentUser ? currentUser.name : 'Teknisi IT';
    const res = await fetch(`/api/disposals/${currentDisposalDetail.id}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'Dimusnahkan',
        actor_name: actorName,
        witness_name: witness,
        disposal_date: disposalDate
      })
    });
    const json = await res.json();
    if (json.success) {
      showToast(json.message, 'success');
      await openDisposalDetailModal(currentDisposalDetail.id);
      refreshDashboardData();
    } else {
      showToast(json.message || 'Gagal mencatat pemusnahan', 'error');
    }
  } catch (e) {
    showToast('Terjadi kesalahan', 'error');
  }
}

function printDisposalBAP() {
  window.print();
}

function exportDisposalCsv() {
  window.open('/api/reports/disposals/export-csv', '_blank');
}

// =======================================================================
// EXECUTIVE ANALYTICS & KPI DASHBOARD
// =======================================================================
let chartDailyTrendInstance = null;
let chartCategoryDoughnutInstance = null;
let chartDeptBarInstance = null;
let chartPriorityPieInstance = null;
let cachedAnalyticsData = null;

async function loadAnalyticsData() {
  const tf = document.getElementById('analyticsTimeframeSelect')?.value || '30days';
  const dept = document.getElementById('analyticsDeptSelect')?.value || 'all';

  try {
    const res = await fetch(`/api/analytics/executive?timeframe=${encodeURIComponent(tf)}&department=${encodeURIComponent(dept)}`);
    const json = await res.json();
    if (!json.success || !json.data) {
      showToast(json.message || 'Gagal memuat analitik', 'error');
      return;
    }

    cachedAnalyticsData = json.data;
    const summary = json.data.summary || {};
    const departments = json.data.department_stats || json.data.departments || [];
    const categories = json.data.category_stats || json.data.categories || [];
    const priorities = json.data.priority_stats || json.data.priorities || [];
    const problematic_assets = json.data.problematic_assets || [];
    const technicians = json.data.technician_performance || json.data.technicians || [];
    const trend = json.data.daily_trend || json.data.trend || [];

    // 1. Update KPI Summary Cards
    // SLA Compliance
    const slaRate = Math.round(Number(summary.sla_compliance_rate || 0));
    const kpiSlaRate = document.getElementById('kpiSlaRate');
    if (kpiSlaRate) kpiSlaRate.textContent = `${slaRate}%`;

    const kpiSlaBadge = document.getElementById('kpiSlaBadge');
    if (kpiSlaBadge) {
      if (slaRate >= 95) {
        kpiSlaBadge.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800';
        kpiSlaBadge.textContent = 'Target Tercapai (>=95%)';
      } else if (slaRate >= 80) {
        kpiSlaBadge.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800';
        kpiSlaBadge.textContent = 'Perhatian (<95%)';
      } else {
        kpiSlaBadge.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800';
        kpiSlaBadge.textContent = 'Kritis (<80%)';
      }
    }

    const slaMetCount = summary.sla_met_count ?? summary.within_sla_count ?? summary.resolved_tickets ?? 0;
    const kpiSlaCount = document.getElementById('kpiSlaCount');
    if (kpiSlaCount) kpiSlaCount.textContent = `${slaMetCount} dari ${summary.resolved_tickets || 0}`;

    const kpiSlaProgress = document.getElementById('kpiSlaProgress');
    if (kpiSlaProgress) {
      const pct = Math.min(100, Math.max(0, slaRate));
      kpiSlaProgress.style.width = `${pct}%`;
      kpiSlaProgress.className = pct >= 95 ? 'bg-emerald-500 h-1.5 rounded-full transition-all duration-500' : (pct >= 80 ? 'bg-amber-500 h-1.5 rounded-full transition-all duration-500' : 'bg-rose-500 h-1.5 rounded-full transition-all duration-500');
    }

    // MTTA & MTTR
    const avgResponse = summary.avg_response_time ?? summary.avg_response_minutes ?? 0;
    const avgResolution = summary.avg_resolution_time ?? summary.avg_resolution_minutes ?? 0;
    const avgWork = summary.avg_work_time ?? summary.avg_work_minutes ?? 0;

    const kpiAvgResponse = document.getElementById('kpiAvgResponse');
    if (kpiAvgResponse) kpiAvgResponse.textContent = avgResponse;

    const kpiAvgResolution = document.getElementById('kpiAvgResolution');
    if (kpiAvgResolution) kpiAvgResolution.textContent = avgResolution;

    const kpiAvgWork = document.getElementById('kpiAvgWork');
    if (kpiAvgWork) kpiAvgWork.textContent = `${avgWork} Menit`;

    const kpiResolvedTotal = document.getElementById('kpiResolvedTotal');
    if (kpiResolvedTotal) kpiResolvedTotal.textContent = summary.resolved_tickets || 0;

    // Asset Readiness
    const readinessRate = Math.round(Number(summary.asset_readiness_rate || 0));
    const kpiAssetReadiness = document.getElementById('kpiAssetReadiness');
    if (kpiAssetReadiness) kpiAssetReadiness.textContent = `${readinessRate}%`;

    const kpiActiveAssetsCount = document.getElementById('kpiActiveAssetsCount');
    if (kpiActiveAssetsCount) kpiActiveAssetsCount.textContent = summary.active_assets || 0;

    const kpiTotalAssetsCount = document.getElementById('kpiTotalAssetsCount');
    if (kpiTotalAssetsCount) kpiTotalAssetsCount.textContent = summary.total_assets || 0;

    const kpiDamagedAssetsCount = document.getElementById('kpiDamagedAssetsCount');
    if (kpiDamagedAssetsCount) kpiDamagedAssetsCount.textContent = summary.damaged_assets || 0;

    const kpiScrapAssetsCount = document.getElementById('kpiScrapAssetsCount');
    if (kpiScrapAssetsCount) kpiScrapAssetsCount.textContent = summary.scrap_assets || 0;

    // 2. Render Charts
    renderAnalyticsCharts(trend, categories, departments, priorities);

    // 3. Render Tables
    renderProblematicAssetsTable(problematic_assets);
    renderTechLeaderboardTable(technicians);

    refreshIcons();
  } catch (err) {
    console.error('Error loading analytics:', err);
    showToast('Gagal terhubung ke modul analitik', 'error');
  }
}

function renderAnalyticsCharts(trend, categories, departments, priorities) {
  if (typeof Chart === 'undefined') {
    console.warn('Chart.js library is not loaded yet');
    return;
  }

  // --- Chart 1: Daily Trend (Line Chart) ---
  const canvasTrend = document.getElementById('chartDailyTrend');
  if (canvasTrend) {
    if (chartDailyTrendInstance) {
      chartDailyTrendInstance.destroy();
      chartDailyTrendInstance = null;
    }

    const labels = trend.map(t => t.label || t.date_str || t.date);
    const createdData = trend.map(t => Number(t.created_count ?? t.tickets_created ?? 0));
    const resolvedData = trend.map(t => Number(t.resolved_count ?? t.tickets_resolved ?? 0));

    const ctxTrend = canvasTrend.getContext('2d');
    chartDailyTrendInstance = new Chart(ctxTrend, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          {
            label: 'Tiket Masuk',
            data: createdData,
            borderColor: '#0284c7',
            backgroundColor: 'rgba(2, 132, 199, 0.1)',
            fill: true,
            tension: 0.35,
            pointRadius: 3,
            pointHoverRadius: 5
          },
          {
            label: 'Tiket Selesai',
            data: resolvedData,
            borderColor: '#10b981',
            backgroundColor: 'rgba(16, 185, 129, 0.1)',
            fill: true,
            tension: 0.35,
            pointRadius: 3,
            pointHoverRadius: 5
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            mode: 'index',
            intersect: false,
            padding: 10,
            cornerRadius: 8
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { font: { size: 10, family: 'Inter, system-ui' } }
          },
          y: {
            beginAtZero: true,
            ticks: {
              stepSize: 1,
              font: { size: 10, family: 'Inter, system-ui' }
            },
            grid: { color: '#f1f5f9' }
          }
        }
      }
    });
  }

  // --- Chart 2: Category Breakdown (Doughnut) ---
  const canvasCat = document.getElementById('chartCategoryDoughnut');
  if (canvasCat) {
    if (chartCategoryDoughnutInstance) {
      chartCategoryDoughnutInstance.destroy();
      chartCategoryDoughnutInstance = null;
    }

    const catLabels = categories.map(c => c.category || 'Lainnya');
    const catData = categories.map(c => Number(c.count || 0));
    const catColors = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#64748b'];

    const ctxCat = canvasCat.getContext('2d');
    chartCategoryDoughnutInstance = new Chart(ctxCat, {
      type: 'doughnut',
      data: {
        labels: catLabels,
        datasets: [{
          data: catData,
          backgroundColor: catColors.slice(0, catData.length),
          borderWidth: 2,
          borderColor: '#ffffff'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '65%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              boxWidth: 12,
              padding: 12,
              font: { size: 11, family: 'Inter, system-ui' }
            }
          }
        }
      }
    });
  }

  // --- Chart 3: Top Departments (Horizontal Bar) ---
  const canvasDept = document.getElementById('chartDeptBar');
  if (canvasDept) {
    if (chartDeptBarInstance) {
      chartDeptBarInstance.destroy();
      chartDeptBarInstance = null;
    }

    const topDepts = departments.slice(0, 8);
    const deptLabels = topDepts.map(d => d.department || '-');
    const deptData = topDepts.map(d => Number(d.count ?? d.ticket_count ?? 0));

    const ctxDept = canvasDept.getContext('2d');
    chartDeptBarInstance = new Chart(ctxDept, {
      type: 'bar',
      data: {
        labels: deptLabels,
        datasets: [{
          label: 'Jumlah Gangguan',
          data: deptData,
          backgroundColor: '#4f46e5',
          borderRadius: 6
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false }
        },
        scales: {
          x: {
            beginAtZero: true,
            ticks: { stepSize: 1, font: { size: 10 } },
            grid: { color: '#f1f5f9' }
          },
          y: {
            grid: { display: false },
            ticks: { font: { size: 11, weight: '500' } }
          }
        }
      }
    });
  }

  // --- Chart 4: Priority Distribution (Doughnut) ---
  const canvasPri = document.getElementById('chartPriorityPie');
  if (canvasPri) {
    if (chartPriorityPieInstance) {
      chartPriorityPieInstance.destroy();
      chartPriorityPieInstance = null;
    }

    const priColors = {
      'Critical': '#ef4444',
      'High': '#f97316',
      'Medium': '#0ea5e9',
      'Low': '#94a3b8'
    };

    const priLabels = priorities.map(p => p.priority);
    const priData = priorities.map(p => Number(p.count || 0));
    const bgColors = priorities.map(p => priColors[p.priority] || '#64748b');

    const ctxPri = canvasPri.getContext('2d');
    chartPriorityPieInstance = new Chart(ctxPri, {
      type: 'doughnut',
      data: {
        labels: priLabels,
        datasets: [{
          data: priData,
          backgroundColor: bgColors,
          borderWidth: 2,
          borderColor: '#ffffff'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '60%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              boxWidth: 12,
              padding: 12,
              font: { size: 11, family: 'Inter, system-ui' }
            }
          }
        }
      }
    });
  }
}

function renderProblematicAssetsTable(assets) {
  const tbody = document.getElementById('analyticsProblemAssetsBody');
  if (!tbody) return;

  if (!assets || assets.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-slate-400 italic">Tidak ada perangkat yang mengalami gangguan berulang pada periode ini.</td></tr>`;
    return;
  }

  let html = '';
  assets.forEach(a => {
    let recBadge = '';
    const recText = a.recommendation || '';
    if (recText.includes('Afkir') || recText.includes('Disposal')) {
      recBadge = `<span class="px-2 py-1 rounded-lg text-[10px] font-bold bg-rose-100 text-rose-800 inline-flex items-center gap-1 border border-rose-200"><i data-lucide="alert-triangle" class="w-3 h-3"></i> Rekomendasi Afkir (BAP)</span>`;
    } else if (recText.includes('Overhaul')) {
      recBadge = `<span class="px-2 py-1 rounded-lg text-[10px] font-bold bg-amber-100 text-amber-800 inline-flex items-center gap-1 border border-amber-200"><i data-lucide="wrench" class="w-3 h-3"></i> Overhaul / Servis Besar</span>`;
    } else {
      recBadge = `<span class="px-2 py-1 rounded-lg text-[10px] font-bold bg-emerald-100 text-emerald-800 inline-flex items-center gap-1 border border-emerald-200"><i data-lucide="check-circle" class="w-3 h-3"></i> ${escapeHtml(recText || 'Operasional Normal')}</span>`;
    }

    const downtimeHours = Math.round(((a.total_downtime_minutes || 0) / 60) * 10) / 10;
    const count = a.incident_count ?? a.breakdown_count ?? 0;

    html += `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="py-3 px-4">
          <div class="font-bold text-slate-900">${escapeHtml(a.name)}</div>
          <div class="text-[10px] font-mono text-slate-400 font-semibold">${escapeHtml(a.asset_tag)}</div>
        </td>
        <td class="py-3 px-3">
          <div class="font-semibold text-slate-700">${escapeHtml(a.department || '-')}</div>
          <div class="text-[10px] text-slate-400">${escapeHtml(a.location || '-')}</div>
        </td>
        <td class="py-3 px-3 text-center">
          <span class="px-2 py-0.5 rounded-full text-[11px] font-black bg-rose-50 text-rose-700 border border-rose-200 inline-block">${count}x Rusak</span>
        </td>
        <td class="py-3 px-3 text-slate-600 font-medium">
          <span class="font-bold text-slate-800">${downtimeHours}</span> Jam
          <span class="text-[10px] text-slate-400 block">(${a.total_downtime_minutes || 0} mnt)</span>
        </td>
        <td class="py-3 px-4 text-right">
          ${recBadge}
        </td>
      </tr>
    `;
  });

  tbody.innerHTML = html;
}

function renderTechLeaderboardTable(techs) {
  const tbody = document.getElementById('analyticsTechLeaderboardBody');
  if (!tbody) return;

  if (!techs || techs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-slate-400 italic">Belum ada catatan penyelesaian tiket oleh teknisi pada periode ini.</td></tr>`;
    return;
  }

  let html = '';
  techs.forEach((t, idx) => {
    let rankColor = 'bg-slate-100 text-slate-600';
    if (idx === 0) rankColor = 'bg-amber-100 text-amber-800 ring-1 ring-amber-300';
    else if (idx === 1) rankColor = 'bg-slate-200 text-slate-800';
    else if (idx === 2) rankColor = 'bg-amber-50 text-amber-900';

    const slaCompliance = Math.round(Number(t.sla_compliance_rate || 0));
    let slaColor = 'text-emerald-600';
    if (slaCompliance < 80) slaColor = 'text-rose-600';
    else if (slaCompliance < 95) slaColor = 'text-amber-600';

    const resolved = t.resolved_count ?? t.tickets_resolved ?? 0;
    const avgResponse = t.avg_response_time ?? t.avg_response_minutes ?? 0;
    const avgRes = t.avg_resolution_time ?? t.avg_resolution_minutes ?? 0;
    const slaMet = t.sla_met_count ?? t.within_sla_count ?? 0;

    html += `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="py-3 px-4">
          <div class="flex items-center gap-2.5">
            <div class="w-6 h-6 rounded-full ${rankColor} flex items-center justify-center font-black text-[10px] shrink-0">
              ${idx + 1}
            </div>
            <span class="font-bold text-slate-900">${escapeHtml(t.technician_name)}</span>
          </div>
        </td>
        <td class="py-3 px-3 text-center">
          <span class="font-black text-slate-800 text-xs">${resolved}</span>
          <span class="text-[10px] text-slate-400 block">tiket</span>
        </td>
        <td class="py-3 px-3 text-center font-mono font-medium text-slate-700">
          ${avgResponse} <span class="text-[10px] text-slate-400">mnt</span>
        </td>
        <td class="py-3 px-3 text-center font-mono font-medium text-slate-700">
          ${avgRes} <span class="text-[10px] text-slate-400">mnt</span>
        </td>
        <td class="py-3 px-4 text-right">
          <div class="font-black ${slaColor} text-xs">${slaCompliance}%</div>
          <div class="text-[10px] text-slate-400">${slaMet} tepat SLA</div>
        </td>
      </tr>
    `;
  });

  tbody.innerHTML = html;
}

function exportAnalyticsCsv() {
  const tf = document.getElementById('analyticsTimeframeSelect')?.value || '30days';
  const dept = document.getElementById('analyticsDeptSelect')?.value || 'all';
  const url = `/api/analytics/export-csv?timeframe=${encodeURIComponent(tf)}&department=${encodeURIComponent(dept)}`;
  window.open(url, '_blank');
}

function printExecutiveReport() {
  if (!cachedAnalyticsData) {
    showToast('Data analitik belum siap untuk dicetak', 'error');
    return;
  }

  const summary = cachedAnalyticsData.summary || {};
  const problematic_assets = cachedAnalyticsData.problematic_assets || [];
  const technicians = cachedAnalyticsData.technician_performance || cachedAnalyticsData.technicians || [];

  const tf = document.getElementById('analyticsTimeframeSelect');
  const tfText = tf ? tf.options[tf.selectedIndex].text : 'Periode Terpilih';
  const dept = document.getElementById('analyticsDeptSelect');
  const deptText = dept ? dept.options[dept.selectedIndex].text : 'Semua Unit';

  const trendImg = chartDailyTrendInstance ? chartDailyTrendInstance.toBase64Image() : '';

  const nowStr = formatWib(new Date());

  // Problematic assets rows
  let problemRows = '';
  if (problematic_assets && problematic_assets.length > 0) {
    problematic_assets.slice(0, 5).forEach((a, i) => {
      const downtimeH = Math.round(((a.total_downtime_minutes || 0) / 60) * 10) / 10;
      const count = a.incident_count ?? a.breakdown_count ?? 0;
      problemRows += `
        <tr style="border-bottom: 1px solid #e2e8f0; font-size: 11px;">
          <td style="padding: 6px 8px; font-weight: bold;">${i + 1}. ${escapeHtml(a.name)} (${escapeHtml(a.asset_tag)})</td>
          <td style="padding: 6px 8px;">${escapeHtml(a.department || '-')} / ${escapeHtml(a.location || '-')}</td>
          <td style="padding: 6px 8px; text-align: center; font-weight: bold; color: #dc2626;">${count}x</td>
          <td style="padding: 6px 8px; text-align: center;">${downtimeH} Jam</td>
          <td style="padding: 6px 8px; font-weight: bold;">${escapeHtml(a.recommendation || '-')}</td>
        </tr>
      `;
    });
  } else {
    problemRows = `<tr><td colspan="5" style="padding: 10px; text-align: center; color: #94a3b8; font-style: italic;">Tidak ada kendala berulang pada aset.</td></tr>`;
  }

  // Technician performance rows
  let techRows = '';
  if (technicians && technicians.length > 0) {
    technicians.slice(0, 5).forEach((t, i) => {
      const resolved = t.resolved_count ?? t.tickets_resolved ?? 0;
      const avgResp = t.avg_response_time ?? t.avg_response_minutes ?? 0;
      const avgRes = t.avg_resolution_time ?? t.avg_resolution_minutes ?? 0;
      const slaRate = Math.round(Number(t.sla_compliance_rate || 0));
      techRows += `
        <tr style="border-bottom: 1px solid #e2e8f0; font-size: 11px;">
          <td style="padding: 6px 8px; font-weight: bold;">${i + 1}. ${escapeHtml(t.technician_name)}</td>
          <td style="padding: 6px 8px; text-align: center;">${resolved}</td>
          <td style="padding: 6px 8px; text-align: center;">${avgResp} mnt</td>
          <td style="padding: 6px 8px; text-align: center;">${avgRes} mnt</td>
          <td style="padding: 6px 8px; text-align: right; font-weight: bold; color: ${slaRate >= 95 ? '#059669' : '#d97706'};">${slaRate}%</td>
        </tr>
      `;
    });
  } else {
    techRows = `<tr><td colspan="5" style="padding: 10px; text-align: center; color: #94a3b8; font-style: italic;">Belum ada data teknisi.</td></tr>`;
  }

  let isolatedRoot = document.getElementById('executivePrintIsolatedRoot');
  if (!isolatedRoot) {
    isolatedRoot = document.createElement('div');
    isolatedRoot.id = 'executivePrintIsolatedRoot';
    document.body.appendChild(isolatedRoot);
  }

  const slaMet = summary.sla_met_count ?? summary.within_sla_count ?? summary.resolved_tickets ?? 0;
  const avgResponse = summary.avg_response_time ?? summary.avg_response_minutes ?? 0;
  const avgResolution = summary.avg_resolution_time ?? summary.avg_resolution_minutes ?? 0;
  const avgWork = summary.avg_work_time ?? summary.avg_work_minutes ?? 0;
  const slaRate = Math.round(Number(summary.sla_compliance_rate || 0));
  const readinessRate = Math.round(Number(summary.asset_readiness_rate || 0));

  isolatedRoot.innerHTML = `
    <div style="font-family: Arial, sans-serif; color: #0f172a; padding: 20px 25px; line-height: 1.4; max-width: 900px; margin: 0 auto; background: #ffffff;">
      
      <!-- KOP SURAT RESMI RUMAH SAKIT -->
      <div style="display: flex; align-items: center; justify-content: space-between; border-bottom: 3px double #0f172a; padding-bottom: 12px; margin-bottom: 15px;">
        <div style="display: flex; align-items: center; gap: 15px;">
          <div style="width: 55px; height: 55px; border: 2px solid #0284c7; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-weight: 900; color: #0284c7; font-size: 20px;">
            ITSM
          </div>
          <div>
            <h1 style="margin: 0; font-size: 16px; font-weight: 900; letter-spacing: 0.5px; text-transform: uppercase;">RUMAH SAKIT UMUM DAERAH</h1>
            <h2 style="margin: 2px 0 0; font-size: 13px; font-weight: 700; color: #0369a1;">INSTALASI TEKNOLOGI INFORMASI & KOMUNIKASI (ITSM HELPDESK)</h2>
            <p style="margin: 2px 0 0; font-size: 10px; color: #64748b;">Sistem Monitoring Kinerja Operasional, Layanan Pengaduan & Audit SLA Berkelanjutan</p>
          </div>
        </div>
        <div style="text-align: right; font-size: 10px; color: #475569;">
          <div><b>KODE DOKUMEN:</b> RPT-EXEC-KPI</div>
          <div><b>TANGGAL CETAK:</b> ${nowStr}</div>
          <div><b>DICETAK OLEH:</b> ${currentUser ? escapeHtml(currentUser.name) : 'Administrator IT'}</div>
        </div>
      </div>

      <!-- TITLE -->
      <div style="text-align: center; margin-bottom: 16px;">
        <h3 style="margin: 0; font-size: 15px; font-weight: 900; text-transform: uppercase; text-decoration: underline;">
          LAPORAN EKSEKUTIF KINERJA LAYANAN IT & AUDIT SERVICE LEVEL AGREEMENT (SLA)
        </h3>
        <p style="margin: 4px 0 0; font-size: 11px; color: #475569;">
          Parameter Evaluasi: <b>${escapeHtml(tfText)}</b> &nbsp;|&nbsp; Cakupan Unit: <b>${escapeHtml(deptText)}</b>
        </p>
      </div>

      <!-- RINGKASAN EKSEKUTIF KPI (4 KOTAK METRIK) -->
      <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px;">
        <div style="border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background: #f8fafc;">
          <div style="font-size: 9px; text-transform: uppercase; font-weight: bold; color: #64748b;">Kepatuhan SLA</div>
          <div style="font-size: 22px; font-weight: 900; color: #059669; margin-top: 2px;">${slaRate}%</div>
          <div style="font-size: 9px; color: #64748b; margin-top: 2px;">${slaMet} dari ${summary.resolved_tickets || 0} tiket tepat waktu</div>
        </div>

        <div style="border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background: #f8fafc;">
          <div style="font-size: 9px; text-transform: uppercase; font-weight: bold; color: #64748b;">Rata-rata Respon (MTTA)</div>
          <div style="font-size: 22px; font-weight: 900; color: #0284c7; margin-top: 2px;">${avgResponse} <span style="font-size: 12px;">Mnt</span></div>
          <div style="font-size: 9px; color: #64748b; margin-top: 2px;">Waktu tiba awal teknisi</div>
        </div>

        <div style="border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background: #f8fafc;">
          <div style="font-size: 9px; text-transform: uppercase; font-weight: bold; color: #64748b;">Rata-rata Tuntas (MTTR)</div>
          <div style="font-size: 22px; font-weight: 900; color: #4f46e5; margin-top: 2px;">${avgResolution} <span style="font-size: 12px;">Mnt</span></div>
          <div style="font-size: 9px; color: #64748b; margin-top: 2px;">Pengerjaan fisik: ${avgWork} mnt</div>
        </div>

        <div style="border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background: #f8fafc;">
          <div style="font-size: 9px; text-transform: uppercase; font-weight: bold; color: #64748b;">Kesiapan Aset RS</div>
          <div style="font-size: 22px; font-weight: 900; color: #7c3aed; margin-top: 2px;">${readinessRate}%</div>
          <div style="font-size: 9px; color: #64748b; margin-top: 2px;">${summary.active_assets || 0} siap / ${summary.damaged_assets || 0} rusak / ${summary.scrap_assets || 0} afkir</div>
        </div>
      </div>

      <!-- GRAFIK TREN & KATEGORI (JIKA ADA GAMBAR CANVAS) -->
      ${trendImg ? `
      <div style="margin-bottom: 18px; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px; page-break-inside: avoid;">
        <div style="font-size: 11px; font-weight: bold; color: #0f172a; margin-bottom: 6px;">Visualisasi Tren Tiket Masuk vs Penyelesaian Harian:</div>
        <img src="${trendImg}" style="width: 100%; height: auto; max-height: 180px; object-fit: contain;" />
      </div>
      ` : ''}

      <!-- TABEL 1: PERANGKAT LEMAH / RUSAK BERULANG -->
      <div style="margin-bottom: 18px; page-break-inside: avoid;">
        <div style="font-size: 12px; font-weight: bold; color: #0f172a; margin-bottom: 6px; border-bottom: 1px solid #0f172a; padding-bottom: 3px;">
          I. DAFTAR PERANGKAT BERMASALAH TINGGI (REKOMENDASI CAPEX & PEREMAJAAN ASET)
        </div>
        <table style="width: 100%; border-collapse: collapse; text-align: left;">
          <thead>
            <tr style="background: #f1f5f9; border-bottom: 1px solid #cbd5e1; font-size: 10px; text-transform: uppercase; color: #475569;">
              <th style="padding: 6px 8px;">Perangkat & Tag</th>
              <th style="padding: 6px 8px;">Unit / Ruangan</th>
              <th style="padding: 6px 8px; text-align: center;">Frekuensi Gangguan</th>
              <th style="padding: 6px 8px; text-align: center;">Total Downtime</th>
              <th style="padding: 6px 8px;">Rekomendasi Tindak Lanjut</th>
            </tr>
          </thead>
          <tbody>
            ${problemRows}
          </tbody>
        </table>
      </div>

      <!-- TABEL 2: KINERJA TEKNISI & KEPATUHAN SLA -->
      <div style="margin-bottom: 24px; page-break-inside: avoid;">
        <div style="font-size: 12px; font-weight: bold; color: #0f172a; margin-bottom: 6px; border-bottom: 1px solid #0f172a; padding-bottom: 3px;">
          II. EVALUASI KINERJA STAF TEKNISI IT & KEPATUHAN SERVICE LEVEL AGREEMENT (SLA)
        </div>
        <table style="width: 100%; border-collapse: collapse; text-align: left;">
          <thead>
            <tr style="background: #f1f5f9; border-bottom: 1px solid #cbd5e1; font-size: 10px; text-transform: uppercase; color: #475569;">
              <th style="padding: 6px 8px;">Nama Staf IT</th>
              <th style="padding: 6px 8px; text-align: center;">Tiket Tuntas</th>
              <th style="padding: 6px 8px; text-align: center;">Rata-rata Respon (MTTA)</th>
              <th style="padding: 6px 8px; text-align: center;">Rata-rata Durasi (MTTR)</th>
              <th style="padding: 6px 8px; text-align: right;">Kepatuhan SLA (%)</th>
            </tr>
          </thead>
          <tbody>
            ${techRows}
          </tbody>
        </table>
      </div>

      <!-- LEMBAR PENGESAHAN / TANDA TANGAN RESMI DIREKSI -->
      <div style="page-break-inside: avoid; margin-top: 30px;">
        <div style="font-size: 11px; font-weight: bold; margin-bottom: 10px;">LEMBAR PENGESAHAN LAPORAN:</div>
        <table style="width: 100%; border-collapse: collapse; text-align: center; font-size: 11px;">
          <tr>
            <td style="width: 33%; vertical-align: top;">
              <div>Dibuat Oleh,</div>
              <div style="font-weight: bold; margin-top: 2px;">PJ / Supervisor Helpdesk IT</div>
              <div style="height: 50px;"></div>
              <div style="font-weight: bold; text-decoration: underline;">( ${currentUser ? escapeHtml(currentUser.name) : 'Teknisi IT'} )</div>
              <div style="font-size: 10px; color: #64748b;">NIP / ID: IT-OPS-01</div>
            </td>
            <td style="width: 34%; vertical-align: top;">
              <div>Diperiksa Oleh,</div>
              <div style="font-weight: bold; margin-top: 2px;">Kepala Instalasi SIMRS / IT</div>
              <div style="height: 50px;"></div>
              <div style="font-weight: bold; text-decoration: underline;">( .................................................... )</div>
              <div style="font-size: 10px; color: #64748b;">NIP. 19850110 201001 1 002</div>
            </td>
            <td style="width: 33%; vertical-align: top;">
              <div>Mengetahui & Menyetujui,</div>
              <div style="font-weight: bold; margin-top: 2px;">Direktur Utama / Wadir Penunjang</div>
              <div style="height: 50px;"></div>
              <div style="font-weight: bold; text-decoration: underline;">( .................................................... )</div>
              <div style="font-size: 10px; color: #64748b;">NIP. 19740515 200003 1 001</div>
            </td>
          </tr>
        </table>
      </div>

    </div>
  `;

  document.body.classList.add('executive-printing-active');

  const cleanup = () => {
    document.body.classList.remove('executive-printing-active');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);

  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1500);
  }, 150);
}

// -------------------------------------------------------------
// ASSET LOAN / HANDOVER (PEMINJAMAN PERANGKAT IT) + E-SIGNATURE
// -------------------------------------------------------------

function todayISO(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatLoanDate(value) {
  if (!value) return '-';
  const parts = String(value).slice(0, 10).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : value;
}

function formatLoanDateTime(value) {
  if (!value) return '-';
  return formatWib(value);
}

// Signature pad: pointer events bekerja untuk mouse, stylus, dan layar sentuh HP
function setupSignaturePad(canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || canvas.dataset.signatureReady === '1') return;

  const ctx = canvas.getContext('2d');
  const fillBackground = () => {
    ctx.fillStyle = canvas.classList.contains('signature-pad-dark') ? '#f8fafc' : '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  };
  fillBackground();
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#1e293b';

  let drawing = false;
  const getPoint = (e) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (canvas.width / rect.width),
      y: (e.clientY - rect.top) * (canvas.height / rect.height)
    };
  };

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    drawing = true;
    const p = getPoint(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + 0.1, p.y + 0.1);
    ctx.stroke();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    e.preventDefault();
    const p = getPoint(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  });

  const stopDrawing = (e) => {
    if (!drawing) return;
    drawing = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) { /* noop */ }
  };
  canvas.addEventListener('pointerup', stopDrawing);
  canvas.addEventListener('pointercancel', stopDrawing);
  canvas.addEventListener('pointerleave', stopDrawing);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.dataset.signatureReady = '1';
  signaturePads[canvasId] = { ctx, fillBackground };
}

function clearSignaturePad(canvasId) {
  const pad = signaturePads[canvasId];
  if (!pad) return;
  pad.ctx.clearRect(0, 0, pad.ctx.canvas.width, pad.ctx.canvas.height);
  pad.fillBackground();
}

function getSignatureDataUrl(canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] < 240 || pixels[i + 1] < 240 || pixels[i + 2] < 240) {
      return canvas.toDataURL('image/png');
    }
  }
  return null;
}

async function loadLoans() {
  try {
    const res = await fetch('/api/loans');
    const json = await res.json();
    if (!json.success) return;

    cachedLoans = json.data || [];
    let active = 0;
    let overdue = 0;
    let returned = 0;
    cachedLoans.forEach(l => {
      const s = l.effective_status || l.status;
      if (s === 'Dipinjam') active++;
      else if (s === 'Terlambat') overdue++;
      else if (s === 'Dikembalikan') returned++;
    });

    const setValue = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.textContent = value;
    };
    setValue('statLoanActive', active);
    setValue('statLoanOverdue', overdue);
    setValue('statLoanReturned', returned);
    setValue('statLoanTotal', cachedLoans.length);
    setValue('badgeLoanCount', active + overdue);

    renderLoanTable();
  } catch (err) {
    console.error('Error loading loans:', err);
  }
}

function renderLoanTable() {
  const tbody = document.getElementById('loanTableBody');
  if (!tbody) return;

  const searchQuery = (document.getElementById('filterLoanSearch')?.value || '').toLowerCase().trim();
  const statusFilter = document.getElementById('filterLoanStatus')?.value || 'all';

  const filtered = cachedLoans.filter(l => {
    const status = l.effective_status || l.status;
    const matchStatus = statusFilter === 'all' || status === statusFilter;
    const haystack = [l.loan_number, l.borrower_name, l.borrower_department,
      l.purpose, l.item_names, l.item_tags].join(' ').toLowerCase();
    return matchStatus && (!searchQuery || haystack.includes(searchQuery));
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" class="py-12 text-center text-slate-400">
          <i data-lucide="handshake" class="w-8 h-8 mx-auto mb-2 text-slate-300"></i>
          <p class="font-medium text-slate-600">Belum ada data peminjaman ditemukan</p>
          <p class="text-xs text-slate-400 mt-1">Gunakan tombol "Catat Peminjaman" untuk melakukan handover perangkat IT.</p>
        </td>
      </tr>
    `;
    refreshIcons();
    return;
  }

  tbody.innerHTML = filtered.map(l => {
    const status = l.effective_status || l.status;
    let statusBadge = '<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-sky-100 text-sky-800 border border-sky-300">Dipinjam</span>';
    if (status === 'Terlambat') {
      statusBadge = '<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800 border border-rose-300 pulse-badge">Terlambat</span>';
    } else if (status === 'Dikembalikan') {
      statusBadge = '<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">Dikembalikan</span>';
    }

    const devices = (l.item_names || '').split(', ').filter(Boolean);
    const deviceText = devices.length > 2
      ? `${escapeHtml(devices.slice(0, 2).join(', '))} <span class="text-[10px] text-slate-400">(+${devices.length - 2} lainnya)</span>`
      : escapeHtml(devices.join(', ') || '-');
    const tagText = (l.item_tags || '').split(', ').filter(Boolean).slice(0, 3).join(', ') || '-';

    return `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="py-3 px-4 font-mono font-bold text-indigo-700 text-xs whitespace-nowrap">
          <button onclick="copyText('${l.loan_number}')" class="copy-btn" title="Salin nomor peminjaman">
            ${escapeHtml(l.loan_number)} <i data-lucide="copy" class="w-3 h-3 text-slate-400"></i>
          </button>
        </td>
        <td class="py-3 px-4 max-w-[220px]">
          <div class="font-bold text-slate-900 leading-tight text-xs truncate">${deviceText}</div>
          <span class="font-mono text-[11px] text-slate-500">${escapeHtml(tagText)}</span>
        </td>
        <td class="py-3 px-4">
          <div class="text-xs font-semibold text-slate-800">${escapeHtml(l.borrower_name)}</div>
          <div class="text-[11px] text-slate-500">${escapeHtml(l.borrower_department)}</div>
        </td>
        <td class="py-3 px-4 text-xs text-slate-600 max-w-[160px] truncate">${escapeHtml(l.purpose)}</td>
        <td class="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">${formatLoanDate(l.loan_date)}</td>
        <td class="py-3 px-4 text-xs ${status === 'Terlambat' ? 'font-bold text-rose-600' : 'text-slate-700'} whitespace-nowrap">
          ${formatLoanDate(l.due_date)}
        </td>
        <td class="py-3 px-4">${statusBadge}</td>
        <td class="py-3 px-4 text-right space-x-1 whitespace-nowrap">
          <button onclick="openLoanDetailModal(${l.id})" class="px-2.5 py-1.5 bg-slate-100 hover:bg-indigo-600 hover:text-white text-slate-700 text-xs font-semibold rounded-lg transition-all inline-flex items-center gap-1" title="Lihat Detail & Tanda Tangan">
            <i data-lucide="eye" class="w-3.5 h-3.5"></i>
            <span>Detail</span>
          </button>
          ${status !== 'Dikembalikan' ? `
            <button onclick="openLoanDetailModal(${l.id})" class="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-600 hover:text-white text-emerald-700 border border-emerald-200 text-xs font-semibold rounded-lg transition-all inline-flex items-center gap-1" title="Catat Pengembalian">
              <i data-lucide="undo-2" class="w-3.5 h-3.5"></i>
              <span>Kembalikan</span>
            </button>
          ` : ''}
        </td>
      </tr>
    `;
  }).join('');

  refreshIcons();
}

async function openLoanModal() {
  if (cachedAssets.length === 0) await loadAssets();

  const deptSelect = document.getElementById('loanBorrowerDepartment');
  if (deptSelect) {
    const names = [...new Set([
      ...cachedDepartments.map(d => d.name),
      ...cachedAssets.map(a => a.department).filter(Boolean)
    ])].sort();
    deptSelect.innerHTML = '<option value="">-- Pilih Unit --</option>' +
      names.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
  }

  const assetSelect = document.getElementById('loanAssetSelect');
  if (assetSelect) {
    const available = cachedAssets.filter(a => a.status === 'Aktif');
    assetSelect.innerHTML = '<option value="">-- Pilih Perangkat Tersedia --</option>' +
      available.map(a => `
        <option value="${a.id}">[${escapeHtml(a.asset_tag)}] ${escapeHtml(a.name)} (${escapeHtml(a.category || '-')})</option>
      `).join('');
  }

  const form = document.getElementById('loanForm');
  if (form) form.reset();
  const setVal = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
  setVal('loanDate', todayISO());
  setVal('loanDueDate', todayISO(3));
  setVal('loanHandoverBy', currentUser ? (currentUser.name || '') : '');

  loanDraftItems = [];
  renderLoanDraftItems();
  clearSignaturePad('loanSignatureCanvas');

  const modal = document.getElementById('modalLoanForm');
  if (modal) modal.classList.remove('hidden');
  refreshIcons();
}

function closeLoanModal() {
  const modal = document.getElementById('modalLoanForm');
  if (modal) modal.classList.add('hidden');
}

function renderLoanDraftItems() {
  const container = document.getElementById('loanSelectedItemsList');
  const badge = document.getElementById('loanItemCountBadge');
  if (!container) return;

  if (badge) badge.textContent = `${loanDraftItems.length} Perangkat`;

  if (loanDraftItems.length === 0) {
    container.innerHTML = `
      <div class="p-4 text-center text-xs text-slate-400 bg-white rounded-xl border border-dashed border-slate-300">
        Belum ada perangkat dipilih. Scan barcode atau pilih dari menu di atas.
      </div>
    `;
    refreshIcons();
    return;
  }

  container.innerHTML = loanDraftItems.map((item, index) => `
    <div class="flex items-start gap-2 bg-white rounded-xl border border-slate-200 p-2.5">
      <div class="flex-1 min-w-0">
        <div class="text-xs font-bold text-slate-800 truncate">
          [${escapeHtml(item.asset_tag)}] ${escapeHtml(item.asset_name)}
        </div>
        <div class="text-[10px] text-slate-500">${escapeHtml(item.category || '-')} &middot; ${escapeHtml(item.department || '-')}</div>
        <input type="text" value="${escapeHtml(item.condition_notes || '')}" oninput="updateLoanItemCondition(${index}, this.value)" placeholder="Kondisi fisik awal" class="mt-1.5 w-full text-[11px] border border-slate-200 rounded-lg px-2 py-1 focus:ring-2 focus:ring-indigo-500">
      </div>
      <button type="button" onclick="removeLoanAsset(${index})" class="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg shrink-0" title="Hapus dari daftar">
        <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
      </button>
    </div>
  `).join('');
  refreshIcons();
}

function updateLoanItemCondition(index, value) {
  if (loanDraftItems[index]) loanDraftItems[index].condition_notes = value;
}

function removeLoanAsset(index) {
  loanDraftItems.splice(index, 1);
  renderLoanDraftItems();
}

function addLoanAssetToDraft(asset) {
  if (!asset) return;
  if (asset.status && asset.status !== 'Aktif') {
    showToast(`Perangkat ${asset.asset_tag} tidak tersedia (status: ${asset.status})`, 'error');
    return;
  }
  if (loanDraftItems.some(it => it.asset_id === asset.id)) {
    showToast(`Perangkat ${asset.asset_tag} sudah ditambahkan`, 'error');
    return;
  }
  loanDraftItems.push({
    asset_id: asset.id,
    asset_tag: asset.asset_tag,
    asset_name: asset.name,
    category: asset.category,
    department: asset.department,
    condition_notes: 'Baik / Normal'
  });
  showToast(`${asset.asset_tag} ditambahkan ke daftar peminjaman`, 'success');
  renderLoanDraftItems();
}

function handleAddLoanAsset() {
  const select = document.getElementById('loanAssetSelect');
  if (!select || !select.value) {
    showToast('Pilih perangkat terlebih dahulu', 'error');
    return;
  }
  const asset = cachedAssets.find(a => a.id === parseInt(select.value, 10));
  addLoanAssetToDraft(asset);
  select.value = '';
}

async function handleScanAddLoanAsset(tag) {
  let asset = cachedAssets.find(a => String(a.asset_tag).toLowerCase() === String(tag).toLowerCase());
  if (!asset) {
    try {
      const res = await fetch(`/api/assets/by-tag/${encodeURIComponent(tag)}`);
      const json = await res.json();
      if (json.success) asset = json.data || json.asset;
    } catch (err) { /* handled below */ }
  }
  if (!asset) {
    showToast(`Perangkat dengan tag ${tag} tidak ditemukan`, 'error');
    return;
  }
  addLoanAssetToDraft(asset);
}

async function handleLoanSubmit(event) {
  event.preventDefault();

  if (loanDraftItems.length === 0) {
    showToast('Tambahkan minimal 1 perangkat yang dipinjam', 'error');
    return;
  }
  const signature = getSignatureDataUrl('loanSignatureCanvas');
  if (!signature) {
    showToast('Tanda tangan digital peminjam wajib digambar di layar', 'error');
    return;
  }

  const getVal = (id) => (document.getElementById(id)?.value || '').trim();
  const payload = {
    borrower_name: getVal('loanBorrowerName'),
    borrower_department: getVal('loanBorrowerDepartment'),
    purpose: getVal('loanPurpose'),
    loan_date: getVal('loanDate'),
    due_date: getVal('loanDueDate'),
    handover_by: getVal('loanHandoverBy'),
    notes: getVal('loanNotes'),
    borrower_signature: signature,
    borrower_signature_name: getVal('loanSignatureName'),
    items: loanDraftItems.map(it => ({
      asset_id: it.asset_id,
      condition_notes: it.condition_notes
    }))
  };

  try {
    await runWithLoading(event.target, async () => {
      const res = await fetch('/api/loans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (json.success) {
        showToast(`Peminjaman ${json.loan_number} berhasil dicatat`, 'success');
        closeLoanModal();
        refreshDashboardData();
      } else {
        showToast(json.message || 'Gagal mencatat peminjaman', 'error');
      }
    });
  } catch (err) {
    console.error(err);
    showToast('Terjadi kesalahan saat mencatat peminjaman', 'error');
  }
}

async function openLoanDetailModal(id) {
  try {
    const res = await fetch(`/api/loans/${id}`);
    const json = await res.json();
    if (!json.success) {
      showToast(json.message || 'Gagal memuat detail peminjaman', 'error');
      return;
    }

    currentLoanDetail = json.data;
    const l = json.data;
    const status = l.effective_status || l.status;
    const setText = (elementId, value) => {
      const el = document.getElementById(elementId);
      if (el) el.textContent = value;
    };

    setText('loanDetailNumber', l.loan_number);
    const badge = document.getElementById('loanDetailStatusBadge');
    if (badge) {
      badge.textContent = status;
      badge.className = 'ml-2 text-[10px] font-bold px-2 py-0.5 rounded-full ' +
        (status === 'Terlambat'
          ? 'bg-rose-100 text-rose-800'
          : status === 'Dikembalikan'
            ? 'bg-emerald-100 text-emerald-800'
            : 'bg-sky-100 text-sky-800');
    }

    const info = document.getElementById('loanDetailInfo');
    if (info) {
      const fields = [
        ['Peminjam', l.borrower_name],
        ['Unit / Departemen', l.borrower_department],
        ['Keperluan', l.purpose],
        ['Tanggal Pinjam', formatLoanDate(l.loan_date)],
        ['Batas Kembali', formatLoanDate(l.due_date)],
        ['Tanggal Kembali', formatLoanDate(l.return_date)],
        ['Petugas Serah Terima', l.handover_by || '-'],
        ['Diterima Kembali Oleh', l.return_received_by || '-'],
        ['Catatan', l.notes || '-']
      ];
      info.innerHTML = fields.map(([label, value]) => `
        <div class="bg-slate-50 rounded-xl border border-slate-200 p-2.5">
          <div class="text-[10px] font-bold text-slate-400 uppercase">${escapeHtml(label)}</div>
          <div class="text-xs font-semibold text-slate-800 mt-0.5 break-words">${escapeHtml(value)}</div>
        </div>
      `).join('');
    }

    const itemsBody = document.getElementById('loanDetailItemsBody');
    if (itemsBody) {
      itemsBody.innerHTML = (l.items || []).map(it => `
        <tr>
          <td class="py-2 px-3 font-mono font-bold text-slate-800">${escapeHtml(it.asset_tag || '-')}</td>
          <td class="py-2 px-3 text-slate-800">${escapeHtml(it.asset_name || '-')}</td>
          <td class="py-2 px-3 text-slate-600">${escapeHtml(it.condition_notes || '-')}</td>
          <td class="py-2 px-3">
            ${it.is_returned
              ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">Diterima Kembali</span>'
              : '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">Masih Dipinjam</span>'}
            ${it.return_condition_notes ? `<div class="text-[10px] text-slate-400 mt-0.5">${escapeHtml(it.return_condition_notes)}</div>` : ''}
          </td>
        </tr>
      `).join('') || '<tr><td colspan="4" class="py-4 text-center text-slate-400">Tidak ada perangkat</td></tr>';
    }

    const signatures = document.getElementById('loanDetailSignatures');
    if (signatures) {
      const signatureCard = (title, image, name, dateText) => `
        <div class="bg-slate-50 rounded-xl border border-slate-200 p-3">
          <div class="text-[10px] font-bold text-slate-400 uppercase mb-2">${escapeHtml(title)}</div>
          ${image
            ? `<img src="${image}" alt="${escapeHtml(title)}" class="h-20 max-w-full object-contain bg-white rounded-lg border border-slate-200">`
            : '<div class="h-20 flex items-center justify-center text-[11px] text-slate-400 bg-white rounded-lg border border-dashed border-slate-300">Belum ditandatangani</div>'}
          <div class="text-[11px] font-semibold text-slate-700 mt-1.5">${escapeHtml(name || '-')}</div>
          <div class="text-[10px] text-slate-400">${escapeHtml(dateText || '')}</div>
        </div>
      `;
      signatures.innerHTML =
        signatureCard('Tanda Tangan Peminjam', l.borrower_signature, l.borrower_signature_name, `Diserahkan ${formatLoanDate(l.loan_date)}`) +
        signatureCard('Tanda Tangan Penerimaan', l.return_signature, l.return_signature_name, l.return_date ? `Diterima ${formatLoanDate(l.return_date)}` : '');
    }

    const logs = document.getElementById('loanDetailLogs');
    if (logs) {
      logs.innerHTML = (l.logs || []).map(log => `
        <div class="bg-slate-50 rounded-xl border border-slate-200 p-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold text-slate-800">${escapeHtml(log.action)}</span>
            <span class="text-[10px] text-slate-400 whitespace-nowrap">${formatLoanDateTime(log.created_at)}</span>
          </div>
          <div class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(log.actor_name)}</div>
          ${log.notes ? `<div class="text-[11px] text-slate-600 mt-1">${escapeHtml(log.notes)}</div>` : ''}
        </div>
      `).join('') || '<div class="text-xs text-slate-400">Belum ada aktivitas.</div>';
    }

    const returnPanel = document.getElementById('loanReturnPanel');
    if (returnPanel) {
      if (l.status === 'Dikembalikan') {
        returnPanel.classList.add('hidden');
      } else {
        returnPanel.classList.remove('hidden');
        const receivedBy = document.getElementById('loanReturnReceivedBy');
        if (receivedBy && !receivedBy.value) receivedBy.value = currentUser ? (currentUser.name || '') : '';
        clearSignaturePad('loanReturnSignatureCanvas');
      }
    }
    loanReturnScanTargetId = l.id;

    const modal = document.getElementById('modalLoanDetail');
    if (modal) modal.classList.remove('hidden');
    refreshIcons();
  } catch (err) {
    console.error(err);
    showToast('Terjadi kesalahan saat memuat detail peminjaman', 'error');
  }
}

function closeLoanDetailModal() {
  const modal = document.getElementById('modalLoanDetail');
  if (modal) modal.classList.add('hidden');
}

function openLoanReturnScanner() {
  if (!currentLoanDetail) {
    showToast('Detail peminjaman belum dimuat', 'error');
    return;
  }
  loanReturnScanTargetId = currentLoanDetail.id;
  openCameraScanner('loan_return');
}

async function handleScanVerifyLoanReturn(tag) {
  if (!loanReturnScanTargetId) {
    showToast('Tidak ada peminjaman aktif untuk diverifikasi', 'error');
    return;
  }
  try {
    const res = await fetch(`/api/loans/${loanReturnScanTargetId}/scan-return`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        asset_tag: tag,
        actor_name: currentUser ? (currentUser.name || 'Teknisi IT') : 'Teknisi IT'
      })
    });
    const json = await res.json();
    showToast(json.message || (json.success ? 'Verifikasi berhasil' : 'Verifikasi gagal'), json.success ? 'success' : 'error');
    if (json.success) {
      await openLoanDetailModal(loanReturnScanTargetId);
      loadLoans();
    }
  } catch (err) {
    console.error(err);
    showToast('Terjadi kesalahan saat memverifikasi perangkat', 'error');
  }
}

async function handleLoanReturn() {
  if (!currentLoanDetail) return;
  const receivedBy = (document.getElementById('loanReturnReceivedBy')?.value || '').trim();
  const notes = (document.getElementById('loanReturnNotes')?.value || '').trim();
  const signature = getSignatureDataUrl('loanReturnSignatureCanvas');

  if (!receivedBy) {
    showToast('Nama petugas penerima wajib diisi', 'error');
    return;
  }
  if (!signature) {
    showToast('Tanda tangan digital penerimaan wajib digambar di layar', 'error');
    return;
  }

  try {
    const res = await fetch(`/api/loans/${currentLoanDetail.id}/return`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        return_received_by: receivedBy,
        return_signature: signature,
        return_signature_name: receivedBy,
        return_notes: notes
      })
    });
    const json = await res.json();
    if (json.success) {
      showToast(json.message || 'Pengembalian berhasil dicatat', 'success');
      closeLoanDetailModal();
      refreshDashboardData();
    } else {
      showToast(json.message || 'Gagal mencatat pengembalian', 'error');
    }
  } catch (err) {
    console.error(err);
    showToast('Terjadi kesalahan saat mencatat pengembalian', 'error');
  }
}

setupSignaturePad('loanSignatureCanvas');
setupSignaturePad('loanReturnSignatureCanvas');

// -------------------------------------------------------------
// SPARE PART INVENTORY (STOK SUKU CADANG PERBAIKAN)
// -------------------------------------------------------------

function formatRupiah(value) {
  const number = Number(value || 0);
  return 'Rp ' + number.toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

async function loadSpareParts() {
  try {
    const res = await fetch('/api/spare-parts');
    const json = await res.json();
    if (!json.success) return;

    cachedSpareParts = json.data || [];
    const totalStock = cachedSpareParts.reduce((sum, p) => sum + Number(p.stock || 0), 0);
    const lowCount = cachedSpareParts.filter(p => p.is_low).length;
    const usedCount = cachedSpareParts.reduce((sum, p) => sum + Number(p.total_keluar || 0), 0);

    const setValue = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.textContent = value;
    };
    setValue('statSpareTypes', cachedSpareParts.length);
    setValue('statSpareStock', totalStock);
    setValue('statSpareLow', lowCount);
    setValue('statSpareUsed', usedCount);

    const badge = document.getElementById('badgeSpareLow');
    if (badge) {
      if (lowCount > 0) badge.classList.remove('hidden');
      else badge.classList.add('hidden');
    }

    renderSparePartTable();
  } catch (err) {
    console.error('Error loading spare parts:', err);
  }
}

async function ensureSpareParts() {
  if (cachedSpareParts.length === 0) await loadSpareParts();
}

function renderSparePartTable() {
  const tbody = document.getElementById('sparePartTableBody');
  if (!tbody) return;

  const searchQuery = (document.getElementById('filterSpareSearch')?.value || '').toLowerCase().trim();
  const lowOnly = Boolean(document.getElementById('filterSpareLowOnly')?.checked);

  const filtered = cachedSpareParts.filter(p => {
    if (lowOnly && !p.is_low) return false;
    const haystack = [p.part_code, p.name, p.category, p.location, p.supplier].join(' ').toLowerCase();
    return !searchQuery || haystack.includes(searchQuery);
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" class="py-12 text-center text-slate-400">
          <i data-lucide="package" class="w-8 h-8 mx-auto mb-2 text-slate-300"></i>
          <p class="font-medium text-slate-600">Belum ada data spare part ditemukan</p>
          <p class="text-xs text-slate-400 mt-1">Tambahkan part melalui tombol "Tambah Part" untuk mulai mencatat stok perbaikan.</p>
        </td>
      </tr>
    `;
    refreshIcons();
    return;
  }

  tbody.innerHTML = filtered.map(p => {
    const stockBadge = p.is_low
      ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200 pulse-badge">Menipis</span>'
      : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">Aman</span>';
    const barWidth = Math.min(100, Math.round((Number(p.stock) / Math.max(Number(p.min_stock) * 2, 1)) * 100));
    const barColor = p.is_low ? 'bg-rose-500' : 'bg-emerald-500';
    const lastMove = p.last_movement_at
      ? formatWib(p.last_movement_at, false)
      : '-';

    return `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="py-3 px-4">
          <div class="font-bold text-slate-900 text-xs">${escapeHtml(p.name)}</div>
          <button onclick="copyText('${p.part_code}')" class="copy-btn font-mono text-[11px] text-amber-700 font-bold" title="Salin kode part">
            ${escapeHtml(p.part_code)} <i data-lucide="copy" class="w-3 h-3 text-slate-400"></i>
          </button>
          <div class="text-[10px] text-slate-400 mt-0.5">${formatRupiah(p.unit_price)} / ${escapeHtml(p.unit)}</div>
        </td>
        <td class="py-3 px-4 text-xs text-slate-600">${escapeHtml(p.category || '-')}</td>
        <td class="py-3 px-4 min-w-[140px]">
          <div class="flex items-center gap-2">
            <span class="text-sm font-black ${p.is_low ? 'text-rose-600' : 'text-slate-800'}">${p.stock}</span>
            <span class="text-[11px] text-slate-400">${escapeHtml(p.unit)}</span>
            ${stockBadge}
          </div>
          <div class="w-full bg-slate-100 rounded-full h-1.5 mt-1.5">
            <div class="${barColor} h-1.5 rounded-full" style="width:${barWidth}%"></div>
          </div>
        </td>
        <td class="py-3 px-4 text-xs text-slate-600 text-center font-semibold">${p.min_stock}</td>
        <td class="py-3 px-4">
          <div class="text-xs text-slate-700">${escapeHtml(p.location || '-')}</div>
          <div class="text-[11px] text-slate-400">${escapeHtml(p.supplier || '-')}</div>
        </td>
        <td class="py-3 px-4 text-xs text-slate-500">
          <div>${lastMove}</div>
          <div class="text-[10px] text-emerald-600">Masuk: ${p.total_masuk || 0}</div>
          <div class="text-[10px] text-rose-600">Keluar: ${p.total_keluar || 0}</div>
        </td>
        <td class="py-3 px-4 text-right space-x-1 whitespace-nowrap">
          <button onclick="openSparePartDetailModal(${p.id})" class="px-2 py-1.5 bg-slate-100 hover:bg-slate-800 hover:text-white text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1" title="Riwayat mutasi">
            <i data-lucide="history" class="w-3.5 h-3.5"></i>
          </button>
          <button onclick="openSpareRestockModal(${p.id})" class="px-2 py-1.5 bg-emerald-50 hover:bg-emerald-600 hover:text-white text-emerald-700 border border-emerald-200 text-xs font-semibold rounded-lg inline-flex items-center gap-1" title="Restock">
            <i data-lucide="plus-circle" class="w-3.5 h-3.5"></i>
          </button>
          <button onclick="openSparePartUsageModal(null, ${p.id})" class="px-2 py-1.5 bg-amber-50 hover:bg-amber-600 hover:text-white text-amber-700 border border-amber-200 text-xs font-semibold rounded-lg inline-flex items-center gap-1" title="Gunakan part">
            <i data-lucide="package-minus" class="w-3.5 h-3.5"></i>
          </button>
          <button onclick="openSparePartModal(${p.id})" class="px-2 py-1.5 bg-sky-50 hover:bg-sky-600 hover:text-white text-sky-700 border border-sky-200 text-xs font-semibold rounded-lg inline-flex items-center gap-1" title="Edit part">
            <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
          </button>
        </td>
      </tr>
    `;
  }).join('');

  refreshIcons();
}

async function openSparePartModal(partId = null) {
  await ensureSpareParts();
  const form = document.getElementById('sparePartForm');
  if (form) form.reset();

  const setVal = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
  const title = document.getElementById('sparePartModalTitle');
  const stockInput = document.getElementById('sparePartStock');
  const hint = document.getElementById('spareStockHint');

  if (partId) {
    const part = cachedSpareParts.find(p => p.id === partId);
    if (!part) return;
    if (title) title.textContent = 'Edit Spare Part';
    setVal('sparePartFormId', part.id);
    setVal('sparePartCode', part.part_code);
    setVal('sparePartName', part.name);
    setVal('sparePartCategory', part.category || 'Lainnya');
    setVal('sparePartUnit', part.unit || 'pcs');
    setVal('sparePartPrice', part.unit_price || 0);
    setVal('sparePartMinStock', part.min_stock);
    setVal('sparePartLocation', part.location || '');
    setVal('sparePartSupplier', part.supplier || '');
    setVal('sparePartNotes', part.notes || '');
    if (stockInput) { stockInput.value = part.stock; stockInput.disabled = true; }
    if (hint) hint.textContent = 'Stok dikelola melalui menu Restock / Gunakan Part.';
  } else {
    if (title) title.textContent = 'Tambah Spare Part Baru';
    setVal('sparePartFormId', '');
    setVal('sparePartUnit', 'pcs');
    setVal('sparePartStock', 0);
    setVal('sparePartMinStock', 5);
    setVal('sparePartPrice', 0);
    if (stockInput) stockInput.disabled = false;
    if (hint) hint.textContent = 'Stok awal dicatat sebagai mutasi "Masuk".';
  }

  const modal = document.getElementById('modalSparePartForm');
  if (modal) modal.classList.remove('hidden');
  refreshIcons();
}

function closeSparePartModal() {
  const modal = document.getElementById('modalSparePartForm');
  if (modal) modal.classList.add('hidden');
}

async function handleSaveSparePart(event) {
  event.preventDefault();
  const getVal = (id) => (document.getElementById(id)?.value || '').trim();
  const partId = getVal('sparePartFormId');
  const payload = {
    part_code: getVal('sparePartCode'),
    name: getVal('sparePartName'),
    category: getVal('sparePartCategory'),
    unit: getVal('sparePartUnit') || 'pcs',
    unit_price: getVal('sparePartPrice') || 0,
    min_stock: getVal('sparePartMinStock') || 0,
    location: getVal('sparePartLocation'),
    supplier: getVal('sparePartSupplier'),
    notes: getVal('sparePartNotes'),
    actor_name: currentUser ? (currentUser.name || 'Admin IT') : 'Admin IT'
  };
  if (!partId) payload.stock = getVal('sparePartStock') || 0;

  try {
    await runWithLoading(event.target, async () => {
      const res = await fetch(partId ? `/api/spare-parts/${partId}` : '/api/spare-parts', {
        method: partId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (json.success) {
        showToast(json.message || 'Spare part berhasil disimpan', 'success');
        closeSparePartModal();
        loadSpareParts();
      } else {
        showToast(json.message || 'Gagal menyimpan spare part', 'error');
      }
    });
  } catch (err) {
    console.error(err);
    showToast('Terjadi kesalahan saat menyimpan spare part', 'error');
  }
}

async function openSpareRestockModal(partId = null) {
  await ensureSpareParts();
  const select = document.getElementById('restockPartSelect');
  if (select) {
    select.innerHTML = '<option value="">-- Pilih Spare Part --</option>' +
      cachedSpareParts.map(p => `
        <option value="${p.id}">[${escapeHtml(p.part_code)}] ${escapeHtml(p.name)} &mdash; stok ${p.stock} ${escapeHtml(p.unit)}</option>
      `).join('');
    if (partId) select.value = String(partId);
  }
  const setVal = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
  setVal('restockQuantity', 1);
  setVal('restockSupplier', '');
  setVal('restockNotes', '');
  updateRestockInfo();

  const modal = document.getElementById('modalSpareRestock');
  if (modal) modal.classList.remove('hidden');
  refreshIcons();
}

function closeSpareRestockModal() {
  const modal = document.getElementById('modalSpareRestock');
  if (modal) modal.classList.add('hidden');
}

function updateRestockInfo() {
  const select = document.getElementById('restockPartSelect');
  const info = document.getElementById('restockStockInfo');
  if (!select || !info) return;
  const part = cachedSpareParts.find(p => p.id === parseInt(select.value, 10));
  info.textContent = part
    ? `Stok saat ini: ${part.stock} ${part.unit} (minimum ${part.min_stock})`
    : 'Pilih spare part untuk melihat stok saat ini.';
}

async function handleSpareRestock(event) {
  event.preventDefault();
  const partId = document.getElementById('restockPartSelect')?.value;
  const quantity = document.getElementById('restockQuantity')?.value;
  if (!partId) {
    showToast('Pilih spare part terlebih dahulu', 'error');
    return;
  }
  try {
    await runWithLoading(event.target, async () => {
      const res = await fetch(`/api/spare-parts/${partId}/restock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quantity,
          supplier: document.getElementById('restockSupplier')?.value.trim(),
          notes: document.getElementById('restockNotes')?.value.trim(),
          actor_name: currentUser ? (currentUser.name || 'Admin IT') : 'Admin IT'
        })
      });
      const json = await res.json();
      if (json.success) {
        showToast(json.message || 'Stok berhasil ditambahkan', 'success');
        closeSpareRestockModal();
        loadSpareParts();
      } else {
        showToast(json.message || 'Gagal menambah stok', 'error');
      }
    });
  } catch (err) {
    console.error(err);
    showToast('Terjadi kesalahan saat restock', 'error');
  }
}

async function openSparePartDetailModal(partId) {
  if (!partId) return;
  try {
    const res = await fetch(`/api/spare-parts/${partId}`);
    const json = await res.json();
    if (!json.success) {
      showToast(json.message || 'Gagal memuat detail spare part', 'error');
      return;
    }
    const p = json.data;
    const setText = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };

    setText('spareDetailCode', p.part_code);
    const badge = document.getElementById('spareDetailBadge');
    if (badge) {
      badge.textContent = p.is_low ? 'Stok Menipis' : 'Stok Aman';
      badge.className = 'ml-2 text-[10px] font-bold px-2 py-0.5 rounded-full ' +
        (p.is_low ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800');
    }

    const info = document.getElementById('spareDetailInfo');
    if (info) {
      const fields = [
        ['Nama Part', p.name],
        ['Kategori', p.category],
        ['Stok Saat Ini', `${p.stock} ${p.unit}`],
        ['Stok Minimum', `${p.min_stock} ${p.unit}`],
        ['Harga Satuan', formatRupiah(p.unit_price)],
        ['Lokasi', p.location || '-'],
        ['Supplier', p.supplier || '-'],
        ['Total Masuk', `${p.total_masuk || 0} ${p.unit}`],
        ['Total Keluar', `${p.total_keluar || 0} ${p.unit}`],
        ['Catatan', p.notes || '-']
      ];
      info.innerHTML = fields.map(([label, value]) => `
        <div class="bg-slate-50 rounded-xl border border-slate-200 p-2.5">
          <div class="text-[10px] font-bold text-slate-400 uppercase">${escapeHtml(label)}</div>
          <div class="text-xs font-semibold text-slate-800 mt-0.5 break-words">${escapeHtml(value)}</div>
        </div>
      `).join('');
    }

    const tbody = document.getElementById('spareDetailMovementsBody');
    if (tbody) {
      tbody.innerHTML = (p.movements || []).map(m => `
        <tr>
          <td class="py-2 px-3 whitespace-nowrap text-slate-500">${formatLoanDateTime(m.created_at)}</td>
          <td class="py-2 px-3">
            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${m.type === 'Masuk' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}">${escapeHtml(m.type)}</span>
          </td>
          <td class="py-2 px-3 font-bold text-slate-800">${m.quantity} ${escapeHtml(p.unit)}</td>
          <td class="py-2 px-3 text-slate-600">${m.before_stock} &rarr; ${m.after_stock}</td>
          <td class="py-2 px-3 text-slate-600">
            ${m.linked_ticket ? `<span class="font-mono font-bold text-sky-700">${escapeHtml(m.linked_ticket)}</span><br>` : ''}
            <span class="text-[11px]">${escapeHtml(m.notes || '-')}</span>
            <div class="text-[10px] text-slate-400">${escapeHtml(m.actor_name)}</div>
          </td>
        </tr>
      `).join('') || '<tr><td colspan="5" class="py-4 text-center text-slate-400">Belum ada mutasi stok.</td></tr>';
    }

    const modal = document.getElementById('modalSparePartDetail');
    if (modal) modal.classList.remove('hidden');
    refreshIcons();
  } catch (err) {
    console.error(err);
    showToast('Terjadi kesalahan saat memuat detail spare part', 'error');
  }
}

function closeSparePartDetailModal() {
  const modal = document.getElementById('modalSparePartDetail');
  if (modal) modal.classList.add('hidden');
}

async function openSparePartUsageModal(ticketId = null, partId = null) {
  await ensureSpareParts();

  // Bila dipanggil dari tiket, tiket & perangkat dikunci mengikuti tiket tersebut.
  const lockedTicketId = ticketId ? parseInt(ticketId, 10) : null;
  let lockedTicket = null;
  if (lockedTicketId) {
    if (currentManagingTicket && currentManagingTicket.id === lockedTicketId) {
      lockedTicket = currentManagingTicket;
    } else {
      try {
        const res = await fetch(`/api/tickets/${lockedTicketId}`);
        const json = await res.json();
        if (json.success) lockedTicket = json.data;
      } catch (err) { /* info fallback ke nomor tiket */ }
    }
  }

  if (!lockedTicketId && allTicketsCache.length === 0) await loadTicketsQueue();

  const partSelect = document.getElementById('usagePartSelect');
  if (partSelect) {
    const available = cachedSpareParts.filter(p => Number(p.stock) > 0);
    partSelect.innerHTML = '<option value="">-- Pilih Part Tersedia --</option>' +
      available.map(p => `
        <option value="${p.id}">[${escapeHtml(p.part_code)}] ${escapeHtml(p.name)} &mdash; sisa ${p.stock} ${escapeHtml(p.unit)}</option>
      `).join('');
    if (partId) partSelect.value = String(partId);
  }

  const ticketSelect = document.getElementById('usageTicketSelect');
  if (ticketSelect) {
    if (lockedTicketId) {
      const label = lockedTicket ? `${lockedTicket.ticket_number}` : `Tiket #${lockedTicketId}`;
      ticketSelect.innerHTML = `<option value="${lockedTicketId}">${escapeHtml(label)}</option>`;
      ticketSelect.value = String(lockedTicketId);
      ticketSelect.disabled = true;
    } else {
      ticketSelect.disabled = false;
      ticketSelect.innerHTML = '<option value="">-- Tanpa Tiket --</option>' +
        allTicketsCache.map(t => `
          <option value="${t.id}">${escapeHtml(t.ticket_number)} &mdash; ${escapeHtml(t.asset_name || 'Alat Umum')} (${escapeHtml(t.status)})</option>
        `).join('');
      ticketSelect.value = '';
    }
  }

  const ticketGroup = document.getElementById('usageTicketGroup');
  const assetGroup = document.getElementById('usageAssetGroup');
  if (ticketGroup) ticketGroup.classList.toggle('hidden', Boolean(lockedTicketId));
  if (assetGroup) assetGroup.classList.toggle('hidden', Boolean(lockedTicketId));

  const assetTagInput = document.getElementById('usageAssetTag');
  if (assetTagInput) {
    assetTagInput.value = lockedTicket ? (lockedTicket.asset_tag || '') : '';
    assetTagInput.readOnly = Boolean(lockedTicketId);
  }

  const setVal = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
  setVal('usageQuantity', 1);
  setVal('usageActor', currentUser ? (currentUser.name || '') : '');
  setVal('usageNotes', '');
  updateUsageInfo();

  const info = document.getElementById('usageTicketInfo');
  if (info) {
    if (lockedTicketId) {
      const ticketNumber = lockedTicket ? lockedTicket.ticket_number : `Tiket #${lockedTicketId}`;
      const assetName = lockedTicket ? (lockedTicket.asset_name || 'Alat Umum') : '-';
      const assetTag = lockedTicket ? (lockedTicket.asset_tag || '-') : '-';
      info.classList.remove('hidden');
      info.innerHTML = `
        <div class="flex items-center gap-1.5 font-bold">
          <i data-lucide="lock" class="w-3.5 h-3.5"></i>
          <span>Perangkat terkunci sesuai tiket</span>
        </div>
        <div class="mt-1 font-mono font-bold">${escapeHtml(ticketNumber)}</div>
        <div class="mt-0.5">${escapeHtml(assetName)} ${assetTag !== '-' ? `<span class="font-mono text-[11px]">(${escapeHtml(assetTag)})</span>` : ''}</div>
      `;
    } else {
      info.classList.add('hidden');
      info.innerHTML = '';
    }
  }

  const modal = document.getElementById('modalSpareUsage');
  if (modal) modal.classList.remove('hidden');
  refreshIcons();
}

function closeSparePartUsageModal() {
  const modal = document.getElementById('modalSpareUsage');
  if (modal) modal.classList.add('hidden');
}

function updateUsageInfo() {
  const select = document.getElementById('usagePartSelect');
  const info = document.getElementById('usageStockInfo');
  const qtyInput = document.getElementById('usageQuantity');
  if (!select || !info) return;
  const part = cachedSpareParts.find(p => p.id === parseInt(select.value, 10));
  if (!part) {
    info.textContent = 'Pilih spare part untuk melihat stok tersedia.';
    info.className = 'text-[11px] text-slate-500 mt-1';
    return;
  }
  const qty = parseInt(qtyInput?.value, 10) || 0;
  if (qty > Number(part.stock)) {
    info.textContent = `Stok tidak mencukupi: butuh ${qty}, tersedia ${part.stock} ${part.unit}.`;
    info.className = 'text-[11px] text-rose-600 font-bold mt-1';
  } else {
    info.textContent = `Stok tersedia: ${part.stock} ${part.unit} (minimum ${part.min_stock})`;
    info.className = 'text-[11px] text-emerald-600 font-semibold mt-1';
  }
}

async function handleSparePartUsage(event) {
  event.preventDefault();
  const partId = parseInt(document.getElementById('usagePartSelect')?.value, 10);
  const quantity = parseInt(document.getElementById('usageQuantity')?.value, 10);
  const part = cachedSpareParts.find(p => p.id === partId);
  if (!part) {
    showToast('Pilih spare part terlebih dahulu', 'error');
    return;
  }
  if (!quantity || quantity <= 0) {
    showToast('Jumlah pemakaian harus lebih dari 0', 'error');
    return;
  }
  if (quantity > Number(part.stock)) {
    showToast(`Stok ${part.name} hanya tersisa ${part.stock} ${part.unit}`, 'error');
    return;
  }

  try {
    await runWithLoading(event.target, async () => {
      const res = await fetch('/api/spare-parts/use', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          part_id: partId,
          quantity,
          ticket_id: document.getElementById('usageTicketSelect')?.value || null,
          asset_tag: document.getElementById('usageAssetTag')?.value.trim() || null,
          actor_name: document.getElementById('usageActor')?.value.trim() || 'Teknisi IT',
          notes: document.getElementById('usageNotes')?.value.trim()
        })
      });
      const json = await res.json();
      if (json.success) {
        showToast(json.message || 'Pemakaian spare part berhasil dicatat', 'success');
        closeSparePartUsageModal();
        loadSpareParts();
        loadTicketsQueue();
      } else {
        showToast(json.message || 'Gagal mencatat pemakaian part', 'error');
      }
    });
  } catch (err) {
    console.error(err);
    showToast('Terjadi kesalahan saat mencatat pemakaian part', 'error');
  }
}

// Perbarui info stok saat pilihan part berubah
document.addEventListener('change', (e) => {
  if (e.target && e.target.id === 'restockPartSelect') updateRestockInfo();
  if (e.target && e.target.id === 'usagePartSelect') updateUsageInfo();
});
document.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'usageQuantity') updateUsageInfo();
});
