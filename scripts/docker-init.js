// Inisialisasi database saat container pertama kali dijalankan di Docker.
// - Membuat seluruh tabel & seed melalui server/db.js (initDb)
// - Memulihkan data dari itsm_backup.sql hanya jika tabel assets masih kosong
require('dotenv').config();

const fs = require('fs');
const { pool, query, initDb } = require('../server/db');

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  let ready = false;
  for (let attempt = 1; attempt <= 20; attempt++) {
    try {
      console.log(`[db-init] Menunggu PostgreSQL (${process.env.DB_HOST}:${process.env.DB_PORT})... ${attempt}/20`);
      await initDb();
      ready = true;
      break;
    } catch (err) {
      console.warn(`[db-init] Gagal: ${err.message}`);
      if (attempt === 20) throw err;
      await sleep(2000);
    }
  }
  if (!ready) throw new Error('Database tidak siap setelah 20 percobaan');

  const countRes = await query('SELECT COUNT(*) AS count FROM assets');
  const assetCount = parseInt(countRes.rows[0].count, 10);

  if (assetCount > 0) {
    console.log(`[db-init] Database sudah berisi ${assetCount} aset. Restore backup dilewati.`);
  } else {
    const backupFile = process.env.BACKUP_FILE || '/backups/itsm_backup.sql';
    if (fs.existsSync(backupFile)) {
      const sql = fs.readFileSync(backupFile, 'utf8');
      await query(sql);
      console.log('[db-init] Data dari itsm_backup.sql berhasil dipulihkan.');
    } else {
      console.log('[db-init] File backup tidak ditemukan. Database siap dengan data kosong.');
    }
  }

  await pool.end();
  console.log('[db-init] Selesai.');
}

main().catch(async (err) => {
  console.error('[db-init] FATAL:', err);
  try { await pool.end(); } catch (e) { /* noop */ }
  process.exit(1);
});
