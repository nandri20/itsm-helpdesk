/**
 * Koreksi waktu tiket yang terlanjur tercatat dengan jam/server yang meleset.
 *
 * DEFAULT: DRY RUN (tidak mengubah data).
 *   node scripts/fix-ticket-times.js
 *
 * Terapkan perbaikan (geser semua timestamp sejumlah menit, lalu hitung ulang SLA):
 *   node scripts/fix-ticket-times.js --apply --offset=42
 *
 * offset positif  = majukan waktu (jam server terlambat 42 menit)
 * offset negatif  = mundurkan waktu (jam server terlalu cepat)
 * Jalankan di folder proyek:
 *   - lokal : node scripts/fix-ticket-times.js
 *   - Docker: sudo docker compose exec app node scripts/fix-ticket-times.js --apply --offset=42
 */
require('dotenv').config();
const { Pool } = require('pg');

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const offsetArg = args.find(a => a.startsWith('--offset='));
const offsetMin = offsetArg ? parseInt(offsetArg.split('=')[1], 10) : 0;
if (isNaN(offsetMin)) {
  console.error('--offset harus berupa angka menit, cth: --offset=42 atau --offset=-30');
  process.exit(1);
}

const pool = new Pool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: parseInt(process.env.DB_PORT, 10) || 5432,
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '123456',
  database: process.env.DB_NAME || 'itsm_helpdesk_db',
  max: 5,
  connectionTimeoutMillis: 5000
});

const WIB = 'Asia/Jakarta';
const fmt = (v) => v
  ? new Date(v).toLocaleString('id-ID', { timeZone: WIB, dateStyle: 'short', timeStyle: 'short' })
  : '-';
const shifted = (v) => v ? new Date(new Date(v).getTime() + offsetMin * 60000) : null;
const minutesBetween = (a, b) => a && b ? Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000)) : null;

(async () => {
  console.log('============================================================');
  console.log('  KOREKSI WAKTU TIKET (' + (apply ? 'APPLY' : 'DRY RUN') + ')');
  console.log('  Offset: ' + offsetMin + ' menit | Tampilan: WIB (Asia/Jakarta)');
  console.log('============================================================\n');

  try {
    const res = await pool.query(`
      SELECT id, ticket_number, created_at, arrived_at, resolved_at,
             response_time_minutes, work_time_minutes, resolution_time_minutes
      FROM tickets
      ORDER BY id ASC
    `);

    let affected = 0;
    const updates = [];

    for (const t of res.rows) {
      const created = shifted(t.created_at);
      const arrived = shifted(t.arrived_at);
      const resolved = shifted(t.resolved_at);

      const response = arrived ? Math.max(1, minutesBetween(created, arrived)) : t.response_time_minutes;
      const work = (arrived && resolved) ? minutesBetween(arrived, resolved) : t.work_time_minutes;
      const total = resolved ? minutesBetween(created, resolved) : t.resolution_time_minutes;

      const timeChanged = offsetMin !== 0;
      const durationChanged =
        response !== t.response_time_minutes ||
        work !== t.work_time_minutes ||
        total !== t.resolution_time_minutes;

      if (!timeChanged && !durationChanged) continue;
      affected++;

      console.log(`#${t.id} ${t.ticket_number}`);
      console.log(`   Dibuat   : ${fmt(t.created_at)}  ->  ${fmt(created)}`);
      console.log(`   Tiba     : ${fmt(t.arrived_at)}  ->  ${fmt(arrived)}`);
      console.log(`   Selesai  : ${fmt(t.resolved_at)}  ->  ${fmt(resolved)}`);
      console.log(`   SLA      : response ${t.response_time_minutes}->${response}m, ` +
                  `work ${t.work_time_minutes}->${work}m, total ${t.resolution_time_minutes}->${total}m\n`);

      updates.push({ id: t.id, created, arrived, resolved, response, work, total });
    }

    if (affected === 0) {
      console.log('Tidak ada tiket yang perlu dikoreksi.');
      return;
    }

    if (!apply) {
      console.log(`DRY RUN: ${affected} tiket akan diubah. Jalankan ulang dengan --apply bila sudah yakin.`);
      return;
    }

    for (const u of updates) {
      await pool.query(`
        UPDATE tickets
        SET created_at = $2, arrived_at = $3, resolved_at = $4,
            response_time_minutes = $5, work_time_minutes = $6,
            resolution_time_minutes = $7, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
      `, [u.id, u.created, u.arrived, u.resolved, u.response, u.work, u.total]);

      if (offsetMin !== 0) {
        await pool.query(`
          UPDATE ticket_logs
          SET created_at = created_at + make_interval(mins => $2)
          WHERE ticket_id = $1
        `, [u.id, offsetMin]);
      }
    }

    console.log(`SELESAI: ${affected} tiket berhasil dikoreksi.`);
  } catch (err) {
    console.error('GAGAL:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
