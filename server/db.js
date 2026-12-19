require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: parseInt(process.env.DB_PORT, 10) || 5432,
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '123456',
  database: process.env.DB_NAME || 'itsm_helpdesk_db',
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  // Samakan session PostgreSQL dengan WIB agar CURRENT_TIMESTAMP tidak UTC.
  options: '-c timezone=Asia/Jakarta',
});

async function query(text, params) {
  const res = await pool.query(text, params);
  return res;
}

async function initDb() {
  console.log(`Connecting to PostgreSQL database: ${process.env.DB_NAME || 'itsm_helpdesk_db'}...`);
  
  // 0. Departments table
  await query(`
    CREATE TABLE IF NOT EXISTS departments (
      id SERIAL PRIMARY KEY,
      name VARCHAR(150) UNIQUE NOT NULL,
      code VARCHAR(50),
      description TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 1. Users table
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username VARCHAR(100) UNIQUE NOT NULL,
      password VARCHAR(255) NOT NULL,
      name VARCHAR(255) NOT NULL,
      role VARCHAR(50) NOT NULL CHECK(role IN ('admin', 'technician')),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 2. Assets table
  await query(`
    CREATE TABLE IF NOT EXISTS assets (
      id SERIAL PRIMARY KEY,
      asset_tag VARCHAR(100) UNIQUE NOT NULL,
      name VARCHAR(255) NOT NULL,
      category VARCHAR(100) NOT NULL,
      department VARCHAR(100) NOT NULL,
      location VARCHAR(255) NOT NULL,
      purchase_date VARCHAR(50),
      status VARCHAR(50) NOT NULL DEFAULT 'Aktif' CHECK(status IN ('Aktif', 'Rusak', 'Maintenance', 'Scrap', 'Dipinjam')),
      specifications TEXT,
      notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 3. Tickets table
  await query(`
    CREATE TABLE IF NOT EXISTS tickets (
      id SERIAL PRIMARY KEY,
      ticket_number VARCHAR(100) UNIQUE NOT NULL,
      asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
      asset_tag VARCHAR(100),
      asset_name VARCHAR(255),
      reporter_name VARCHAR(255) NOT NULL,
      department VARCHAR(100) NOT NULL,
      issue_description TEXT NOT NULL,
      priority VARCHAR(50) DEFAULT 'Medium' CHECK(priority IN ('Low', 'Medium', 'High', 'Critical')),
      status VARCHAR(50) DEFAULT 'Open' CHECK(status IN ('Open', 'In Progress', 'Resolved', 'Closed')),
      ticket_type VARCHAR(50) DEFAULT 'Incident' CHECK(ticket_type IN ('Incident', 'Maintenance', 'Request')),
      photo_url TEXT,
      technician_notes TEXT,
      assigned_to VARCHAR(255),
      arrived_at TIMESTAMP,
      response_time_minutes INTEGER,
      work_time_minutes INTEGER,
      resolution_time_minutes INTEGER,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      resolved_at TIMESTAMP
    );
  `);

  // 4. Ticket activity logs
  await query(`
    CREATE TABLE IF NOT EXISTS ticket_logs (
      id SERIAL PRIMARY KEY,
      ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      action VARCHAR(255) NOT NULL,
      actor_name VARCHAR(255) NOT NULL,
      notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 5. Preventive Maintenance Schedules
  await query(`
    CREATE TABLE IF NOT EXISTS maintenance_schedules (
      id SERIAL PRIMARY KEY,
      title VARCHAR(255) NOT NULL,
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      frequency_days INTEGER NOT NULL DEFAULT 30,
      description TEXT,
      last_run_date VARCHAR(50),
      next_due_date VARCHAR(50) NOT NULL,
      is_active INTEGER DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 6. Notifications Table (Notifikasi Real-time)
  await query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      type VARCHAR(50) NOT NULL,
      title VARCHAR(255) NOT NULL,
      message TEXT NOT NULL,
      link_url VARCHAR(255),
      is_read BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 7. Asset Disposals (Barang Rusak Dibuang / Dimusnahkan)
  await query(`
    CREATE TABLE IF NOT EXISTS asset_disposals (
      id SERIAL PRIMARY KEY,
      bap_number VARCHAR(100) UNIQUE NOT NULL,
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      asset_tag VARCHAR(100) NOT NULL,
      asset_name VARCHAR(255) NOT NULL,
      department VARCHAR(150),
      reason TEXT NOT NULL,
      damage_level VARCHAR(50) DEFAULT 'Total Loss',
      disposal_method VARCHAR(100) DEFAULT 'Pemusnahan Fisik',
      status VARCHAR(50) DEFAULT 'Diajukan',
      proposed_by VARCHAR(255) NOT NULL,
      approved_by VARCHAR(255),
      executed_by VARCHAR(255),
      witness_name VARCHAR(255),
      photo_url TEXT,
      notes TEXT,
      disposal_date DATE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 8. Asset Disposal Items (Bundle / Multi-item scrap)
  await query(`
    CREATE TABLE IF NOT EXISTS asset_disposal_items (
      id SERIAL PRIMARY KEY,
      disposal_id INTEGER NOT NULL REFERENCES asset_disposals(id) ON DELETE CASCADE,
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      asset_tag VARCHAR(100) NOT NULL,
      asset_name VARCHAR(255) NOT NULL,
      department VARCHAR(150),
      category VARCHAR(100),
      damage_level VARCHAR(100) DEFAULT 'Total Loss',
      notes TEXT,
      is_verified_destroyed BOOLEAN DEFAULT FALSE,
      scanned_at TIMESTAMP,
      scanned_by VARCHAR(255),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Migration for Bundle BAP columns
  try {
    await query(`
      DO $$ 
      BEGIN 
        ALTER TABLE asset_disposals ALTER COLUMN asset_id DROP NOT NULL;
        ALTER TABLE asset_disposals ALTER COLUMN asset_tag DROP NOT NULL;
        ALTER TABLE asset_disposals ALTER COLUMN asset_name DROP NOT NULL;
      EXCEPTION WHEN OTHERS THEN NULL;
      END $$;
    `);
    await query(`ALTER TABLE asset_disposals ADD COLUMN IF NOT EXISTS bundle_title VARCHAR(255);`);
    await query(`ALTER TABLE asset_disposals ADD COLUMN IF NOT EXISTS total_items INTEGER DEFAULT 1;`);

    // Backfill existing single-item disposals to asset_disposal_items
    await query(`
      INSERT INTO asset_disposal_items (disposal_id, asset_id, asset_tag, asset_name, department, damage_level, notes, is_verified_destroyed)
      SELECT d.id, d.asset_id, d.asset_tag, d.asset_name, d.department, d.damage_level, d.notes, 
             CASE WHEN d.status = 'Dimusnahkan' THEN TRUE ELSE FALSE END
      FROM asset_disposals d
      WHERE d.asset_id IS NOT NULL 
        AND NOT EXISTS (SELECT 1 FROM asset_disposal_items i WHERE i.disposal_id = d.id);
    `);

    await query(`
      UPDATE asset_disposals d
      SET total_items = COALESCE((SELECT COUNT(*) FROM asset_disposal_items i WHERE i.disposal_id = d.id), 1)
      WHERE total_items IS NULL OR total_items = 0;
    `);
  } catch (err) {
    console.error('Migration warning (disposals bundle):', err.message);
  }

  // 9. Asset Disposal Activity Logs
  await query(`
    CREATE TABLE IF NOT EXISTS asset_disposal_logs (
      id SERIAL PRIMARY KEY,
      disposal_id INTEGER NOT NULL REFERENCES asset_disposals(id) ON DELETE CASCADE,
      action VARCHAR(255) NOT NULL,
      actor_name VARCHAR(255) NOT NULL,
      notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 10. Asset Loans (Peminjaman Perangkat IT / Handover)
  await query(`
    CREATE TABLE IF NOT EXISTS asset_loans (
      id SERIAL PRIMARY KEY,
      loan_number VARCHAR(100) UNIQUE NOT NULL,
      borrower_name VARCHAR(255) NOT NULL,
      borrower_department VARCHAR(150) NOT NULL,
      purpose VARCHAR(255) NOT NULL,
      loan_date DATE NOT NULL,
      due_date DATE NOT NULL,
      return_date DATE,
      status VARCHAR(50) NOT NULL DEFAULT 'Dipinjam' CHECK(status IN ('Dipinjam', 'Dikembalikan')),
      handover_by VARCHAR(255),
      borrower_signature TEXT,
      borrower_signature_name VARCHAR(255),
      return_received_by VARCHAR(255),
      return_signature TEXT,
      return_signature_name VARCHAR(255),
      notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS asset_loan_items (
      id SERIAL PRIMARY KEY,
      loan_id INTEGER NOT NULL REFERENCES asset_loans(id) ON DELETE CASCADE,
      asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
      asset_tag VARCHAR(100),
      asset_name VARCHAR(255),
      category VARCHAR(100),
      department VARCHAR(100),
      condition_notes TEXT,
      previous_status VARCHAR(50),
      is_returned BOOLEAN DEFAULT FALSE,
      returned_at TIMESTAMP,
      return_condition_notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS asset_loan_logs (
      id SERIAL PRIMARY KEY,
      loan_id INTEGER NOT NULL REFERENCES asset_loans(id) ON DELETE CASCADE,
      action VARCHAR(255) NOT NULL,
      actor_name VARCHAR(255) NOT NULL,
      notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 13. Spare Parts (Master inventory suku cadang perbaikan)
  await query(`
    CREATE TABLE IF NOT EXISTS spare_parts (
      id SERIAL PRIMARY KEY,
      part_code VARCHAR(100) UNIQUE NOT NULL,
      name VARCHAR(255) NOT NULL,
      category VARCHAR(100) NOT NULL DEFAULT 'Lainnya',
      unit VARCHAR(50) NOT NULL DEFAULT 'pcs',
      stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
      min_stock INTEGER NOT NULL DEFAULT 5,
      location VARCHAR(255),
      supplier VARCHAR(255),
      unit_price NUMERIC(14, 2) DEFAULT 0,
      notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS spare_part_movements (
      id SERIAL PRIMARY KEY,
      part_id INTEGER NOT NULL REFERENCES spare_parts(id) ON DELETE CASCADE,
      type VARCHAR(20) NOT NULL CHECK(type IN ('Masuk', 'Keluar')),
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      before_stock INTEGER NOT NULL,
      after_stock INTEGER NOT NULL,
      ticket_id INTEGER REFERENCES tickets(id) ON DELETE SET NULL,
      ticket_number VARCHAR(100),
      asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
      asset_tag VARCHAR(100),
      actor_name VARCHAR(255) NOT NULL,
      notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Migration: izinkan status aset "Dipinjam" pada database yang sudah ada
  try {
    await query(`ALTER TABLE assets DROP CONSTRAINT IF EXISTS assets_status_check;`);
    await query(`ALTER TABLE assets ADD CONSTRAINT assets_status_check CHECK(status IN ('Aktif', 'Rusak', 'Maintenance', 'Scrap', 'Dipinjam'));`);
  } catch (err) {
    console.error('Migration warning (asset loan status):', err.message);
  }

  // Performance Indexes
  await query(`CREATE INDEX IF NOT EXISTS idx_assets_tag ON assets(asset_tag);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_assets_status ON assets(status);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_tickets_number ON tickets(ticket_number);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_tickets_asset_id ON tickets(asset_id);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_maint_due_date ON maintenance_schedules(next_due_date);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_notif_is_read ON notifications(is_read);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_disposals_status ON asset_disposals(status);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_disposals_bap ON asset_disposals(bap_number);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_disp_items_disposal_id ON asset_disposal_items(disposal_id);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_disp_items_asset_tag ON asset_disposal_items(asset_tag);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_loans_number ON asset_loans(loan_number);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_loans_status ON asset_loans(status);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_loans_due_date ON asset_loans(due_date);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_loan_items_loan_id ON asset_loan_items(loan_id);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_loan_items_asset_tag ON asset_loan_items(asset_tag);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_spare_parts_code ON spare_parts(part_code);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_spare_movements_part_id ON spare_part_movements(part_id);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_spare_movements_ticket_id ON spare_part_movements(ticket_id);`);

  await seedData();
}

async function seedData() {
  // Seed Departments only if empty
  const deptRes = await query('SELECT COUNT(*) as count FROM departments');
  if (parseInt(deptRes.rows[0].count, 10) === 0) {
    await query(`
      INSERT INTO departments (name, code, description) VALUES 
      ('Finance / Keuangan', 'FIN', 'Unit Pengelolaan Anggaran, Pajak, dan Kasir'),
      ('HRD & Personalia', 'HRD', 'Unit Sumber Daya Manusia dan Administrasi Personalia'),
      ('Operasional & Layanan', 'OPS', 'Unit Pelayanan Pelanggan dan Front Office'),
      ('Marketing & Komunikasi', 'MKT', 'Unit Pemasaran, Promosi, dan Komunikasi Publik'),
      ('IT & Infrastruktur', 'IT', 'Unit Teknologi Informasi, Jaringan, dan Server'),
      ('Gudang & Logistik', 'LOG', 'Unit Distribusi Barang dan Inventory Gudang'),
      ('Direksi & Manajemen', 'MGT', 'Unit Pimpinan Perusahaan dan Manajerial')
    `);
    console.log('✅ [PostgreSQL] Seeded default departments / units');
  }

  // Seed Users only if empty
  const userRes = await query('SELECT COUNT(*) as count FROM users');
  if (parseInt(userRes.rows[0].count, 10) === 0) {
    await query(`
      INSERT INTO users (username, password, name, role) VALUES 
      ('admin', 'admin123', 'Budi Santoso (IT Manager)', 'admin'),
      ('teknisi', 'teknisi123', 'Rian Pratama (Staff IT)', 'technician')
    `);
    console.log('✅ [PostgreSQL] Seeded default users (admin & teknisi)');
  }
}

module.exports = {
  pool,
  query,
  initDb
};
