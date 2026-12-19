const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const QRCode = require('qrcode');
const { query } = require('../db');

// Ensure upload directory exists
const uploadDir = path.join(__dirname, '..', '..', 'public', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Multer storage for ticket attachments
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname);
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, 'ticket-' + uniqueSuffix + ext);
  }
});
const upload = multer({
  storage: storage,
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB limit
});

// Helper: Generate Ticket Number T-IT-YYMMDD-XXX
async function generateTicketNumber() {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const datePrefix = `T-IT-${yy}${mm}${dd}-`;

  const lastTicket = await query(`
    SELECT ticket_number FROM tickets 
    WHERE ticket_number LIKE $1 
    ORDER BY id DESC LIMIT 1
  `, [`${datePrefix}%`]);

  let seq = 1;
  if (lastTicket.rows.length > 0 && lastTicket.rows[0].ticket_number) {
    const parts = lastTicket.rows[0].ticket_number.split('-');
    const lastSeq = parseInt(parts[parts.length - 1], 10);
    if (!isNaN(lastSeq)) {
      seq = lastSeq + 1;
    }
  }
  return `${datePrefix}${String(seq).padStart(3, '0')}`;
}

// Helper: Generate Loan Number P-IT-YYMMDD-XXX
async function generateLoanNumber() {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const datePrefix = `P-IT-${yy}${mm}${dd}-`;

  const lastLoan = await query(`
    SELECT loan_number FROM asset_loans
    WHERE loan_number LIKE $1
    ORDER BY id DESC LIMIT 1
  `, [`${datePrefix}%`]);

  let seq = 1;
  if (lastLoan.rows.length > 0 && lastLoan.rows[0].loan_number) {
    const parts = lastLoan.rows[0].loan_number.split('-');
    const lastSeq = parseInt(parts[parts.length - 1], 10);
    if (!isNaN(lastSeq)) {
      seq = lastSeq + 1;
    }
  }
  return `${datePrefix}${String(seq).padStart(3, '0')}`;
}

// Helper: Generate Spare Part Code SP-YYMMDD-XXX
async function generatePartCode() {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const datePrefix = `SP-${yy}${mm}${dd}-`;

  const lastPart = await query(`
    SELECT part_code FROM spare_parts
    WHERE part_code LIKE $1
    ORDER BY id DESC LIMIT 1
  `, [`${datePrefix}%`]);

  let seq = 1;
  if (lastPart.rows.length > 0 && lastPart.rows[0].part_code) {
    const parts = lastPart.rows[0].part_code.split('-');
    const lastSeq = parseInt(parts[parts.length - 1], 10);
    if (!isNaN(lastSeq)) seq = lastSeq + 1;
  }
  return `${datePrefix}${String(seq).padStart(3, '0')}`;
}

