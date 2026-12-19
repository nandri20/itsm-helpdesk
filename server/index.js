process.env.TZ = process.env.TZ || 'Asia/Jakarta';
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { initDb, query } = require('./db');
const apiRoutes = require('./routes/api');

const app = express();
const PORT = process.env.PORT || 3001;

// Middlewares
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static frontend files
app.use(express.static(path.join(__dirname, '..', 'public')));

// Mount API routes
app.use('/api', apiRoutes);

// Fallback to index.html for SPA routing
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// Periodic check for Preventive Maintenance
async function runPeriodicMaintenanceCheck() {
  try {
    const today = new Date().toISOString().split('T')[0];
    const dueSchedules = await query(`
      SELECT m.*, a.name as asset_name, a.asset_tag, a.department, a.location
      FROM maintenance_schedules m
      JOIN assets a ON m.asset_id = a.id
      WHERE m.is_active = 1 AND m.next_due_date <= $1
    `, [today]);

    let created = 0;
    for (const item of dueSchedules.rows) {
      const existing = await query(`
        SELECT id FROM tickets 
        WHERE asset_id = $1 AND ticket_type = 'Maintenance' AND status IN ('Open', 'In Progress')
      `, [item.asset_id]);

      if (existing.rows.length === 0) {
        const yy = String(new Date().getFullYear()).slice(-2);
        const mm = String(new Date().getMonth() + 1).padStart(2, '0');
        const dd = String(new Date().getDate()).padStart(2, '0');
        const countRes = await query(`SELECT COUNT(*) as count FROM tickets WHERE ticket_number LIKE $1`, [`T-IT-${yy}${mm}${dd}-%`]);
        const ticketNum = `T-IT-${yy}${mm}${dd}-${String(parseInt(countRes.rows[0].count, 10) + 1).padStart(3, '0')}`;

        await query(`
          INSERT INTO tickets (
            ticket_number, asset_id, asset_tag, asset_name, 
            reporter_name, department, issue_description, 
            priority, status, ticket_type
          ) VALUES ($1, $2, $3, $4, 'Sistem Otomatis (Preventive Maintenance)', $5, $6, 'Medium', 'Open', 'Maintenance')
        `, [
          ticketNum,
          item.asset_id,
          item.asset_tag,
          item.asset_name,
          item.department,
          `[Auto Maintenance] ${item.title}: ${item.description || 'Pemeriksaan berkala aset.'}`
        ]);

        const nextDate = new Date();
        nextDate.setDate(nextDate.getDate() + item.frequency_days);
        await query(`
          UPDATE maintenance_schedules 
          SET last_run_date = $1, next_due_date = $2 
          WHERE id = $3
        `, [today, nextDate.toISOString().split('T')[0], item.id]);

        created++;
      }
    }
    if (created > 0) {
      console.log(`[Auto-Maintenance] ${created} tiket pemeliharaan preventif berhasil dibuat secara otomatis.`);
    }
  } catch (err) {
    console.error('[Auto-Maintenance Error]', err.message);
  }
}

async function startServer() {
  const maxRetries = 15;
  const retryIntervalMs = 2000;
  let connected = false;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      console.log(`[Database] Menghubungkan ke PostgreSQL (${process.env.DB_HOST || '100.85.175.55'}:${process.env.DB_PORT || 5432}) - Percobaan ${attempt}/${maxRetries}...`);
      await initDb();
      connected = true;
      break;
    } catch (err) {
      console.warn(`[Database] Percobaan ${attempt} gagal: ${err.message}`);
      if (attempt < maxRetries) {
        console.log(`[Database] Menunggu ${retryIntervalMs / 1000} detik sebelum mencoba kembali...`);
        await new Promise(resolve => setTimeout(resolve, retryIntervalMs));
      } else {
        console.error('Fatal Server Error during database startup:', err);
        process.exit(1);
      }
    }
  }

  if (connected) {
    // Bind to 0.0.0.0 to ensure accessibility inside Docker containers and networks
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`=======================================================`);
      console.log(`  Sistem Manajemen Layanan IT (ITSM) Berjalan (Docker Ready)`);
      console.log(`  Database : ${process.env.DB_NAME || 'itsm_helpdesk_db'}`);
      console.log(`  URL      : http://localhost:${PORT}`);
      console.log(`  Port     : ${PORT}`);
      console.log(`  Public   : ${process.env.PUBLIC_URL || `http://localhost:${PORT}`}`);
      console.log(`=======================================================`);

      // Initial check & recurring 30m interval
      runPeriodicMaintenanceCheck();
      setInterval(runPeriodicMaintenanceCheck, 30 * 60 * 1000);
    });
  }
}

startServer();
