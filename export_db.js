const { pool, query } = require('./server/db');
const fs = require('fs');

async function exportData() {
  const tables = [
    'departments', 'users', 'assets', 'tickets', 'ticket_logs',
    'maintenance_schedules', 'notifications',
    'asset_disposals', 'asset_disposal_items', 'asset_disposal_logs',
    'asset_loans', 'asset_loan_items', 'asset_loan_logs',
    'spare_parts', 'spare_part_movements'
  ];
  let sql = '-- ITSM Helpdesk Database Backup\n-- Generated on ' + new Date().toISOString() + '\n\n';
  
  for (const t of tables) {
    try {
      const res = await query('SELECT * FROM ' + t + ' ORDER BY id ASC');
      if (res.rows.length > 0) {
        sql += '-- Data for ' + t + '\n';
        for (const r of res.rows) {
          const keys = Object.keys(r);
          const values = Object.values(r).map(v => {
            if (v === null || v === undefined) return 'NULL';
            if (typeof v === 'number' || typeof v === 'boolean') return v;
            if (v instanceof Date) return `'${v.toISOString()}'`;
            return `'${String(v).replace(/'/g, "''")}'`;
          });
          sql += `INSERT INTO ${t} (${keys.join(', ')}) VALUES (${values.join(', ')}) ON CONFLICT (id) DO NOTHING;\n`;
        }
        sql += `SELECT setval('${t}_id_seq', (SELECT COALESCE(MAX(id), 1) FROM ${t}));\n\n`;
      }
    } catch (e) {
      console.log('Skip ' + t + ': ' + e.message);
    }
  }
  fs.writeFileSync('itsm_backup.sql', sql);
  console.log(`Saved itsm_backup.sql (${fs.statSync('itsm_backup.sql').size} bytes)`);
  process.exit(0);
}

exportData();