// Helper: Tanggal WIB (Asia/Jakarta) YYYY-MM-DD, tidak mengikuti UTC
function dateWib(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const get = (type) => parts.find(p => p.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// Helper: Real-time System Notification
async function createNotification(type, title, message, linkUrl = null) {
  try {
    await query(`
      INSERT INTO notifications (type, title, message, link_url)
      VALUES ($1, $2, $3, $4)
    `, [type, title, message, linkUrl]);
  } catch (e) {
    console.error('Failed to create notification:', e);
  }
}

// -------------------------------------------------------------
// AUTH ENDPOINTS
// -------------------------------------------------------------
router.post('/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ success: false, message: 'Username dan password wajib diisi' });
    }

    const userRes = await query('SELECT id, username, name, role FROM users WHERE username = $1 AND password = $2', [username, password]);
    if (userRes.rows.length === 0) {
      return res.status(401).json({ success: false, message: 'Username atau password salah' });
    }

    const user = userRes.rows[0];
    const token = Buffer.from(JSON.stringify({ id: user.id, username: user.username, role: user.role, ts: Date.now() })).toString('base64');

    res.json({
      success: true,
      message: 'Login berhasil',
      token,
      user
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get('/auth/me', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ success: false, message: 'Tidak terotentikasi' });
  try {
    const token = authHeader.replace('Bearer ', '');
    const decoded = JSON.parse(Buffer.from(token, 'base64').toString('utf8'));
    const userRes = await query('SELECT id, username, name, role FROM users WHERE id = $1', [decoded.id]);
    if (userRes.rows.length === 0) return res.status(401).json({ success: false, message: 'User tidak ditemukan' });
    res.json({ success: true, user: userRes.rows[0] });
  } catch (err) {
    res.status(401).json({ success: false, message: 'Token tidak valid' });
  }
});

// -------------------------------------------------------------
// DEPARTMENTS / UNITS MANAGEMENT
// -------------------------------------------------------------
router.get('/departments', async (req, res) => {
  try {
    const deptRes = await query('SELECT * FROM departments ORDER BY name ASC');
    res.json({ success: true, data: deptRes.rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/departments', async (req, res) => {
  try {
    const { name, code, description } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Nama unit/departemen wajib diisi' });
    }

    const existing = await query('SELECT id FROM departments WHERE name ILIKE $1', [name.trim()]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ success: false, message: `Unit '${name}' sudah terdaftar` });
    }

    const insertRes = await query(`
      INSERT INTO departments (name, code, description)
      VALUES ($1, $2, $3)
      RETURNING *
    `, [name.trim(), code ? code.trim().toUpperCase() : null, description ? description.trim() : null]);

    res.status(201).json({ success: true, message: `Unit '${name}' berhasil ditambahkan`, data: insertRes.rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.delete('/departments/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const existing = await query('SELECT * FROM departments WHERE id = $1', [id]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Unit tidak ditemukan' });
    }

    await query('DELETE FROM departments WHERE id = $1', [id]);
    res.json({ success: true, message: `Unit '${existing.rows[0].name}' berhasil dihapus` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// ASSET MANAGEMENT (Inventory)
// -------------------------------------------------------------
// GET /api/assets - List all assets
router.get('/assets', async (req, res) => {
  try {
    const { search, category, status, department } = req.query;
    let sql = 'SELECT * FROM assets WHERE 1=1';
    const params = [];

    if (search) {
      params.push(`%${search}%`);
      const pIdx = params.length;
      sql += ` AND (asset_tag ILIKE $${pIdx} OR name ILIKE $${pIdx} OR location ILIKE $${pIdx} OR specifications ILIKE $${pIdx})`;
    }
    if (category) {
      params.push(category);
      sql += ` AND category = $${params.length}`;
    }
    if (status) {
      params.push(status);
      sql += ` AND status = $${params.length}`;
    }
    if (department) {
      const rawDept = department.trim();
      const pIdx = params.length + 1;
      params.push(`%${rawDept}%`);
      const keywords = rawDept.split(/[\/\&,\s]+/).map(w => w.trim()).filter(w => w.length > 2);
      const orClauses = [`department ILIKE $${pIdx}`, `$${pIdx} ILIKE ('%' || department || '%')`];
      keywords.forEach(kw => {
        params.push(`%${kw}%`);
        orClauses.push(`department ILIKE $${params.length}`);
      });
      sql += ` AND (${orClauses.join(' OR ')})`;
    }

    sql += ' ORDER BY id DESC';
    const assets = await query(sql, params);
    res.json({ success: true, data: assets.rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/assets/by-tag/:tag - Quick lookup for QR scan or report form
router.get('/assets/by-tag/:tag', async (req, res) => {
  try {
    const tag = req.params.tag.trim();
    const isNum = !isNaN(tag);
    const assetRes = await query(
      'SELECT * FROM assets WHERE asset_tag ILIKE $1 OR id = $2',
      [tag, isNum ? parseInt(tag, 10) : -1]
    );

    if (assetRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: `Aset dengan kode '${tag}' tidak ditemukan` });
    }
    res.json({ success: true, data: assetRes.rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Helper: Generate Unique Asset Tag (e.g. PRN-001, LPT-001, PC-001, AST-001)
async function generateAssetTag(category) {
  let prefix = 'AST';
  const cat = (category || '').toLowerCase();
  if (cat.includes('print')) prefix = 'PRN';
  else if (cat.includes('laptop')) prefix = 'LPT';
  else if (cat.includes('pc') || cat.includes('desktop')) prefix = 'PC';
  else if (cat.includes('net') || cat.includes('switch') || cat.includes('router')) prefix = 'NET';
  else if (cat.includes('server')) prefix = 'SRV';

  // Find existing tags with this prefix
  const pattern = `${prefix}-%`;
  const lastRes = await query(`
    SELECT asset_tag FROM assets 
    WHERE asset_tag ILIKE $1 
    ORDER BY id DESC LIMIT 1
  `, [pattern]);

  let nextSeq = 1;
  if (lastRes.rows.length > 0 && lastRes.rows[0].asset_tag) {
    const parts = lastRes.rows[0].asset_tag.split('-');
    const lastNum = parseInt(parts[parts.length - 1], 10);
    if (!isNaN(lastNum)) {
      nextSeq = lastNum + 1;
    }
  }

  // Double check uniqueness
  let finalTag = `${prefix}-${String(nextSeq).padStart(3, '0')}`;
  let exists = await query('SELECT id FROM assets WHERE asset_tag ILIKE $1', [finalTag]);
  while (exists.rows.length > 0) {
    nextSeq++;
    finalTag = `${prefix}-${String(nextSeq).padStart(3, '0')}`;
    exists = await query('SELECT id FROM assets WHERE asset_tag ILIKE $1', [finalTag]);
  }

  return finalTag;
}

// GET /api/assets/generate-tag - Generate unique Asset ID automatically
router.get('/assets/generate-tag', async (req, res) => {
  try {
    const { category } = req.query;
    const assetTag = await generateAssetTag(category);
    res.json({ success: true, asset_tag: assetTag });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/assets/:id - Asset Detail + Full Repair/Maintenance History (F2.3 Scan for History)
router.get('/assets/:id', async (req, res) => {
  try {
    const assetId = parseInt(req.params.id, 10);
    if (isNaN(assetId)) {
      return res.status(404).json({ success: false, message: 'ID aset tidak valid' });
    }
    const assetRes = await query('SELECT * FROM assets WHERE id = $1', [assetId]);
    if (assetRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Aset tidak ditemukan' });
    }
    const asset = assetRes.rows[0];

    const ticketsRes = await query(`
      SELECT id, ticket_number, reporter_name, department, issue_description, priority, status, 
             ticket_type, technician_notes, assigned_to, arrived_at, response_time_minutes, 
             work_time_minutes, resolution_time_minutes, created_at, resolved_at
      FROM tickets 
      WHERE asset_id = $1 
      ORDER BY id DESC
    `, [asset.id]);

    const schedulesRes = await query(`
      SELECT * FROM maintenance_schedules WHERE asset_id = $1
    `, [asset.id]);

    res.json({
      success: true,
      data: {
        ...asset,
        tickets: ticketsRes.rows,
        schedules: schedulesRes.rows
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/assets/:id/qr - Generate QR Code Data URL (F2.2)
router.get('/assets/:id/qr', async (req, res) => {
  try {
    const assetId = parseInt(req.params.id, 10);
    const assetRes = await query('SELECT id, asset_tag, name, category, department FROM assets WHERE id = $1', [assetId]);
    if (assetRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Aset tidak ditemukan' });
    }
    const asset = assetRes.rows[0];

    // Priority 1: process.env.PUBLIC_URL or process.env.BASE_URL (e.g. http://203.145.63.194 or https://203.145.63.194)
    // Priority 2: X-Forwarded headers (from Nginx reverse proxy)
    // Priority 3: req.protocol and req.get('host')
    let baseUrl = process.env.PUBLIC_URL || process.env.BASE_URL;
    if (!baseUrl || !baseUrl.trim()) {
      const forwardedProto = req.headers['x-forwarded-proto'];
      const forwardedHost = req.headers['x-forwarded-host'];
      const protocol = forwardedProto || req.protocol || 'http';
      const host = forwardedHost || req.get('host');
      baseUrl = `${protocol}://${host}`;
    }
    baseUrl = baseUrl.trim().replace(/\/+$/, '');
    const reportUrl = `${baseUrl}/?action=report&asset_id=${encodeURIComponent(asset.asset_tag)}`;

    const qrDataUrl = await QRCode.toDataURL(reportUrl, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 280,
      color: {
        dark: '#0f172a',
        light: '#ffffff'
      }
    });

    res.json({
      success: true,
      asset,
      reportUrl,
      qrDataUrl
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/assets/bundle-qr - Batch QR & Barcode generation for bundle printing
router.post('/assets/bundle-qr', async (req, res) => {
  try {
    const { ids, department, category, status } = req.body;
    let queryStr = "SELECT id, asset_tag, name, category, department, location, specifications, status FROM assets WHERE 1=1";
    const params = [];

    if (Array.isArray(ids) && ids.length > 0) {
      const numericIds = ids.map(x => parseInt(x, 10)).filter(x => !isNaN(x));
      if (numericIds.length > 0) {
        params.push(numericIds);
        queryStr += ` AND id = ANY($${params.length})`;
      }
    } else {
      queryStr += " AND status != 'Scrap'";
      if (department && department !== 'all') {
        params.push(department);
        queryStr += ` AND department = $${params.length}`;
      }
      if (category && category !== 'all') {
        params.push(category);
        queryStr += ` AND category = $${params.length}`;
      }
      if (status && status !== 'all') {
        params.push(status);
        queryStr += ` AND status = $${params.length}`;
      }
    }
    queryStr += ' ORDER BY id ASC';

    const assetsRes = await query(queryStr, params);
    const assets = assetsRes.rows;

    let baseUrl = process.env.PUBLIC_URL || process.env.BASE_URL;
    if (!baseUrl || !baseUrl.trim()) {
      const forwardedProto = req.headers['x-forwarded-proto'];
      const forwardedHost = req.headers['x-forwarded-host'];
      const protocol = forwardedProto || req.protocol || 'http';
      const host = forwardedHost || req.get('host');
      baseUrl = `${protocol}://${host}`;
    }
    baseUrl = baseUrl.trim().replace(/\/+$/, '');

    const bundleData = await Promise.all(assets.map(async (asset) => {
      const reportUrl = `${baseUrl}/?action=report&asset_id=${encodeURIComponent(asset.asset_tag)}`;
      const qrDataUrl = await QRCode.toDataURL(reportUrl, {
        errorCorrectionLevel: 'M',
        margin: 1,
        width: 180,
        color: {
          dark: '#0f172a',
          light: '#ffffff'
        }
      });
      return {
        ...asset,
        reportUrl,
        qrDataUrl
      };
    }));

    res.json({ success: true, count: bundleData.length, data: bundleData });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/assets - Create Asset (F2.1)
router.post('/assets', async (req, res) => {
  try {
    let { asset_tag, name, category, department, location, purchase_date, status, specifications, notes } = req.body;

    if (!name || !category || !department || !location) {
      return res.status(400).json({ success: false, message: 'Nama Perangkat, Kategori, Departemen, dan Lokasi wajib diisi' });
    }

    // Auto-generate if empty or requested
    if (!asset_tag || !asset_tag.trim() || asset_tag.trim().toUpperCase() === 'AUTO') {
      asset_tag = await generateAssetTag(category);
    } else {
      asset_tag = asset_tag.trim().toUpperCase();
      const existing = await query('SELECT id FROM assets WHERE asset_tag ILIKE $1', [asset_tag]);
      if (existing.rows.length > 0) {
        return res.status(400).json({ success: false, message: `Kode Tag '${asset_tag}' sudah terdaftar, silakan gunakan kode lain atau generate otomatis.` });
      }
    }

    const insertRes = await query(`
      INSERT INTO assets (asset_tag, name, category, department, location, purchase_date, status, specifications, notes)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *
    `, [
      asset_tag,
      name.trim(),
      category.trim(),
      department.trim(),
      location.trim(),
      purchase_date || null,
      status || 'Aktif',
      specifications || null,
      notes || null
    ]);

    res.status(201).json({ success: true, message: `Aset ${asset_tag} berhasil didaftarkan`, data: insertRes.rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/assets/:id - Update Asset
router.put('/assets/:id', async (req, res) => {
  try {
    const assetId = parseInt(req.params.id, 10);
    const { name, category, department, location, purchase_date, status, specifications, notes } = req.body;

    const currentRes = await query('SELECT * FROM assets WHERE id = $1', [assetId]);
    if (currentRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Aset tidak ditemukan' });
    }
    const current = currentRes.rows[0];

    const updatedRes = await query(`
      UPDATE assets SET
        name = $1,
        category = $2,
        department = $3,
        location = $4,
        purchase_date = $5,
        status = $6,
        specifications = $7,
        notes = $8,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $9
      RETURNING *
    `, [
      name || current.name,
      category || current.category,
      department || current.department,
      location || current.location,
      purchase_date !== undefined ? purchase_date : current.purchase_date,
      status || current.status,
      specifications !== undefined ? specifications : current.specifications,
      notes !== undefined ? notes : current.notes,
      assetId
    ]);

    res.json({ success: true, message: 'Data aset berhasil diperbarui', data: updatedRes.rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/assets/:id - Delete Asset
router.delete('/assets/:id', async (req, res) => {
  try {
    const assetId = parseInt(req.params.id, 10);
    const currentRes = await query('SELECT * FROM assets WHERE id = $1', [assetId]);
    if (currentRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Aset tidak ditemukan' });
    }

    await query('DELETE FROM assets WHERE id = $1', [assetId]);
    res.json({ success: true, message: `Aset ${currentRes.rows[0].asset_tag} berhasil dihapus` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// HELPDESK & TICKETING SYSTEM
// -------------------------------------------------------------

// POST /api/tickets - Public Report Portal via Barcode/Manual (F1.1 & F1.2)
router.post('/tickets', upload.single('photo'), async (req, res) => {
  try {
    const { asset_id, reporter_name, department, issue_description, priority } = req.body;

    if (!reporter_name || !department || !issue_description) {
      return res.status(400).json({
        success: false,
        message: 'Nama Pelapor, Departemen, dan Deskripsi Kendala wajib diisi'
      });
    }

    let asset = null;
    if (asset_id) {
      const isNum = !isNaN(asset_id);
      const aRes = await query(
        'SELECT * FROM assets WHERE id = $1 OR asset_tag ILIKE $2',
        [isNum ? parseInt(asset_id, 10) : -1, String(asset_id).trim()]
      );
      if (aRes.rows.length > 0) asset = aRes.rows[0];
    }

    const ticketNumber = await generateTicketNumber();
    const photoUrl = req.file ? `/uploads/${req.file.filename}` : null;

    const insertTicketRes = await query(`
      INSERT INTO tickets (
        ticket_number, asset_id, asset_tag, asset_name, 
        reporter_name, department, issue_description, 
        priority, status, ticket_type, photo_url
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Open', 'Incident', $9)
      RETURNING *
    `, [
      ticketNumber,
      asset ? asset.id : null,
      asset ? asset.asset_tag : 'N/A',
      asset ? asset.name : 'Perangkat Umum',
      reporter_name.trim(),
      department.trim(),
      issue_description.trim(),
      priority || 'Medium',
      photoUrl
    ]);

    const newTicket = insertTicketRes.rows[0];

    // If asset was reported with an issue, update asset status to 'Rusak' if it was 'Aktif'
    if (asset && asset.status === 'Aktif') {
      await query("UPDATE assets SET status = 'Rusak', updated_at = CURRENT_TIMESTAMP WHERE id = $1", [asset.id]);
    }

    // Add initial log
    await query(`
      INSERT INTO ticket_logs (ticket_id, action, actor_name, notes)
      VALUES ($1, 'Ticket Created', $2, 'Tiket baru dibuka melalui portal pelaporan.')
    `, [newTicket.id, reporter_name]);

    // Create notification for IT team
    await createNotification(
      'ticket_new',
      `Tiket Baru [${ticketNumber}]`,
      `Keluhan ${priority || 'Medium'}: ${issue_description.substring(0, 70)}... oleh ${reporter_name} (${department})`,
      `/dashboard?ticket=${ticketNumber}`
    );

    res.status(201).json({
      success: true,
      message: 'Laporan kendala berhasil dikirim',
      ticket_number: ticketNumber,
      data: newTicket
    });
  } catch (err) {
    console.error('Error creating ticket:', err);
    res.status(500).json({ success: false, message: 'Gagal membuat tiket: ' + err.message });
  }
});

// GET /api/tickets/track/:ticketNumber - Guest Tracking (F1.3)
router.get('/tickets/track/:ticketNumber', async (req, res) => {
  try {
    const ticketNumber = req.params.ticketNumber.trim().toUpperCase();
    const tRes = await query(`
      SELECT t.*, a.category as asset_category, a.location as asset_location
      FROM tickets t
      LEFT JOIN assets a ON t.asset_id = a.id
      WHERE UPPER(t.ticket_number) = $1
    `, [ticketNumber]);

    if (tRes.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: `Nomor tiket '${ticketNumber}' tidak ditemukan di sistem.`
      });
    }
    const ticket = tRes.rows[0];

    const logsRes = await query('SELECT * FROM ticket_logs WHERE ticket_id = $1 ORDER BY id ASC', [ticket.id]);

    res.json({
      success: true,
      data: {
        ...ticket,
        logs: logsRes.rows
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/tickets - Internal IT Ticket Queue (F1.4)
router.get('/tickets', async (req, res) => {
  try {
    const { status, priority, search, asset_id } = req.query;
    let sql = `
      SELECT t.*, a.location as asset_location, a.category as asset_category 
      FROM tickets t 
      LEFT JOIN assets a ON t.asset_id = a.id 
      WHERE 1=1
    `;
    const params = [];

    if (status && status !== 'All') {
      params.push(status);
      sql += ` AND t.status = $${params.length}`;
    }
    if (priority && priority !== 'All') {
      params.push(priority);
      sql += ` AND t.priority = $${params.length}`;
    }
    if (asset_id) {
      params.push(asset_id);
      sql += ` AND t.asset_id = $${params.length}`;
    }
    if (search) {
      params.push(`%${search}%`);
      const pIdx = params.length;
      sql += ` AND (t.ticket_number ILIKE $${pIdx} OR t.reporter_name ILIKE $${pIdx} OR t.issue_description ILIKE $${pIdx} OR t.asset_name ILIKE $${pIdx})`;
    }

    sql += " ORDER BY CASE t.status WHEN 'Open' THEN 1 WHEN 'In Progress' THEN 2 WHEN 'Resolved' THEN 3 ELSE 4 END, t.id DESC";
    const ticketsRes = await query(sql, params);
    res.json({ success: true, data: ticketsRes.rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/tickets/:id - Ticket Details for IT
router.get('/tickets/:id', async (req, res) => {
  try {
    const ticketId = parseInt(req.params.id, 10);
    const tRes = await query(`
      SELECT t.*, a.location as asset_location, a.category as asset_category, a.specifications as asset_specifications
      FROM tickets t 
      LEFT JOIN assets a ON t.asset_id = a.id 
      WHERE t.id = $1
    `, [ticketId]);

    if (tRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Tiket tidak ditemukan' });
    }
    const ticket = tRes.rows[0];

    const logsRes = await query('SELECT * FROM ticket_logs WHERE ticket_id = $1 ORDER BY id ASC', [ticket.id]);
    res.json({ success: true, data: { ...ticket, logs: logsRes.rows } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/tickets/:id/scan-arrival - Teknisi Scan Barcode saat Tiba di Lokasi
router.post('/tickets/:id/scan-arrival', async (req, res) => {
  try {
    const ticketId = parseInt(req.params.id, 10);
    const { asset_tag, technician_name } = req.body;

    const tRes = await query('SELECT * FROM tickets WHERE id = $1', [ticketId]);
    if (tRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Tiket tidak ditemukan' });
    }
    const ticket = tRes.rows[0];

    // Validate scanned asset_tag matches the ticket's asset
    const scannedTag = (asset_tag || '').trim().toUpperCase();
    const ticketTag = (ticket.asset_tag || '').trim().toUpperCase();

    if (ticketTag && ticketTag !== 'N/A' && scannedTag !== ticketTag) {
      return res.status(400).json({
        success: false,
        message: `Barcode yang dipindai (${scannedTag}) tidak sesuai dengan perangkat tiket ini (${ticketTag}). Pastikan Anda berada di depan fisik alat yang benar!`
      });
    }

    const now = new Date();
    const createdAtMs = new Date(ticket.created_at).getTime();
    const arrivedAtMs = now.getTime();
    const responseTimeMinutes = Math.max(1, Math.round((arrivedAtMs - createdAtMs) / (1000 * 60)));
    const tech = technician_name || 'Teknisi IT';

    const updateRes = await query(`
      UPDATE tickets SET
        arrived_at = CURRENT_TIMESTAMP,
        response_time_minutes = $1,
        status = 'In Progress',
        assigned_to = COALESCE(assigned_to, $2),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $3
      RETURNING *
    `, [responseTimeMinutes, tech, ticketId]);

    // Insert audit log
    await query(`
      INSERT INTO ticket_logs (ticket_id, action, actor_name, notes)
      VALUES ($1, 'Teknisi Tiba di Lokasi (Scan Barcode Terverifikasi)', $2, $3)
    `, [ticketId, tech, `Teknisi tiba dan berhasil memverifikasi fisik barcode alat ${scannedTag}. Waktu tanggap kedatangan: ${responseTimeMinutes} menit.`]);

    // Notification
    await createNotification(
      'ticket_arrived',
      `Teknisi Tiba di Lokasi [${ticket.ticket_number}]`,
      `Teknisi ${tech} telah tiba dan memverifikasi fisik ${ticket.asset_name || ticket.asset_tag} (${responseTimeMinutes} menit).`,
      `/dashboard?ticket=${ticket.ticket_number}`
    );

    res.json({
      success: true,
      message: `Scan barcode berhasil! Teknisi tercatat tiba di lokasi. Waktu tanggap: ${responseTimeMinutes} menit.`,
      data: updateRes.rows[0]
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/tickets/scan-technician - Barcode Scan Serbaguna Teknisi (Cari Tiket / Catat Kedatangan Otomatis)
router.post('/tickets/scan-technician', async (req, res) => {
  try {
    const { barcode, technician_name } = req.body;
    if (!barcode) {
      return res.status(400).json({ success: false, message: 'Kode barcode tidak boleh kosong' });
    }

    const cleanCode = barcode.trim();
    const tech = technician_name || 'Teknisi IT';

    // 1. Check if barcode is a ticket number (e.g. T-IT-...)
    let ticketRes = await query(`
      SELECT t.*, a.location AS asset_location, a.category AS asset_category
      FROM tickets t
      LEFT JOIN assets a ON t.asset_id = a.id
      WHERE t.ticket_number ILIKE $1
    `, [cleanCode]);

    // 2. If not found by ticket number, search active ticket by asset_tag
    if (ticketRes.rows.length === 0) {
      ticketRes = await query(`
        SELECT t.*, a.location AS asset_location, a.category AS asset_category
        FROM tickets t
        LEFT JOIN assets a ON t.asset_id = a.id
        WHERE t.asset_tag ILIKE $1 AND t.status IN ('Open', 'In Progress')
        ORDER BY t.id DESC
        LIMIT 1
      `, [cleanCode]);
    }

    // 3. If still no active ticket found, check if asset exists in DB
    if (ticketRes.rows.length === 0) {
      const assetRes = await query('SELECT * FROM assets WHERE asset_tag ILIKE $1', [cleanCode]);
      if (assetRes.rows.length > 0) {
        return res.json({
          success: true,
          has_ticket: false,
          asset: assetRes.rows[0],
          message: `Perangkat [${cleanCode}] terdaftar, namun tidak ada tiket keluhan yang sedang aktif (Status alat: ${assetRes.rows[0].status}).`
        });
      }

      return res.status(404).json({
        success: false,
        message: `Barcode '${cleanCode}' tidak cocok dengan tiket maupun aset terdaftar.`
      });
    }

    const ticket = ticketRes.rows[0];

    // Auto record arrival if not recorded yet and ticket is Open
    let autoArrived = false;
    let responseTimeMinutes = ticket.response_time_minutes;

    if (!ticket.arrived_at && ticket.status !== 'Resolved' && ticket.status !== 'Closed') {
      const now = new Date();
      const createdAtMs = new Date(ticket.created_at).getTime();
      const arrivedAtMs = now.getTime();
      responseTimeMinutes = Math.max(1, Math.round((arrivedAtMs - createdAtMs) / (1000 * 60)));

      const updateRes = await query(`
        UPDATE tickets SET
          arrived_at = CURRENT_TIMESTAMP,
          response_time_minutes = $1,
          status = 'In Progress',
          assigned_to = COALESCE(assigned_to, $2),
          updated_at = CURRENT_TIMESTAMP
        WHERE id = $3
        RETURNING *
      `, [responseTimeMinutes, tech, ticket.id]);

      await query(`
        INSERT INTO ticket_logs (ticket_id, action, actor_name, notes)
        VALUES ($1, 'Teknisi Tiba di Lokasi (Scan Barcode Terverifikasi)', $2, $3)
      `, [ticket.id, tech, `Teknisi ${tech} memindai fisik barcode [${ticket.asset_tag}] dan tercatat tiba di lokasi. Waktu tanggap: ${responseTimeMinutes} menit.`]);

      // Notification
      await createNotification(
        'ticket_arrived',
        `Teknisi Tiba di Lokasi [${ticket.ticket_number}]`,
        `Teknisi ${tech} memindai fisik ${ticket.asset_name || ticket.asset_tag} (${responseTimeMinutes} menit).`,
        `/dashboard?ticket=${ticket.ticket_number}`
      );

      ticket.arrived_at = updateRes.rows[0].arrived_at;
      ticket.response_time_minutes = responseTimeMinutes;
      ticket.status = 'In Progress';
      ticket.assigned_to = updateRes.rows[0].assigned_to;
      autoArrived = true;
    }

    res.json({
      success: true,
      has_ticket: true,
      auto_arrived: autoArrived,
      response_time_minutes: responseTimeMinutes,
      message: autoArrived 
        ? `Scan Berhasil! Kedatangan teknisi tercatat pada tiket ${ticket.ticket_number} (Waktu Tanggap: ${responseTimeMinutes} menit).`
        : `Tiket ${ticket.ticket_number} untuk alat [${ticket.asset_tag}] ditemukan.`,
      ticket
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/tickets/:id/scan-resolve - Teknisi Scan Barcode saat Pekerjaan Selesai
router.post('/tickets/:id/scan-resolve', async (req, res) => {
  try {
    const ticketId = parseInt(req.params.id, 10);
    const { asset_tag, technician_notes, technician_name } = req.body;

    const tRes = await query('SELECT * FROM tickets WHERE id = $1', [ticketId]);
    if (tRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Tiket tidak ditemukan' });
    }
    const ticket = tRes.rows[0];

    // Validate scanned asset_tag matches the ticket's asset
    const scannedTag = (asset_tag || '').trim().toUpperCase();
    const ticketTag = (ticket.asset_tag || '').trim().toUpperCase();

    if (ticketTag && ticketTag !== 'N/A' && scannedTag !== ticketTag) {
      return res.status(400).json({
        success: false,
        message: `Barcode yang dipindai (${scannedTag}) tidak sesuai dengan perangkat tiket ini (${ticketTag})!`
      });
    }

    const now = new Date();
    const createdAtMs = new Date(ticket.created_at).getTime();
    const resolvedAtMs = now.getTime();
    const resolutionTimeMinutes = Math.max(1, Math.round((resolvedAtMs - createdAtMs) / (1000 * 60)));

    let workTimeMinutes = resolutionTimeMinutes;
    if (ticket.arrived_at) {
      const arrivedAtMs = new Date(ticket.arrived_at).getTime();
      workTimeMinutes = Math.max(1, Math.round((resolvedAtMs - arrivedAtMs) / (1000 * 60)));
    }

    const tech = technician_name || ticket.assigned_to || 'Teknisi IT';
    const notes = technician_notes || ticket.technician_notes || 'Perbaikan selesai diverifikasi melalui scan barcode alat.';

    const updatedRes = await query(`
      UPDATE tickets SET
        status = 'Resolved',
        resolved_at = CURRENT_TIMESTAMP,
        work_time_minutes = $1,
        resolution_time_minutes = $2,
        technician_notes = $3,
        assigned_to = COALESCE(assigned_to, $4),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $5
      RETURNING *
    `, [workTimeMinutes, resolutionTimeMinutes, notes, tech, ticketId]);

    // Restore asset status to 'Aktif'
    if (ticket.asset_id) {
      await query("UPDATE assets SET status = 'Aktif', updated_at = CURRENT_TIMESTAMP WHERE id = $1", [ticket.asset_id]);
    }

    // Log action
    await query(`
      INSERT INTO ticket_logs (ticket_id, action, actor_name, notes)
      VALUES ($1, 'Pekerjaan Selesai (Scan Barcode Terverifikasi)', $2, $3)
    `, [ticketId, tech, `Teknisi menyelesaikan perbaikan dengan scan verifikasi barcode ${scannedTag}. Durasi pengerjaan: ${workTimeMinutes} menit. Total SLA: ${resolutionTimeMinutes} menit.`]);

    // Notification
    await createNotification(
      'ticket_resolved',
      `Perbaikan Selesai [${ticket.ticket_number}]`,
      `Perbaikan untuk ${ticket.asset_name || ticket.asset_tag} selesai oleh ${tech}. Waktu kerja: ${workTimeMinutes} mnt (Total SLA: ${resolutionTimeMinutes} mnt).`,
      `/dashboard?ticket=${ticket.ticket_number}`
    );

    res.json({
      success: true,
      message: `Perbaikan selesai! Waktu kerja: ${workTimeMinutes} menit | Total SLA: ${resolutionTimeMinutes} menit. Status alat kembali Aktif.`,
      data: updatedRes.rows[0]
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/tickets/:id/status - Update Status & Resolution Notes (F1.4)
router.put('/tickets/:id/status', async (req, res) => {
  try {
    const ticketId = parseInt(req.params.id, 10);
    const { status, technician_notes, assigned_to, actor_name } = req.body;

    const tRes = await query('SELECT * FROM tickets WHERE id = $1', [ticketId]);
    if (tRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Tiket tidak ditemukan' });
    }
    const ticket = tRes.rows[0];

    const validStatuses = ['Open', 'In Progress', 'Resolved', 'Closed'];
    if (status && !validStatuses.includes(status)) {
      return res.status(400).json({ success: false, message: 'Status tidak valid' });
    }

    const newStatus = status || ticket.status;
    const newNotes = technician_notes !== undefined ? technician_notes : ticket.technician_notes;
    const newAssigned = assigned_to !== undefined ? assigned_to : ticket.assigned_to;

    let resolvedAt = ticket.resolved_at;
    let workTimeMinutes = ticket.work_time_minutes;
    let resolutionTimeMinutes = ticket.resolution_time_minutes;

    if ((newStatus === 'Resolved' || newStatus === 'Closed') && !ticket.resolved_at) {
      const now = new Date();
      resolvedAt = now;
      const createdAtMs = new Date(ticket.created_at).getTime();
      const resolvedAtMs = now.getTime();

      resolutionTimeMinutes = Math.max(1, Math.round((resolvedAtMs - createdAtMs) / (1000 * 60)));

      if (ticket.arrived_at) {
        const arrivedAtMs = new Date(ticket.arrived_at).getTime();
        workTimeMinutes = Math.max(1, Math.round((resolvedAtMs - arrivedAtMs) / (1000 * 60)));
      } else {
        workTimeMinutes = resolutionTimeMinutes;
      }
    }

    const updatedRes = await query(`
      UPDATE tickets SET 
        status = $1,
        technician_notes = $2,
        assigned_to = $3,
        resolved_at = $4,
        work_time_minutes = $5,
        resolution_time_minutes = $6,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $7
      RETURNING *
    `, [newStatus, newNotes, newAssigned, resolvedAt, workTimeMinutes, resolutionTimeMinutes, ticketId]);

    // If ticket is resolved/closed and linked to an asset, return asset status to 'Aktif'
    if ((newStatus === 'Resolved' || newStatus === 'Closed') && ticket.asset_id) {
      await query("UPDATE assets SET status = 'Aktif', updated_at = CURRENT_TIMESTAMP WHERE id = $1", [ticket.asset_id]);
    }

    // Log activity
    const actor = actor_name || 'Teknisi IT';
    let actionLog = `Status diubah dari ${ticket.status} ke ${newStatus}`;
    if (technician_notes && technician_notes !== ticket.technician_notes) {
      actionLog += ' dengan pembaruan catatan teknis.';
    }

    await query(`
      INSERT INTO ticket_logs (ticket_id, action, actor_name, notes)
      VALUES ($1, $2, $3, $4)
    `, [ticketId, actionLog, actor, technician_notes || '']);

    if (newStatus === 'Resolved' || newStatus === 'Closed') {
      await createNotification(
        'ticket_resolved',
        `Tiket ${newStatus} [${ticket.ticket_number}]`,
        `Tiket untuk ${ticket.asset_name || ticket.asset_tag || 'alat'} ditandai ${newStatus} oleh ${actor}.`,
        `/dashboard?ticket=${ticket.ticket_number}`
      );
    }

    res.json({ success: true, message: 'Status tiket berhasil diperbarui', data: updatedRes.rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// PREVENTIVE MAINTENANCE
// -------------------------------------------------------------

// GET /api/maintenance - List schedules
router.get('/maintenance', async (req, res) => {
  try {
    const schedulesRes = await query(`
      SELECT m.*, a.name as asset_name, a.asset_tag, a.category, a.location, a.department
      FROM maintenance_schedules m
      JOIN assets a ON m.asset_id = a.id
      ORDER BY m.next_due_date ASC
    `);
    res.json({ success: true, data: schedulesRes.rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/maintenance - Create Schedule (F3.1)
router.post('/maintenance', async (req, res) => {
  try {
    const { title, asset_id, frequency_days, description, next_due_date } = req.body;
    if (!title || !asset_id || !next_due_date) {
      return res.status(400).json({ success: false, message: 'Judul, Aset, dan Jadwal Berikutnya wajib diisi' });
    }

    const assetRes = await query('SELECT id, name FROM assets WHERE id = $1', [parseInt(asset_id, 10)]);
    if (assetRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Aset tidak ditemukan' });
    }

    await query(`
      INSERT INTO maintenance_schedules (title, asset_id, frequency_days, description, next_due_date)
      VALUES ($1, $2, $3, $4, $5)
    `, [
      title.trim(),
      parseInt(asset_id, 10),
      parseInt(frequency_days, 10) || 30,
      description || null,
      next_due_date
    ]);

    res.status(201).json({ success: true, message: 'Jadwal preventive maintenance berhasil dibuat' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/maintenance/:id
router.delete('/maintenance/:id', async (req, res) => {
  try {
    const mId = parseInt(req.params.id, 10);
    await query('DELETE FROM maintenance_schedules WHERE id = $1', [mId]);
    res.json({ success: true, message: 'Jadwal maintenance berhasil dihapus' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/maintenance/run-check - Auto-Ticket Generation (F3.2)
router.post('/maintenance/run-check', async (req, res) => {
  try {
    const today = dateWib();

    const dueSchedules = await query(`
      SELECT m.*, a.name as asset_name, a.asset_tag, a.department, a.location
      FROM maintenance_schedules m
      JOIN assets a ON m.asset_id = a.id
      WHERE m.is_active = 1 AND m.next_due_date <= $1
    `, [today]);

    let generatedCount = 0;
    const createdTickets = [];

    for (const item of dueSchedules.rows) {
      const existing = await query(`
        SELECT id FROM tickets 
        WHERE asset_id = $1 AND ticket_type = 'Maintenance' AND status IN ('Open', 'In Progress')
      `, [item.asset_id]);

      if (existing.rows.length === 0) {
        const ticketNumber = await generateTicketNumber();
        await query(`
          INSERT INTO tickets (
            ticket_number, asset_id, asset_tag, asset_name, 
            reporter_name, department, issue_description, 
            priority, status, ticket_type
          ) VALUES ($1, $2, $3, $4, 'Sistem Otomatis (Preventive Maintenance)', $5, $6, 'Medium', 'Open', 'Maintenance')
        `, [
          ticketNumber,
          item.asset_id,
          item.asset_tag,
          item.asset_name,
          item.department,
          `[Auto Maintenance] ${item.title}: ${item.description || 'Pemeriksaan rutin sesuai jadwal.'}`
        ]);

        const nextDate = new Date();
        nextDate.setDate(nextDate.getDate() + item.frequency_days);
        const nextDueStr = dateWib(nextDate);

        await query(`
          UPDATE maintenance_schedules 
          SET last_run_date = $1, next_due_date = $2 
          WHERE id = $3
        `, [today, nextDueStr, item.id]);

        generatedCount++;
        createdTickets.push({ ticket_number: ticketNumber, asset_name: item.asset_name, title: item.title });
      }
    }

    res.json({
      success: true,
      message: `Pemeriksaan selesai. Berhasil membuat ${generatedCount} tiket maintenance otomatis.`,
      count: generatedCount,
      tickets: createdTickets
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// DASHBOARD & ANALYTICS STATS
// -------------------------------------------------------------
router.get('/stats', async (req, res) => {
  try {
    const totalAssets = (await query('SELECT COUNT(*) as count FROM assets')).rows[0].count;
    const activeAssets = (await query("SELECT COUNT(*) as count FROM assets WHERE status = 'Aktif'")).rows[0].count;
    const brokenAssets = (await query("SELECT COUNT(*) as count FROM assets WHERE status = 'Rusak'")).rows[0].count;

    const totalTickets = (await query('SELECT COUNT(*) as count FROM tickets')).rows[0].count;
    const openTickets = (await query("SELECT COUNT(*) as count FROM tickets WHERE status = 'Open'")).rows[0].count;
    const inProgressTickets = (await query("SELECT COUNT(*) as count FROM tickets WHERE status = 'In Progress'")).rows[0].count;
    const resolvedTickets = (await query("SELECT COUNT(*) as count FROM tickets WHERE status IN ('Resolved', 'Closed')")).rows[0].count;

    const today = dateWib();
    const dueMaintenance = (await query('SELECT COUNT(*) as count FROM maintenance_schedules WHERE is_active = 1 AND next_due_date <= $1', [today])).rows[0].count;

    const recentTickets = (await query(`
      SELECT t.*, a.location as asset_location 
      FROM tickets t 
      LEFT JOIN assets a ON t.asset_id = a.id 
      ORDER BY t.id DESC LIMIT 5
    `)).rows;

    const avgResponse = Math.round((await query('SELECT AVG(response_time_minutes) as avg FROM tickets WHERE response_time_minutes IS NOT NULL')).rows[0].avg || 0);
    const avgResolution = Math.round((await query('SELECT AVG(resolution_time_minutes) as avg FROM tickets WHERE resolution_time_minutes IS NOT NULL')).rows[0].avg || 0);

    res.json({
      success: true,
      data: {
        assets: {
          total: parseInt(totalAssets, 10),
          active: parseInt(activeAssets, 10),
          broken: parseInt(brokenAssets, 10)
        },
        tickets: {
          total: parseInt(totalTickets, 10),
          open: parseInt(openTickets, 10),
          inProgress: parseInt(inProgressTickets, 10),
          resolved: parseInt(resolvedTickets, 10)
        },
        sla: {
          avgResponseMinutes: avgResponse,
          avgResolutionMinutes: avgResolution
        },
        dueMaintenance: parseInt(dueMaintenance, 10),
        recentTickets
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// EXECUTIVE ANALYTICS & KPI REPORTING (F3.1)
// -------------------------------------------------------------
router.get('/analytics/executive', async (req, res) => {
  try {
    const { timeframe = '30days', department = 'all' } = req.query;

    let dateFilter = '1=1';
    const params = [];

    if (timeframe === '7days') {
      dateFilter = "t.created_at >= NOW() - INTERVAL '7 days'";
    } else if (timeframe === '30days') {
      dateFilter = "t.created_at >= NOW() - INTERVAL '30 days'";
    } else if (timeframe === 'thisMonth') {
      dateFilter = "t.created_at >= DATE_TRUNC('month', CURRENT_DATE)";
    } else if (timeframe === 'lastMonth') {
      dateFilter = "t.created_at >= DATE_TRUNC('month', CURRENT_DATE - INTERVAL '1 month') AND t.created_at < DATE_TRUNC('month', CURRENT_DATE)";
    } else if (timeframe === 'thisYear') {
      dateFilter = "t.created_at >= DATE_TRUNC('year', CURRENT_DATE)";
    }

    let deptFilter = '1=1';
    if (department && department !== 'all') {
      params.push(department);
      deptFilter = `t.department = $${params.length}`;
    }

    const whereTickets = `${dateFilter} AND ${deptFilter}`;

    // 1. Executive Summary & KPIs
    const summaryRes = await query(`
      SELECT 
        COUNT(*) as total_tickets,
        COUNT(CASE WHEN t.status = 'Open' THEN 1 END) as open_tickets,
        COUNT(CASE WHEN t.status = 'In Progress' THEN 1 END) as progress_tickets,
        COUNT(CASE WHEN t.status IN ('Resolved', 'Closed') THEN 1 END) as resolved_tickets,
        COUNT(CASE WHEN t.ticket_type = 'Maintenance' THEN 1 END) as maintenance_tickets,
        COUNT(CASE WHEN t.priority = 'Critical' THEN 1 END) as critical_tickets,
        ROUND(AVG(CASE WHEN t.status IN ('Resolved', 'Closed') AND t.resolution_time_minutes IS NOT NULL THEN t.resolution_time_minutes END)) as avg_resolution_time,
        ROUND(AVG(CASE WHEN t.response_time_minutes IS NOT NULL THEN t.response_time_minutes END)) as avg_response_time,
        ROUND(AVG(CASE WHEN t.work_time_minutes IS NOT NULL THEN t.work_time_minutes END)) as avg_work_time,
        COUNT(CASE 
          WHEN t.status IN ('Resolved', 'Closed') AND t.resolution_time_minutes IS NOT NULL AND (
            (t.priority = 'Critical' AND t.resolution_time_minutes <= 60) OR
            (t.priority = 'High' AND t.resolution_time_minutes <= 120) OR
            (t.priority = 'Medium' AND t.resolution_time_minutes <= 240) OR
            (t.priority = 'Low' AND t.resolution_time_minutes <= 480) OR
            (t.priority IS NULL AND t.resolution_time_minutes <= 240)
          ) THEN 1 
        END) as sla_met_count
      FROM tickets t
      WHERE ${whereTickets}
    `, params);

    const summaryRow = summaryRes.rows[0] || {};
    const totalTickets = parseInt(summaryRow.total_tickets || 0, 10);
    const resolvedTickets = parseInt(summaryRow.resolved_tickets || 0, 10);
    const slaMetCount = parseInt(summaryRow.sla_met_count || 0, 10);
    const slaComplianceRate = resolvedTickets > 0 ? Math.round((slaMetCount / resolvedTickets) * 100) : 100;
    const resolutionRate = totalTickets > 0 ? Math.round((resolvedTickets / totalTickets) * 100) : 100;

    // Asset Summary Stats
    const assetSummaryRes = await query(`
      SELECT 
        COUNT(*) as total_assets,
        COUNT(CASE WHEN status = 'Aktif' THEN 1 END) as active_assets,
        COUNT(CASE WHEN status = 'Rusak' THEN 1 END) as damaged_assets,
        COUNT(CASE WHEN status = 'Maintenance' THEN 1 END) as maintenance_assets,
        COUNT(CASE WHEN status = 'Scrap' THEN 1 END) as scrap_assets
      FROM assets
      ${department && department !== 'all' ? `WHERE department = '${department.replace(/'/g, "''")}'` : ''}
    `);
    const assetRow = assetSummaryRes.rows[0] || {};
    const totalAssets = parseInt(assetRow.total_assets || 0, 10);
    const activeAssets = parseInt(assetRow.active_assets || 0, 10);
    const assetReadinessRate = totalAssets > 0 ? Math.round((activeAssets / totalAssets) * 100) : 100;

    // 2. Department Breakdown (Top 7 units)
    const deptBreakdownRes = await query(`
      SELECT 
        t.department,
        COUNT(*) as count,
        COUNT(CASE WHEN t.status IN ('Resolved', 'Closed') THEN 1 END) as resolved_count,
        ROUND(AVG(CASE WHEN t.resolution_time_minutes IS NOT NULL THEN t.resolution_time_minutes END)) as avg_resolution_time
      FROM tickets t
      WHERE ${whereTickets}
      GROUP BY t.department
      ORDER BY count DESC
      LIMIT 7
    `, params);

    // 3. Category Breakdown
    const categoryBreakdownRes = await query(`
      SELECT 
        COALESCE(a.category, 'Lainnya') as category,
        COUNT(t.id) as count
      FROM tickets t
      LEFT JOIN assets a ON t.asset_id = a.id
      WHERE ${whereTickets}
      GROUP BY COALESCE(a.category, 'Lainnya')
      ORDER BY count DESC
    `, params);

    // 4. Priority Breakdown
    const priorityBreakdownRes = await query(`
      SELECT 
        t.priority,
        COUNT(*) as count
      FROM tickets t
      WHERE ${whereTickets}
      GROUP BY t.priority
      ORDER BY CASE 
        WHEN t.priority = 'Critical' THEN 1
        WHEN t.priority = 'High' THEN 2
        WHEN t.priority = 'Medium' THEN 3
        ELSE 4
      END
    `, params);

    // 5. Top Problematic Assets (Aset paling sering rusak berulang kali)
    const problematicAssetsRes = await query(`
      SELECT 
        a.id,
        a.asset_tag,
        a.name,
        a.category,
        a.department,
        a.location,
        a.status as current_status,
        COUNT(t.id) as incident_count,
        COALESCE(SUM(t.resolution_time_minutes), 0) as total_downtime_minutes,
        MAX(t.created_at) as last_incident_date
      FROM assets a
      JOIN tickets t ON t.asset_id = a.id
      WHERE ${whereTickets}
      GROUP BY a.id, a.asset_tag, a.name, a.category, a.department, a.location, a.status
      ORDER BY incident_count DESC, total_downtime_minutes DESC
      LIMIT 8
    `, params);

    const problematicAssets = problematicAssetsRes.rows.map(item => {
      const count = parseInt(item.incident_count, 10);
      let recommendation = 'Kondisi Terpantau (Cukup Servis)';
      let badgeColor = 'emerald';
      if (count >= 4 || item.current_status === 'Scrap') {
        recommendation = 'Rekomendasi Afkir / Penggantian Baru (Disposal)';
        badgeColor = 'rose';
      } else if (count >= 2 || item.current_status === 'Rusak') {
        recommendation = 'Perlu Overhaul / Upgrade Komponen';
        badgeColor = 'amber';
      }
      return {
        ...item,
        incident_count: count,
        total_downtime_minutes: parseInt(item.total_downtime_minutes, 10),
        recommendation,
        badgeColor
      };
    });

    // 6. Technician Performance & SLA Leaderboard
    const techPerformanceRes = await query(`
      SELECT 
        COALESCE(t.assigned_to, 'Belum Ditugaskan') as technician_name,
        COUNT(*) as total_handled,
        COUNT(CASE WHEN t.status IN ('Resolved', 'Closed') THEN 1 END) as resolved_count,
        ROUND(AVG(CASE WHEN t.response_time_minutes IS NOT NULL THEN t.response_time_minutes END)) as avg_response_time,
        ROUND(AVG(CASE WHEN t.work_time_minutes IS NOT NULL THEN t.work_time_minutes END)) as avg_work_time,
        ROUND(AVG(CASE WHEN t.resolution_time_minutes IS NOT NULL THEN t.resolution_time_minutes END)) as avg_resolution_time,
        COUNT(CASE 
          WHEN t.status IN ('Resolved', 'Closed') AND t.resolution_time_minutes IS NOT NULL AND (
            (t.priority = 'Critical' AND t.resolution_time_minutes <= 60) OR
            (t.priority = 'High' AND t.resolution_time_minutes <= 120) OR
            (t.priority = 'Medium' AND t.resolution_time_minutes <= 240) OR
            (t.priority = 'Low' AND t.resolution_time_minutes <= 480) OR
            (t.priority IS NULL AND t.resolution_time_minutes <= 240)
          ) THEN 1 
        END) as sla_met_count
      FROM tickets t
      WHERE ${whereTickets} AND t.assigned_to IS NOT NULL AND t.assigned_to != ''
      GROUP BY t.assigned_to
      ORDER BY resolved_count DESC
    `, params);

    const technicianPerformance = techPerformanceRes.rows.map(item => {
      const resolved = parseInt(item.resolved_count, 10);
      const slaMet = parseInt(item.sla_met_count, 10);
      const compliance = resolved > 0 ? Math.round((slaMet / resolved) * 100) : 100;
      return {
        ...item,
        total_handled: parseInt(item.total_handled, 10),
        resolved_count: resolved,
        sla_met_count: slaMet,
        sla_compliance_rate: compliance
      };
    });

    // 7. Daily / Trend data for chart (last 14-30 points)
    const trendRes = await query(`
      SELECT 
        TO_CHAR(t.created_at, 'YYYY-MM-DD') as date_str,
        TO_CHAR(t.created_at, 'DD/MM') as label,
        COUNT(*) as created_count,
        COUNT(CASE WHEN t.status IN ('Resolved', 'Closed') THEN 1 END) as resolved_count
      FROM tickets t
      WHERE ${whereTickets}
      GROUP BY TO_CHAR(t.created_at, 'YYYY-MM-DD'), TO_CHAR(t.created_at, 'DD/MM')
      ORDER BY date_str ASC
      LIMIT 30
    `, params);

    res.json({
      success: true,
      data: {
        timeframe,
        department,
        summary: {
          total_tickets: totalTickets,
          open_tickets: parseInt(summaryRow.open_tickets || 0, 10),
          progress_tickets: parseInt(summaryRow.progress_tickets || 0, 10),
          resolved_tickets: resolvedTickets,
          maintenance_tickets: parseInt(summaryRow.maintenance_tickets || 0, 10),
          critical_tickets: parseInt(summaryRow.critical_tickets || 0, 10),
          avg_resolution_time: parseInt(summaryRow.avg_resolution_time || 0, 10),
          avg_response_time: parseInt(summaryRow.avg_response_time || 0, 10),
          avg_work_time: parseInt(summaryRow.avg_work_time || 0, 10),
          sla_compliance_rate: slaComplianceRate,
          resolution_rate: resolutionRate,
          total_assets: totalAssets,
          active_assets: activeAssets,
          damaged_assets: parseInt(assetRow.damaged_assets || 0, 10),
          scrap_assets: parseInt(assetRow.scrap_assets || 0, 10),
          asset_readiness_rate: assetReadinessRate
        },
        department_stats: deptBreakdownRes.rows,
        category_stats: categoryBreakdownRes.rows,
        priority_stats: priorityBreakdownRes.rows,
        problematic_assets: problematicAssets,
        technician_performance: technicianPerformance,
        daily_trend: trendRes.rows
      }
    });
  } catch (err) {
    console.error('Error fetching executive analytics:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/analytics/export-csv - Export Executive Analytics Summary Report
router.get('/analytics/export-csv', async (req, res) => {
  try {
    const { timeframe = '30days' } = req.query;

    let dateFilter = "created_at >= NOW() - INTERVAL '30 days'";
    if (timeframe === '7days') dateFilter = "created_at >= NOW() - INTERVAL '7 days'";
    else if (timeframe === 'thisMonth') dateFilter = "created_at >= DATE_TRUNC('month', CURRENT_DATE)";
    else if (timeframe === 'lastMonth') dateFilter = "created_at >= DATE_TRUNC('month', CURRENT_DATE - INTERVAL '1 month') AND created_at < DATE_TRUNC('month', CURRENT_DATE)";
    else if (timeframe === 'thisYear') dateFilter = "created_at >= DATE_TRUNC('year', CURRENT_DATE)";
    else if (timeframe === 'all') dateFilter = "1=1";

    const ticketsRes = await query(`
      SELECT 
        t.ticket_number, t.created_at, t.resolved_at,
        t.response_time_minutes, t.work_time_minutes, t.resolution_time_minutes,
        t.asset_tag, t.asset_name, t.department, t.priority, t.status,
        t.assigned_to, t.issue_description, t.technician_notes
      FROM tickets t
      WHERE ${dateFilter}
      ORDER BY t.id DESC
    `);

    const headers = [
      'Nomor Tiket',
      'Waktu Lapor',
      'Waktu Selesai',
      'Waktu Tanggap (Menit)',
      'Waktu Pengerjaan (Menit)',
      'Total Durasi Penanganan (Menit)',
      'Tag Aset',
      'Nama Perangkat',
      'Unit / Departemen',
      'Prioritas',
      'Status',
      'Teknisi Penanggung Jawab',
      'Deskripsi Kendala',
      'Catatan Solusi Teknisi'
    ];

    const escapeCsv = (val) => {
      if (val === null || val === undefined) return '""';
      let str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    let csvContent = '\uFEFF'; // UTF-8 BOM
    csvContent += 'LAPORAN EKSEKUTIF KINERJA LAYANAN IT & SLA\n';
    csvContent += `Periode: ${timeframe}\n`;
    csvContent += `Tanggal Cetak: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}\n\n`;
    csvContent += headers.map(h => `"${h}"`).join(',') + '\n';

    ticketsRes.rows.forEach(t => {
      const row = [
        t.ticket_number,
        t.created_at ? new Date(t.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '-',
        t.resolved_at ? new Date(t.resolved_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '-',
        t.response_time_minutes || 0,
        t.work_time_minutes || 0,
        t.resolution_time_minutes || 0,
        t.asset_tag || '-',
        t.asset_name || '-',
        t.department || '-',
        t.priority || '-',
        t.status || '-',
        t.assigned_to || '-',
        t.issue_description || '-',
        t.technician_notes || '-'
      ];
      csvContent += row.map(escapeCsv).join(',') + '\n';
    });

    const filename = `Laporan_Eksekutif_ITSM_${timeframe}_${dateWib()}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(csvContent);
  } catch (err) {
    console.error('Export analytics error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// EXPORT & REPORTING
// -------------------------------------------------------------
router.get('/reports/tickets/export-csv', async (req, res) => {
  try {
    const ticketsRes = await query(`
      SELECT t.ticket_number, t.created_at, t.arrived_at, t.resolved_at,
             t.response_time_minutes, t.work_time_minutes, t.resolution_time_minutes,
             t.asset_tag, t.asset_name, t.reporter_name, t.department, 
             t.priority, t.status, t.ticket_type,
             t.issue_description, t.technician_notes, t.assigned_to
      FROM tickets t
      ORDER BY t.id DESC
    `);
    const tickets = ticketsRes.rows;

    const headers = [
      'Nomor Tiket', 
      'Keluhan Terbit (Created At)', 
      'Teknisi Datang (Scan Barcode)', 
      'Selesai Penanganan (Resolved At)', 
      'Waktu Tanggap / Response Time (Menit)', 
      'Durasi Perbaikan / Work Time (Menit)', 
      'Total Penanganan / Resolution Time (Menit)', 
      'Tag Aset', 
      'Nama Perangkat', 
      'Pelapor', 
      'Departemen', 
      'Urgensi', 
      'Status', 
      'Tipe', 
      'Kendala', 
      'Catatan Teknisi', 
      'Petugas'
    ];

    const rows = tickets.map(t => [
      `"${t.ticket_number || ''}"`,
      `"${t.created_at ? new Date(t.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : ''}"`,
      `"${t.arrived_at ? new Date(t.arrived_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : 'Belum Scan'}"`,
      `"${t.resolved_at ? new Date(t.resolved_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : 'Belum Selesai'}"`,
      `"${t.response_time_minutes !== null && t.response_time_minutes !== undefined ? t.response_time_minutes : ''}"`,
      `"${t.work_time_minutes !== null && t.work_time_minutes !== undefined ? t.work_time_minutes : ''}"`,
      `"${t.resolution_time_minutes !== null && t.resolution_time_minutes !== undefined ? t.resolution_time_minutes : ''}"`,
      `"${t.asset_tag || ''}"`,
      `"${(t.asset_name || '').replace(/"/g, '""')}"`,
      `"${(t.reporter_name || '').replace(/"/g, '""')}"`,
      `"${(t.department || '').replace(/"/g, '""')}"`,
      `"${t.priority || ''}"`,
      `"${t.status || ''}"`,
      `"${t.ticket_type || ''}"`,
      `"${(t.issue_description || '').replace(/"/g, '""')}"`,
      `"${(t.technician_notes || '').replace(/"/g, '""')}"`,
      `"${(t.assigned_to || '').replace(/"/g, '""')}"`
    ].join(','));

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Laporan-SLA-Penanganan-Tiket-${Date.now()}.csv"`);
    res.send(csvContent);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get('/reports/assets/export-csv', async (req, res) => {
  try {
    const assetsRes = await query('SELECT * FROM assets ORDER BY id ASC');
    const assets = assetsRes.rows;

    const headers = ['Tag Aset', 'Nama Perangkat', 'Kategori', 'Departemen', 'Lokasi', 'Tgl Beli', 'Status', 'Spesifikasi'];
    const rows = assets.map(a => [
      `"${a.asset_tag || ''}"`,
      `"${(a.name || '').replace(/"/g, '""')}"`,
      `"${a.category || ''}"`,
      `"${a.department || ''}"`,
      `"${(a.location || '').replace(/"/g, '""')}"`,
      `"${a.purchase_date || ''}"`,
      `"${a.status || ''}"`,
      `"${(a.specifications || '').replace(/"/g, '""')}"`
    ].join(','));

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Data-Aset-ITSM-${Date.now()}.csv"`);
    res.send(csvContent);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// NOTIFICATIONS
// -------------------------------------------------------------

// GET /api/notifications - Get recent notifications & unread count
router.get('/notifications', async (req, res) => {
  try {
    const listRes = await query('SELECT * FROM notifications ORDER BY id DESC LIMIT 50');
    const unreadRes = await query('SELECT COUNT(*) as count FROM notifications WHERE is_read = false');
    res.json({
      success: true,
      unread_count: parseInt(unreadRes.rows[0].count, 10),
      data: listRes.rows
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/notifications/read-all - Mark all notifications as read
router.put('/notifications/read-all', async (req, res) => {
  try {
    await query('UPDATE notifications SET is_read = true WHERE is_read = false');
    res.json({ success: true, message: 'Semua notifikasi ditandai sudah dibaca' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/notifications/:id/read - Mark single notification as read
router.put('/notifications/:id/read', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    await query('UPDATE notifications SET is_read = true WHERE id = $1', [id]);
    res.json({ success: true, message: 'Notifikasi ditandai dibaca' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// ASSET DISPOSAL / AFKIR & PEMUSNAHAN BARANG RUSAK
// -------------------------------------------------------------

// Helper to generate BAP number: BAP-IT-YYMMDD-XXX
async function generateBAPNumber() {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const prefix = `BAP-IT-${yy}${mm}${dd}-`;

  const lastBAP = await query(`
    SELECT bap_number FROM asset_disposals 
    WHERE bap_number LIKE $1 
    ORDER BY id DESC LIMIT 1
  `, [`${prefix}%`]);

  let seq = 1;
  if (lastBAP.rows.length > 0 && lastBAP.rows[0].bap_number) {
    const parts = lastBAP.rows[0].bap_number.split('-');
    const lastSeq = parseInt(parts[parts.length - 1], 10);
    if (!isNaN(lastSeq)) seq = lastSeq + 1;
  }
  return `${prefix}${String(seq).padStart(3, '0')}`;
}

// GET /api/disposals - List all disposals
router.get('/disposals', async (req, res) => {
  try {
    const result = await query(`
      SELECT d.*, 
        COALESCE(d.total_items, (SELECT COUNT(*) FROM asset_disposal_items i WHERE i.disposal_id = d.id), 1) as item_count,
        (SELECT COUNT(*) FROM asset_disposal_items i WHERE i.disposal_id = d.id AND i.is_verified_destroyed = true) as verified_item_count,
        (SELECT COUNT(*) FROM asset_disposal_logs l WHERE l.disposal_id = d.id) as log_count
      FROM asset_disposals d
      ORDER BY d.id DESC
    `);
    res.json({ success: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/disposals/:id - Get disposal details with items and logs
router.get('/disposals/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const dispRes = await query('SELECT * FROM asset_disposals WHERE id = $1', [id]);
    if (dispRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Data Berita Acara tidak ditemukan' });
    }
    const disposal = dispRes.rows[0];

    const itemsRes = await query('SELECT * FROM asset_disposal_items WHERE disposal_id = $1 ORDER BY id ASC', [id]);
    const logsRes = await query('SELECT * FROM asset_disposal_logs WHERE disposal_id = $1 ORDER BY id ASC', [id]);

    res.json({
      success: true,
      data: {
        ...disposal,
        items: itemsRes.rows,
        logs: logsRes.rows
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/disposals - Create new disposal proposal (Supports Single or Bundle)
router.post('/disposals', upload.single('photo'), async (req, res) => {
  try {
    const {
      asset_id,
      bundle_title,
      department,
      reason,
      damage_level = 'Total Loss',
      disposal_method = 'Pemusnahan Fisik',
      proposed_by = 'Teknisi IT',
      notes = ''
    } = req.body;

    let items = req.body.items;
    if (typeof items === 'string') {
      try { items = JSON.parse(items); } catch (e) { items = null; }
    }

    let photo_url = req.body.photo_url || null;
    if (req.file) {
      photo_url = '/uploads/' + req.file.filename;
    }

    if (!reason) {
      return res.status(400).json({ success: false, message: 'Alasan pemusnahan wajib diisi' });
    }

    const bapNumber = await generateBAPNumber();

    // Check if this is a Bundle of multiple items
    if (Array.isArray(items) && items.length > 0) {
      const assetIds = items.map(i => parseInt(i.asset_id, 10)).filter(id => !isNaN(id));
      if (assetIds.length === 0) {
        return res.status(400).json({ success: false, message: 'Minimal harus ada 1 aset yang dipilih dalam bundle' });
      }

      const assetsRes = await query('SELECT * FROM assets WHERE id = ANY($1)', [assetIds]);
      const assetsMap = new Map();
      assetsRes.rows.forEach(a => assetsMap.set(a.id, a));

      const firstAsset = assetsMap.get(assetIds[0]) || { name: 'Perangkat IT', asset_tag: 'AST', department: '-' };
      const totalCount = assetIds.length;
      const bTitle = bundle_title || `Bundle Pemusnahan (${totalCount} Barang IT)`;
      const dispDept = department || firstAsset.department || 'Berbagai Unit';

      const dispTag = totalCount > 1 ? `BUNDLE (${totalCount} Aset)` : firstAsset.asset_tag;
      const dispName = totalCount > 1 ? `${firstAsset.name} (+${totalCount - 1} item lainnya)` : firstAsset.name;

      const insertRes = await query(`
        INSERT INTO asset_disposals (
          bap_number, asset_id, asset_tag, asset_name, department, 
          reason, damage_level, disposal_method, status, proposed_by, 
          photo_url, notes, bundle_title, total_items
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Diajukan', $9, $10, $11, $12, $13)
        RETURNING *
      `, [
        bapNumber,
        firstAsset.id,
        dispTag,
        dispName,
        dispDept,
        reason,
        damage_level,
        disposal_method,
        proposed_by,
        photo_url,
        notes,
        bTitle,
        totalCount
      ]);
      const newDisposal = insertRes.rows[0];

      // Insert all bundle items and update their asset status to 'Rusak'
      const itemTags = [];
      for (const itm of items) {
        const a = assetsMap.get(parseInt(itm.asset_id, 10));
        if (a) {
          itemTags.push(a.asset_tag);
          await query(`
            INSERT INTO asset_disposal_items (
              disposal_id, asset_id, asset_tag, asset_name, department, category, damage_level, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          `, [
            newDisposal.id,
            a.id,
            a.asset_tag,
            a.name,
            a.department || dispDept,
            a.category || '-',
            itm.damage_level || damage_level,
            itm.notes || ''
          ]);

          // Set asset status to 'Rusak'
          await query("UPDATE assets SET status = 'Rusak', updated_at = CURRENT_TIMESTAMP WHERE id = $1", [a.id]);
        }
      }

      // Insert audit log
      await query(`
        INSERT INTO asset_disposal_logs (disposal_id, action, actor_name, notes)
        VALUES ($1, 'Pengajuan Bundle Pemusnahan (Draft BAP)', $2, $3)
      `, [
        newDisposal.id,
        proposed_by,
        `Dibuat bundle ${totalCount} barang: [${itemTags.join(', ')}]. Alasan: ${reason} (Metode: ${disposal_method})`
      ]);

      // System Notification
      await createNotification(
        'disposal_proposed',
        `Usulan Bundle Pemusnahan [${bapNumber}]`,
        `Pengajuan pemusnahan bundle ${totalCount} aset IT (${bTitle}) oleh ${proposed_by}. Menunggu persetujuan manajemen.`,
        `/dashboard?tab=disposal&bap=${bapNumber}`
      );

      return res.status(201).json({
        success: true,
        message: `Bundle pemusnahan ${totalCount} barang berhasil dibuat dengan nomor ${bapNumber}`,
        data: newDisposal
      });
    }

    // Single item fallback
    if (!asset_id) {
      return res.status(400).json({ success: false, message: 'Pilih perangkat yang akan dimusnahkan' });
    }

    const assetRes = await query('SELECT * FROM assets WHERE id = $1', [asset_id]);
    if (assetRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Aset tidak ditemukan' });
    }
    const asset = assetRes.rows[0];

    const insertRes = await query(`
      INSERT INTO asset_disposals (
        bap_number, asset_id, asset_tag, asset_name, department, 
        reason, damage_level, disposal_method, status, proposed_by, 
        photo_url, notes, bundle_title, total_items
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Diajukan', $9, $10, $11, $12, 1)
      RETURNING *
    `, [
      bapNumber,
      asset.id,
      asset.asset_tag,
      asset.name,
      asset.department || '-',
      reason,
      damage_level,
      disposal_method,
      proposed_by,
      photo_url,
      notes,
      `Pemusnahan ${asset.name}`
    ]);
    const newDisposal = insertRes.rows[0];

    // Insert item
    await query(`
      INSERT INTO asset_disposal_items (
        disposal_id, asset_id, asset_tag, asset_name, department, category, damage_level, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `, [
      newDisposal.id,
      asset.id,
      asset.asset_tag,
      asset.name,
      asset.department || '-',
      asset.category || '-',
      damage_level,
      notes
    ]);

    // Mark asset status as 'Rusak'
    await query("UPDATE assets SET status = 'Rusak', updated_at = CURRENT_TIMESTAMP WHERE id = $1", [asset.id]);

    // Insert initial audit log
    await query(`
      INSERT INTO asset_disposal_logs (disposal_id, action, actor_name, notes)
      VALUES ($1, 'Pengajuan Pemusnahan (Draft BAP)', $2, $3)
    `, [
      newDisposal.id,
      proposed_by,
      `Diajukan untuk afkir/pemusnahan karena: ${reason} (Kerusakan: ${damage_level}, Metode: ${disposal_method})`
    ]);

    // System Notification
    await createNotification(
      'disposal_proposed',
      `Usulan Pemusnahan Barang [${bapNumber}]`,
      `Pengajuan afkir aset "${asset.name}" (${asset.asset_tag}) oleh ${proposed_by}. Menunggu persetujuan manajemen.`,
      `/dashboard?tab=disposal&bap=${bapNumber}`
    );

    res.status(201).json({
      success: true,
      message: `Usulan pemusnahan berhasil dibuat dengan nomor ${bapNumber}`,
      data: newDisposal
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/disposals/:id/scan-verify - Barcode Scan verification for each item in bundle
router.post('/disposals/:id/scan-verify', async (req, res) => {
  try {
    const disposalId = parseInt(req.params.id, 10);
    const { scanned_tag, actor_name = 'Teknisi IT' } = req.body;

    if (!scanned_tag) {
      return res.status(400).json({ success: false, message: 'Tag barcode wajib diisi' });
    }

    const cleanTag = scanned_tag.trim().toUpperCase();

    // Check item inside this disposal BAP
    const itemRes = await query(`
      SELECT * FROM asset_disposal_items 
      WHERE disposal_id = $1 AND UPPER(asset_tag) = $2
    `, [disposalId, cleanTag]);

    if (itemRes.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: `Barcode [${scanned_tag}] tidak terdaftar dalam Berita Acara Pemusnahan ini!`
      });
    }

    const item = itemRes.rows[0];
    const wasAlreadyVerified = item.is_verified_destroyed;

    // Update item verification
    await query(`
      UPDATE asset_disposal_items 
      SET is_verified_destroyed = TRUE, scanned_at = CURRENT_TIMESTAMP, scanned_by = $1
      WHERE id = $2
    `, [actor_name, item.id]);

    // Log verification action
    if (!wasAlreadyVerified) {
      await query(`
        INSERT INTO asset_disposal_logs (disposal_id, action, actor_name, notes)
        VALUES ($1, 'Verifikasi Fisik Barcode (Scan Berhasil)', $2, $3)
      `, [disposalId, actor_name, `Fisik alat "${item.asset_name}" [${item.asset_tag}] berhasil dipindai dan diverifikasi.`]);
    }

    // Check total and verified counts
    const countRes = await query(`
      SELECT 
        COUNT(*) as total_count,
        COUNT(CASE WHEN is_verified_destroyed = TRUE THEN 1 END) as verified_count
      FROM asset_disposal_items
      WHERE disposal_id = $1
    `, [disposalId]);

    const totalCount = parseInt(countRes.rows[0].total_count, 10);
    const verifiedCount = parseInt(countRes.rows[0].verified_count, 10);
    const allVerified = verifiedCount >= totalCount;

    res.json({
      success: true,
      message: wasAlreadyVerified
        ? `Barang "${item.asset_name}" [${item.asset_tag}] sudah pernah diverifikasi sebelumnya.`
        : `Scan Berhasil! Fisik "${item.asset_name}" [${item.asset_tag}] terverifikasi (${verifiedCount}/${totalCount} barang).`,
      item: { ...item, is_verified_destroyed: true },
      all_verified: allVerified,
      verified_count: verifiedCount,
      total_count: totalCount
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/disposals/:id/status - Approve or Execute physical disposal
router.put('/disposals/:id/status', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { status, actor_name = 'Admin IT', witness_name, notes, disposal_date } = req.body;

    const dispRes = await query('SELECT * FROM asset_disposals WHERE id = $1', [id]);
    if (dispRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Data Berita Acara tidak ditemukan' });
    }
    const disposal = dispRes.rows[0];

    if (status === 'Disetujui') {
      const updateRes = await query(`
        UPDATE asset_disposals 
        SET status = 'Disetujui', approved_by = $1, notes = COALESCE($2, notes), updated_at = CURRENT_TIMESTAMP
        WHERE id = $3
        RETURNING *
      `, [actor_name, notes, id]);

      await query(`
        INSERT INTO asset_disposal_logs (disposal_id, action, actor_name, notes)
        VALUES ($1, 'Persetujuan Pemusnahan (Approved)', $2, $3)
      `, [id, actor_name, notes || 'Pengajuan pemusnahan disetujui untuk dilaksanakan']);

      await createNotification(
        'disposal_approved',
        `Pemusnahan Disetujui [${disposal.bap_number}]`,
        `Pemusnahan BAP "${disposal.bundle_title || disposal.asset_name}" telah disetujui oleh ${actor_name}. Siap dieksekusi fisik.`,
        `/dashboard?tab=disposal&bap=${disposal.bap_number}`
      );

      return res.json({ success: true, message: 'Pengajuan pemusnahan disetujui', data: updateRes.rows[0] });
    }

    if (status === 'Dimusnahkan') {
      const actualDate = disposal_date || dateWib();
      const witness = witness_name || '-';

      const updateRes = await query(`
        UPDATE asset_disposals 
        SET status = 'Dimusnahkan', executed_by = $1, witness_name = $2, disposal_date = $3, notes = COALESCE($4, notes), updated_at = CURRENT_TIMESTAMP
        WHERE id = $5
        RETURNING *
      `, [actor_name, witness, actualDate, notes, id]);

      // Mark all items in bundle as verified destroyed
      await query(`
        UPDATE asset_disposal_items 
        SET is_verified_destroyed = TRUE, scanned_at = COALESCE(scanned_at, CURRENT_TIMESTAMP), scanned_by = COALESCE(scanned_by, $1)
        WHERE disposal_id = $2
      `, [actor_name, id]);

      // Permanently mark all linked assets as 'Scrap'
      await query(`
        UPDATE assets 
        SET status = 'Scrap', updated_at = CURRENT_TIMESTAMP 
        WHERE id IN (SELECT asset_id FROM asset_disposal_items WHERE disposal_id = $1)
      `, [id]);
      if (disposal.asset_id) {
        await query("UPDATE assets SET status = 'Scrap', updated_at = CURRENT_TIMESTAMP WHERE id = $1", [disposal.asset_id]);
      }

      await query(`
        INSERT INTO asset_disposal_logs (disposal_id, action, actor_name, notes)
        VALUES ($1, 'Pemusnahan Fisik Selesai & BAP Ditutup', $2, $3)
      `, [id, actor_name, `Seluruh fisik barang telah dimusnahkan pada tanggal ${actualDate}. Saksi: ${witness}. Catatan: ${notes || '-'}`]);

      await createNotification(
        'disposal_executed',
        `Pemusnahan Fisik Selesai [${disposal.bap_number}]`,
        `BAP "${disposal.bundle_title || disposal.asset_name}" resmi dimusnahkan oleh ${actor_name}, saksi: ${witness}. Seluruh aset diubah berstatus 'Scrap'.`,
        `/dashboard?tab=disposal&bap=${disposal.bap_number}`
      );

      return res.json({ success: true, message: 'Pemusnahan fisik barang berhasil dicatat & BAP selesai', data: updateRes.rows[0] });
    }

    if (status === 'Ditolak') {
      const updateRes = await query(`
        UPDATE asset_disposals 
        SET status = 'Ditolak', notes = COALESCE($1, notes), updated_at = CURRENT_TIMESTAMP
        WHERE id = $2
        RETURNING *
      `, [notes, id]);

      await query(`
        INSERT INTO asset_disposal_logs (disposal_id, action, actor_name, notes)
        VALUES ($1, 'Pengajuan Pemusnahan Ditolak', $2, $3)
      `, [id, actor_name, notes || 'Pengajuan pemusnahan ditolak']);

      await createNotification(
        'disposal_rejected',
        `Pemusnahan Ditolak [${disposal.bap_number}]`,
        `Pengajuan pemusnahan untuk "${disposal.bundle_title || disposal.asset_name}" ditolak oleh ${actor_name}. Alasan: ${notes || '-'}`,
        `/dashboard?tab=disposal&bap=${disposal.bap_number}`
      );

      return res.json({ success: true, message: 'Pengajuan pemusnahan ditolak', data: updateRes.rows[0] });
    }

    res.status(400).json({ success: false, message: 'Status tidak valid' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/reports/disposals/export-csv - Export BAP & disposal records
router.get('/reports/disposals/export-csv', async (req, res) => {
  try {
    const dispRes = await query('SELECT * FROM asset_disposals ORDER BY id DESC');
    const disposals = dispRes.rows;

    const headers = [
      'No. BAP', 'Tag Aset', 'Nama Perangkat', 'Departemen',
      'Tingkat Kerusakan', 'Metode Pemusnahan', 'Status',
      'Diajukan Oleh', 'Disetujui Oleh', 'Dieksekusi Oleh',
      'Saksi', 'Tanggal Pemusnahan', 'Alasan', 'Catatan'
    ];

    const rows = disposals.map(d => [
      `"${d.bap_number || ''}"`,
      `"${d.asset_tag || ''}"`,
      `"${(d.asset_name || '').replace(/"/g, '""')}"`,
      `"${(d.department || '').replace(/"/g, '""')}"`,
      `"${d.damage_level || ''}"`,
      `"${d.disposal_method || ''}"`,
      `"${d.status || ''}"`,
      `"${(d.proposed_by || '').replace(/"/g, '""')}"`,
      `"${(d.approved_by || '').replace(/"/g, '""')}"`,
      `"${(d.executed_by || '').replace(/"/g, '""')}"`,
      `"${(d.witness_name || '').replace(/"/g, '""')}"`,
      `"${d.disposal_date || ''}"`,
      `"${(d.reason || '').replace(/"/g, '""')}"`,
      `"${(d.notes || '').replace(/"/g, '""')}"`
    ].join(','));

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Berita-Acara-Pemusnahan-Aset-${Date.now()}.csv"`);
    res.send(csvContent);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// ASSET LOAN / HANDOVER (PEMINJAMAN PERANGKAT IT)
// -------------------------------------------------------------

// GET /api/loans - Daftar peminjaman dengan status efektif (termasuk Terlambat)
router.get('/loans', async (req, res) => {
  try {
    const { search, status } = req.query;
    const params = [];
    let sql = `
      SELECT l.*,
        CASE WHEN l.status = 'Dipinjam' AND l.due_date < CURRENT_DATE
             THEN 'Terlambat' ELSE l.status END AS effective_status,
        COALESCE(i.item_count, 0) AS item_count,
        COALESCE(i.item_names, '') AS item_names,
        COALESCE(i.item_tags, '') AS item_tags
      FROM asset_loans l
      LEFT JOIN (
        SELECT loan_id,
          COUNT(*) AS item_count,
          STRING_AGG(asset_name, ', ' ORDER BY id) AS item_names,
          STRING_AGG(asset_tag, ', ' ORDER BY id) AS item_tags
        FROM asset_loan_items
        GROUP BY loan_id
      ) i ON i.loan_id = l.id
      WHERE 1=1
    `;

    if (status && status !== 'all') {
      if (status === 'Terlambat') {
        sql += ` AND l.status = 'Dipinjam' AND l.due_date < CURRENT_DATE`;
      } else if (status === 'Dipinjam') {
        sql += ` AND l.status = 'Dipinjam' AND l.due_date >= CURRENT_DATE`;
      } else {
        params.push(status);
        sql += ` AND l.status = $${params.length}`;
      }
    }

    if (search) {
      params.push(`%${search}%`);
      const p = params.length;
      sql += ` AND (
        l.loan_number ILIKE $${p} OR l.borrower_name ILIKE $${p}
        OR l.borrower_department ILIKE $${p} OR l.purpose ILIKE $${p}
        OR i.item_names ILIKE $${p} OR i.item_tags ILIKE $${p}
      )`;
    }

    sql += ` ORDER BY l.id DESC`;
    const result = await query(sql, params);
    res.json({ success: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/loans/:id - Detail peminjaman beserta perangkat & log aktivitas
router.get('/loans/:id', async (req, res) => {
  try {
    const loanId = parseInt(req.params.id, 10);
    const loanRes = await query(`
      SELECT l.*,
        CASE WHEN l.status = 'Dipinjam' AND l.due_date < CURRENT_DATE
             THEN 'Terlambat' ELSE l.status END AS effective_status
      FROM asset_loans l WHERE l.id = $1
    `, [loanId]);
    if (loanRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Data peminjaman tidak ditemukan' });
    }

    const itemsRes = await query(`
      SELECT * FROM asset_loan_items WHERE loan_id = $1 ORDER BY id ASC
    `, [loanId]);
    const logsRes = await query(`
      SELECT * FROM asset_loan_logs WHERE loan_id = $1 ORDER BY id ASC
    `, [loanId]);

    res.json({ success: true, data: { ...loanRes.rows[0], items: itemsRes.rows, logs: logsRes.rows } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/loans - Catat peminjaman baru + tanda tangan digital peminjam
router.post('/loans', async (req, res) => {
  try {
    const {
      borrower_name, borrower_department, purpose,
      loan_date, due_date, handover_by, notes, items
    } = req.body;
    let borrower_signature = req.body.borrower_signature || '';
    let borrower_signature_name = req.body.borrower_signature_name || '';

    if (!borrower_name || !borrower_department || !purpose || !loan_date || !due_date) {
      return res.status(400).json({ success: false, message: 'Peminjam, unit, keperluan, tanggal pinjam, dan batas kembali wajib diisi' });
    }
    if (new Date(due_date) < new Date(loan_date)) {
      return res.status(400).json({ success: false, message: 'Batas waktu kembali tidak boleh sebelum tanggal pinjam' });
    }

    let loanItems = items;
    if (typeof loanItems === 'string') {
      try { loanItems = JSON.parse(loanItems); } catch (e) { loanItems = []; }
    }
    if (!Array.isArray(loanItems) || loanItems.length === 0) {
      return res.status(400).json({ success: false, message: 'Pilih minimal 1 perangkat yang akan dipinjam' });
    }

    if (!borrower_signature.startsWith('data:image/')) {
      return res.status(400).json({ success: false, message: 'Tanda tangan digital peminjam wajib diisi di layar sentuh' });
    }
    if (!borrower_signature_name.trim()) {
      borrower_signature_name = borrower_name;
    }

    // Pastikan semua aset tersedia
    const assetIds = loanItems.map(it => parseInt(it.asset_id, 10)).filter(Boolean);
    const assetsRes = await query(`SELECT id, name, asset_tag, category, department, status FROM assets WHERE id = ANY($1)`, [assetIds]);
    const assetMap = new Map(assetsRes.rows.map(a => [a.id, a]));
    for (const it of loanItems) {
      const asset = assetMap.get(parseInt(it.asset_id, 10));
      if (!asset) {
        return res.status(404).json({ success: false, message: `Aset dengan ID ${it.asset_id} tidak ditemukan` });
      }
      if (asset.status !== 'Aktif') {
        return res.status(400).json({ success: false, message: `Perangkat ${asset.asset_tag} tidak tersedia (status: ${asset.status})` });
      }
    }

    const loanNumber = await generateLoanNumber();
    const actorName = handover_by || (currentActor(req.body));

    const insertRes = await query(`
      INSERT INTO asset_loans (
        loan_number, borrower_name, borrower_department, purpose,
        loan_date, due_date, status, handover_by,
        borrower_signature, borrower_signature_name, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, 'Dipinjam', $7, $8, $9, $10)
      RETURNING *
    `, [
      loanNumber, borrower_name, borrower_department, purpose,
      loan_date, due_date, actorName, borrower_signature, borrower_signature_name, notes || null
    ]);
    const loan = insertRes.rows[0];

    for (const it of loanItems) {
      const asset = assetMap.get(parseInt(it.asset_id, 10));
      await query(`
        INSERT INTO asset_loan_items (
          loan_id, asset_id, asset_tag, asset_name, category, department,
          condition_notes, previous_status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `, [
        loan.id, asset.id, asset.asset_tag, asset.name, asset.category, asset.department,
        it.condition_notes || 'Baik / Normal', asset.status
      ]);
      await query(`
        UPDATE assets SET status = 'Dipinjam', updated_at = CURRENT_TIMESTAMP WHERE id = $1
      `, [asset.id]);
    }

    await query(`
      INSERT INTO asset_loan_logs (loan_id, action, actor_name, notes)
      VALUES ($1, $2, $3, $4)
    `, [loan.id, 'Peminjaman Dicatat (Handover)', actorName,
      `${loanItems.length} perangkat diserahkan kepada ${borrower_name} (${borrower_department}) sampai ${due_date}`]);

    await createNotification(
      'loan_new',
      `Peminjaman Perangkat [${loanNumber}]`,
      `${borrower_name} (${borrower_department}) meminjam ${loanItems.length} perangkat untuk ${purpose}. Batas kembali: ${due_date}.`,
      `/dashboard?tab=loan&loan=${loanNumber}`
    );

    res.status(201).json({
      success: true,
      message: 'Peminjaman perangkat berhasil dicatat',
      loan_number: loanNumber,
      data: loan
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/loans/:id/scan-return - Verifikasi fisik perangkat saat pengembalian via barcode
router.post('/loans/:id/scan-return', async (req, res) => {
  try {
    const loanId = parseInt(req.params.id, 10);
    const { asset_tag, actor_name } = req.body;
    if (!asset_tag) {
      return res.status(400).json({ success: false, message: 'Tag perangkat wajib diisi' });
    }

    const loanRes = await query(`SELECT * FROM asset_loans WHERE id = $1`, [loanId]);
    if (loanRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Data peminjaman tidak ditemukan' });
    }
    const itemRes = await query(`
      SELECT * FROM asset_loan_items
      WHERE loan_id = $1 AND asset_tag = $2
    `, [loanId, asset_tag]);
    if (itemRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: `Perangkat ${asset_tag} tidak terdaftar dalam peminjaman ini` });
    }

    const item = itemRes.rows[0];
    if (!item.is_returned) {
      await query(`
        UPDATE asset_loan_items
        SET is_returned = TRUE, returned_at = CURRENT_TIMESTAMP,
            return_condition_notes = 'Diverifikasi via scan barcode'
        WHERE id = $1
      `, [item.id]);
      if (item.asset_id) {
        await query(`
          UPDATE assets SET status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1
        `, [item.asset_id, item.previous_status || 'Aktif']);
      }
      await query(`
        INSERT INTO asset_loan_logs (loan_id, action, actor_name, notes)
        VALUES ($1, $2, $3, $4)
      `, [loanId, 'Verifikasi Pengembalian (Scan Barcode)', actor_name || 'Teknisi IT',
        `Perangkat ${asset_tag} terverifikasi fisik dan diterima kembali`]);
    }

    const remainingRes = await query(`
      SELECT COUNT(*) AS count FROM asset_loan_items WHERE loan_id = $1 AND is_returned = FALSE
    `, [loanId]);
    const remaining = parseInt(remainingRes.rows[0].count, 10);

    res.json({
      success: true,
      message: remaining === 0
        ? 'Semua perangkat terverifikasi. Silakan lengkapi tanda tangan penerimaan.'
        : `Perangkat ${asset_tag} terverifikasi. Tersisa ${remaining} perangkat lagi.`,
      all_verified: remaining === 0,
      remaining
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/loans/:id/return - Selesaikan peminjaman + tanda tangan digital penerimaan
router.put('/loans/:id/return', async (req, res) => {
  try {
    const loanId = parseInt(req.params.id, 10);
    const {
      return_received_by, return_signature, return_signature_name,
      return_notes, items
    } = req.body;

    if (!return_signature || !return_signature.startsWith('data:image/')) {
      return res.status(400).json({ success: false, message: 'Tanda tangan digital penerimaan wajib diisi' });
    }

    const loanRes = await query(`SELECT * FROM asset_loans WHERE id = $1`, [loanId]);
    if (loanRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Data peminjaman tidak ditemukan' });
    }
    if (loanRes.rows[0].status === 'Dikembalikan') {
      return res.status(400).json({ success: false, message: 'Peminjaman ini sudah selesai' });
    }

    let conditions = {};
    if (items) {
      if (typeof items === 'string') {
        try { conditions = JSON.parse(items); } catch (e) { conditions = {}; }
      } else if (Array.isArray(items)) {
        items.forEach(it => { conditions[it.id] = it.condition_notes || ''; });
      }
    }

    const itemsRes = await query(`SELECT * FROM asset_loan_items WHERE loan_id = $1 ORDER BY id ASC`, [loanId]);
    for (const item of itemsRes.rows) {
      const note = conditions[item.id];
      await query(`
        UPDATE asset_loan_items
        SET is_returned = TRUE, returned_at = CURRENT_TIMESTAMP,
            return_condition_notes = COALESCE($2, return_condition_notes)
        WHERE id = $1
      `, [item.id, note || null]);
      if (item.asset_id) {
        await query(`
          UPDATE assets SET status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1
        `, [item.asset_id, item.previous_status || 'Aktif']);
      }
    }

    const actorName = return_received_by || currentActor(req.body);
    const updateRes = await query(`
      UPDATE asset_loans
      SET status = 'Dikembalikan', return_date = CURRENT_DATE,
          return_received_by = $2, return_signature = $3,
          return_signature_name = $4, notes = COALESCE($5, notes),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = $1
      RETURNING *
    `, [
      loanId, actorName, return_signature,
      return_signature_name || actorName, return_notes || null
    ]);

    await query(`
      INSERT INTO asset_loan_logs (loan_id, action, actor_name, notes)
      VALUES ($1, $2, $3, $4)
    `, [loanId, 'Peminjaman Selesai (Dikembalikan)', actorName,
      `Seluruh perangkat diterima kembali${return_notes ? '. ' + return_notes : ''}`]);

    await createNotification(
      'loan_returned',
      `Pengembalian Perangkat [${loanRes.rows[0].loan_number}]`,
      `Peminjaman oleh ${loanRes.rows[0].borrower_name} telah selesai. Seluruh perangkat diterima kembali oleh ${actorName}.`,
      `/dashboard?tab=loan&loan=${loanRes.rows[0].loan_number}`
    );

    res.json({ success: true, message: 'Pengembalian perangkat berhasil dicatat', data: updateRes.rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Fallback nama petugas bila tidak dikirim explicit
function currentActor(body) {
  return (body && body.actor_name) || 'Admin IT';
}

// -------------------------------------------------------------
// SPARE PART INVENTORY (STOK SUKU CADANG PERBAIKAN)
// -------------------------------------------------------------

// GET /api/spare-parts - Daftar spare part + status stok menipis
router.get('/spare-parts', async (req, res) => {
  try {
    const { search, low } = req.query;
    const params = [];
    let sql = `
      SELECT p.*,
        COALESCE(m.total_masuk, 0) AS total_masuk,
        COALESCE(m.total_keluar, 0) AS total_keluar,
        m.last_movement_at,
        (p.stock <= p.min_stock) AS is_low
      FROM spare_parts p
      LEFT JOIN (
        SELECT part_id,
          SUM(CASE WHEN type = 'Masuk' THEN quantity ELSE 0 END) AS total_masuk,
          SUM(CASE WHEN type = 'Keluar' THEN quantity ELSE 0 END) AS total_keluar,
          MAX(created_at) AS last_movement_at
        FROM spare_part_movements
        GROUP BY part_id
      ) m ON m.part_id = p.id
      WHERE 1=1
    `;

    if (low === '1' || low === 'true') {
      sql += ` AND p.stock <= p.min_stock`;
    }
    if (search) {
      params.push(`%${search}%`);
      const p = params.length;
      sql += ` AND (p.part_code ILIKE $${p} OR p.name ILIKE $${p} OR p.category ILIKE $${p} OR p.location ILIKE $${p})`;
    }

    sql += ` ORDER BY (p.stock <= p.min_stock) DESC, p.id DESC`;
    const result = await query(sql, params);
    res.json({ success: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/spare-parts/:id - Detail part + riwayat mutasi stok
router.get('/spare-parts/:id', async (req, res) => {
  try {
    const partId = parseInt(req.params.id, 10);
    const partRes = await query(`
      SELECT p.*, (p.stock <= p.min_stock) AS is_low FROM spare_parts p WHERE p.id = $1
    `, [partId]);
    if (partRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Spare part tidak ditemukan' });
    }

    const movementsRes = await query(`
      SELECT m.*, t.ticket_number AS linked_ticket
      FROM spare_part_movements m
      LEFT JOIN tickets t ON t.id = m.ticket_id
      WHERE m.part_id = $1
      ORDER BY m.id DESC
    `, [partId]);

    res.json({ success: true, data: { ...partRes.rows[0], movements: movementsRes.rows } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/spare-parts - Daftarkan spare part baru (stok awal optional)
router.post('/spare-parts', async (req, res) => {
  try {
    let { part_code, name, category, unit, stock, min_stock, location, supplier, unit_price, notes, actor_name } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Nama spare part wajib diisi' });
    }

    const initialStock = parseInt(stock, 10) || 0;
    const minStock = parseInt(min_stock, 10) || 0;
    if (initialStock < 0 || minStock < 0) {
      return res.status(400).json({ success: false, message: 'Stok tidak boleh negatif' });
    }

    if (!part_code || !part_code.trim()) {
      part_code = await generatePartCode();
    }
    part_code = part_code.trim().toUpperCase();
    const existing = await query('SELECT id FROM spare_parts WHERE part_code = $1', [part_code]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ success: false, message: `Kode part ${part_code} sudah terdaftar` });
    }

    const insertRes = await query(`
      INSERT INTO spare_parts (part_code, name, category, unit, stock, min_stock, location, supplier, unit_price, notes)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *
    `, [
      part_code, name.trim(), category || 'Lainnya', unit || 'pcs',
      initialStock, minStock, location || null, supplier || null,
      unit_price || 0, notes || null
    ]);
    const part = insertRes.rows[0];

    if (initialStock > 0) {
      await query(`
        INSERT INTO spare_part_movements (part_id, type, quantity, before_stock, after_stock, actor_name, notes)
        VALUES ($1, 'Masuk', $2, 0, $3, $4, 'Stok awal saat pendaftaran part')
      `, [part.id, initialStock, initialStock, actor_name || 'Admin IT']);
    }

    res.status(201).json({ success: true, message: `Spare part ${part_code} berhasil didaftarkan`, data: part });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/spare-parts/:id - Ubah data master part (stok diubah via restock/pemakaian)
router.put('/spare-parts/:id', async (req, res) => {
  try {
    const partId = parseInt(req.params.id, 10);
    const { name, category, unit, min_stock, location, supplier, unit_price, notes } = req.body;
    const existing = await query('SELECT * FROM spare_parts WHERE id = $1', [partId]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Spare part tidak ditemukan' });
    }

    const updateRes = await query(`
      UPDATE spare_parts
      SET name = $2, category = $3, unit = $4, min_stock = $5,
          location = $6, supplier = $7, unit_price = $8, notes = $9,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = $1
      RETURNING *
    `, [
      partId, name || existing.rows[0].name, category || existing.rows[0].category,
      unit || existing.rows[0].unit, parseInt(min_stock, 10) || 0,
      location || null, supplier || null, unit_price || 0, notes || null
    ]);

    res.json({ success: true, message: 'Data spare part berhasil diperbarui', data: updateRes.rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/spare-parts/:id/restock - Tambah stok spare part
router.post('/spare-parts/:id/restock', async (req, res) => {
  try {
    const partId = parseInt(req.params.id, 10);
    const { quantity, supplier, notes, actor_name } = req.body;
    const qty = parseInt(quantity, 10);
    if (!qty || qty <= 0) {
      return res.status(400).json({ success: false, message: 'Jumlah restock harus lebih dari 0' });
    }

    const updateRes = await query(`
      UPDATE spare_parts
      SET stock = stock + $2, supplier = COALESCE($3, supplier), updated_at = CURRENT_TIMESTAMP
      WHERE id = $1
      RETURNING *
    `, [partId, qty, supplier || null]);
    if (updateRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Spare part tidak ditemukan' });
    }
    const part = updateRes.rows[0];

    await query(`
      INSERT INTO spare_part_movements (part_id, type, quantity, before_stock, after_stock, actor_name, notes)
      VALUES ($1, 'Masuk', $2, $3, $4, $5, $6)
    `, [partId, qty, part.stock - qty, part.stock, actor_name || 'Admin IT', notes || 'Penerimaan stok / restock']);

    res.json({ success: true, message: `Stok ${part.part_code} bertambah ${qty} ${part.unit}`, data: part });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/spare-parts/use - Pakai spare part untuk perbaikan (potong stok + catat ke tiket)
router.post('/spare-parts/use', async (req, res) => {
  try {
    const { part_id, quantity, ticket_id, asset_tag, actor_name, notes } = req.body;
    const qty = parseInt(quantity, 10);
    if (!qty || qty <= 0) {
      return res.status(400).json({ success: false, message: 'Jumlah pemakaian harus lebih dari 0' });
    }

    // Update atomik: gagal bila stok tidak mencukupi
    const updateRes = await query(`
      UPDATE spare_parts
      SET stock = stock - $2, updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND stock >= $2
      RETURNING *
    `, [part_id, qty]);
    if (updateRes.rows.length === 0) {
      const check = await query('SELECT stock FROM spare_parts WHERE id = $1', [part_id]);
      if (check.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Spare part tidak ditemukan' });
      }
      return res.status(400).json({ success: false, message: `Stok tidak mencukupi (tersedia ${check.rows[0].stock})` });
    }
    const part = updateRes.rows[0];
    const beforeStock = part.stock + qty;

    let ticket = null;
    let ticketId = parseInt(ticket_id, 10) || null;
    let finalAssetTag = asset_tag || null;
    let assetId = null;
    if (ticketId) {
      const ticketRes = await query('SELECT id, ticket_number, asset_id, asset_tag FROM tickets WHERE id = $1', [ticketId]);
      if (ticketRes.rows.length > 0) {
        ticket = ticketRes.rows[0];
        // Perangkat selalu mengikuti tiket, abaikan asset_tag yang dikirim klien
        finalAssetTag = ticket.asset_tag || null;
        assetId = ticket.asset_id;
      } else {
        ticketId = null;
      }
    }

    const moveRes = await query(`
      INSERT INTO spare_part_movements (
        part_id, type, quantity, before_stock, after_stock,
        ticket_id, ticket_number, asset_id, asset_tag, actor_name, notes
      ) VALUES ($1, 'Keluar', $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *
    `, [
      part.id, qty, beforeStock, part.stock, ticketId,
      ticket ? ticket.ticket_number : null, assetId, finalAssetTag,
      actor_name || 'Teknisi IT',
      notes || (ticket ? `Pemakaian part untuk perbaikan tiket ${ticket.ticket_number}` : 'Pemakaian part untuk perbaikan')
    ]);

    if (ticketId) {
      await query(`
        INSERT INTO ticket_logs (ticket_id, action, actor_name, notes)
        VALUES ($1, $2, $3, $4)
      `, [
        ticketId,
        `Spare Part Digunakan: ${part.part_code} - ${part.name} (${qty} ${part.unit})`,
        actor_name || 'Teknisi IT',
        notes || `Stok spare part berkurang. Sisa stok: ${part.stock} ${part.unit}`
      ]);
    }

    if (part.stock <= part.min_stock) {
      await createNotification(
        'spare_low',
        `Stok Spare Part Menipis [${part.part_code}]`,
        `${part.name} tersisa ${part.stock} ${part.unit} (batas minimum ${part.min_stock}). Segera lakukan restock.`,
        `/dashboard?tab=spare&part=${part.id}`
      );
    }

    res.status(201).json({
      success: true,
      message: `${qty} ${part.unit} ${part.name} digunakan untuk perbaikan. Sisa stok: ${part.stock}.`,
      data: { part, movement: moveRes.rows[0] }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
