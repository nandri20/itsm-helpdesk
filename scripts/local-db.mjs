// Menjalankan PostgreSQL portabel (embedded) untuk keperluan lokal.
//   node scripts/local-db.mjs setup  -> inisialisasi cluster + restore backup
//   node scripts/local-db.mjs start  -> jalankan server DB (biarkan proses ini aktif)
import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, '.pgdata');
const backupFile = path.join(root, 'itsm_backup.sql');

process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '55432';
process.env.DB_USER = 'postgres';
process.env.DB_PASSWORD = '123456';
process.env.DB_NAME = 'itsm_helpdesk_db';

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'postgres',
  password: '123456',
  port: 55432,
  persistent: true,
  autoRehydrateSymlinks: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
});

async function setup() {
  if (!fs.existsSync(path.join(dataDir, 'PG_VERSION'))) {
    console.log('[local-db] Membuat cluster PostgreSQL baru...');
    await pg.initialise();
  } else {
    console.log('[local-db] Menggunakan cluster yang sudah ada.');
  }

  await pg.start();
  try {
    await pg.createDatabase('itsm_helpdesk_db');
    console.log('[local-db] Database itsm_helpdesk_db siap.');
  } catch (err) {
    if (!/already exists/i.test(err.message)) throw err;
  }

  // Buat schema/tabel dari aplikasi (termasuk seed default).
  const dbModule = await import(pathToFileURL(path.join(root, 'server', 'db.js')).href);
  await dbModule.initDb();

  // Pulihkan data dari backup (hanya INSERT, bukan schema).
  if (fs.existsSync(backupFile)) {
    const client = pg.getPgClient('itsm_helpdesk_db');
    await client.connect();
    try {
      const sql = fs.readFileSync(backupFile, 'utf8');
      await client.query(sql);
      console.log('[local-db] Data dari itsm_backup.sql berhasil dipulihkan.');
    } finally {
      await client.end();
    }
  }

  await dbModule.pool.end();
  await pg.stop();
  console.log('[local-db] Setup selesai. Jalankan: node scripts/local-db.mjs start');
}

const command = process.argv[2] || 'start';

if (command === 'setup') {
  await setup();
} else if (command === 'start') {
  await pg.start();
  console.log('[local-db] PostgreSQL lokal aktif di 127.0.0.1:5432 (jangan tutup proses ini).');
  await new Promise(() => {}); // biarkan server DB tetap hidup
} else {
  console.error('Perintah tidak dikenal. Gunakan: setup | start');
  process.exit(1);
}
