require('dotenv').config();
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;
const jwtSecret = process.env.JWT_SECRET;
const adminPassword = process.env.ADMIN_PASSWORD;

if (process.env.NODE_ENV === 'production' && (!jwtSecret || !adminPassword)) {
  console.error('Missing JWT_SECRET or ADMIN_PASSWORD environment variables');
  process.exit(1);
}

const crypto = require('crypto');
// Never ship a default secret/password: in development, generate throwaway ones.
const resolvedJwtSecret = jwtSecret || crypto.randomBytes(32).toString('hex');
const resolvedAdminPassword = adminPassword || crypto.randomBytes(6).toString('hex');
if (!adminPassword) console.warn('DEV ONLY - temporary admin password:', resolvedAdminPassword);
const safeEqual = (a, b) => {
  const x = crypto.createHash('sha256').update(a).digest();
  const y = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(x, y);
};
const loginFails = new Map(); // ip -> { n, until }
const dbFile = process.env.DB_FILE
  ? path.resolve(process.env.DB_FILE)
  : path.resolve(__dirname, 'inventory.db');
fs.mkdirSync(path.dirname(dbFile), { recursive: true });
const db = new Database(dbFile);

app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map(value => value.trim()) : true }));
app.use(express.json({ limit: '2mb' }));
// Serve only the app page (never server.js, the database or other project files).
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'home.html')));

db.exec(`
CREATE TABLE IF NOT EXISTS products (
  ref TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  cond TEXT NOT NULL,
  price REAL NOT NULL DEFAULT 0,
  initial_stock REAL NOT NULL DEFAULT 0,
  reorder_level REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS restocks (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  supplier TEXT NOT NULL,
  ref TEXT NOT NULL,
  name TEXT NOT NULL,
  qty REAL NOT NULL,
  unit_cost REAL NOT NULL,
  notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(ref) REFERENCES products(ref)
);
CREATE TABLE IF NOT EXISTS factures (
  facture_num TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  client TEXT NOT NULL,
  vendeur TEXT,
  caissier TEXT,
  total REAL NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  facture_num TEXT NOT NULL,
  ref TEXT NOT NULL,
  name TEXT NOT NULL,
  qty REAL NOT NULL,
  price REAL NOT NULL,
  cond TEXT,
  FOREIGN KEY(facture_num) REFERENCES factures(facture_num)
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  details TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

function authAdmin(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    const payload = jwt.verify(token, resolvedJwtSecret);
    if (payload.role !== 'admin') throw new Error('Invalid role');
    next();
  } catch (_) {
    res.status(401).json({ error: 'Invalid or expired session' });
  }
}

function audit(action, details) {
  db.prepare('INSERT INTO audit_log(action, details) VALUES (?, ?)').run(action, JSON.stringify(details || {}));
}

function getState() {
  const products = db.prepare('SELECT ref, name, cond, price, initial_stock AS initialStock, reorder_level AS reorderLevel FROM products ORDER BY name').all();
  const restocks = db.prepare('SELECT id, date, supplier, ref, name, qty, unit_cost AS unitCost, notes FROM restocks ORDER BY date DESC, created_at DESC').all();
  const factures = db.prepare('SELECT facture_num AS factureNum, date, client, vendeur, caissier, total FROM factures ORDER BY created_at DESC').all()
    .map(f => ({
      ...f,
      items: db.prepare('SELECT ref, name, qty, price, cond FROM invoice_items WHERE facture_num = ?').all(f.factureNum)
    }));
  return { products, restocks, factures };
}

function getPublicState() {
  const products = db.prepare('SELECT ref, name, cond, price FROM products ORDER BY name').all()
    .map(p => ({ ...p, initialStock: 0, reorderLevel: 0 }));
  const factures = db.prepare('SELECT facture_num AS factureNum, date, client, vendeur, caissier, total FROM factures ORDER BY created_at DESC').all()
    .map(f => ({
      ...f,
      items: db.prepare('SELECT ref, name, qty, price, cond FROM invoice_items WHERE facture_num = ?').all(f.factureNum)
    }));
  return { products, restocks: [], factures };
}

app.post('/api/auth/login', (req, res) => {
  const rec = loginFails.get(req.ip) || { n: 0, until: 0 };
  if (rec.until > Date.now()) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  const password = String((req.body && req.body.password) || '');
  if (!safeEqual(password, resolvedAdminPassword)) {
    rec.n += 1;
    if (rec.n >= 5) { rec.until = Date.now() + 10 * 60 * 1000; rec.n = 0; }
    loginFails.set(req.ip, rec);
    return res.status(401).json({ error: 'Incorrect administrator password' });
  }
  loginFails.delete(req.ip);
  const token = jwt.sign({ role: 'admin' }, resolvedJwtSecret, { expiresIn: '8h' });
  audit('admin.login', { success: true });
  res.json({ token });
});

app.get('/api/state', (req, res) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (token) {
    try {
      const payload = jwt.verify(token, resolvedJwtSecret);
      if (payload.role === 'admin') return res.json(getState());
    } catch (_) {}
  }
  res.json(getPublicState());
});

app.post('/api/admin/products', authAdmin, (req, res) => {
  const { ref, name, cond, price, initialStock, reorderLevel } = req.body;
  if (!ref || !name) return res.status(400).json({ error: 'Reference and name are required' });
  try {
    db.prepare(`INSERT INTO products(ref,name,cond,price,initial_stock,reorder_level) VALUES(?,?,?,?,?,?)`)
      .run(String(ref).trim().toUpperCase(), String(name).trim().toUpperCase(), cond || 'UNITÉ', Number(price || 0), Number(initialStock || 0), Number(reorderLevel || 0));
    audit('product.created', { ref, name, cond, price, initialStock, reorderLevel });
    res.status(201).json(getState());
  } catch (error) {
    res.status(409).json({ error: 'Product reference already exists' });
  }
});

app.put('/api/admin/products/:ref', authAdmin, (req, res) => {
  const ref = String(req.params.ref).toUpperCase();
  const product = db.prepare('SELECT * FROM products WHERE ref = ?').get(ref);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  const fields = {
    price: req.body.price,
    initialStock: req.body.initialStock,
    reorderLevel: req.body.reorderLevel
  };
  if (fields.price !== undefined) db.prepare('UPDATE products SET price=? WHERE ref=?').run(Number(fields.price), ref);
  if (fields.initialStock !== undefined) db.prepare('UPDATE products SET initial_stock=? WHERE ref=?').run(Number(fields.initialStock), ref);
  if (fields.reorderLevel !== undefined) db.prepare('UPDATE products SET reorder_level=? WHERE ref=?').run(Number(fields.reorderLevel), ref);
  audit('product.updated', { ref, fields });
  res.json(getState());
});

app.post('/api/admin/restocks', authAdmin, (req, res) => {
  const { date, supplier, ref, qty, unitCost, notes } = req.body;
  if (!ref || !date || !supplier) return res.status(400).json({ error: 'Date, supplier and product are required' });
  const product = db.prepare('SELECT name FROM products WHERE ref=?').get(String(ref).toUpperCase());
  if (!product) return res.status(404).json({ error: 'Product not found' });
  if (Number(qty) <= 0) return res.status(400).json({ error: 'Quantity must be positive' });
  const id = 'RST-' + Date.now();
  db.prepare('INSERT INTO restocks(id,date,supplier,ref,name,qty,unit_cost,notes) VALUES(?,?,?,?,?,?,?,?)')
    .run(id, date, String(supplier).toUpperCase(), String(ref).toUpperCase(), product.name, Number(qty), Number(unitCost || 0), notes || '');
  audit('stock.restocked', { ref, qty, unitCost, supplier });
  res.status(201).json(getState());
});

app.post('/api/sales', (req, res) => {
  const { factureNum, date, vendeur, caissier, items } = req.body;
  if (!factureNum || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Facture number and items are required' });
  }
  if (db.prepare('SELECT 1 FROM factures WHERE facture_num=?').get(String(factureNum))) {
    return res.status(409).json({ error: 'Invoice number already exists' });
  }

  const state = getState();
  for (const item of items) {
    const product = state.products.find(p => p.ref === item.ref);
    if (!product) return res.status(404).json({ error: `Product ${item.ref} not found` });
    const restockQty = state.restocks.filter(r => r.ref === item.ref).reduce((sum, r) => sum + Number(r.qty), 0);
    const soldQty = state.factures.flatMap(f => f.items).filter(i => i.ref === item.ref).reduce((sum, i) => sum + Number(i.qty), 0);
    const current = Number(product.initialStock) + restockQty - soldQty;
    if (Number(item.qty) > current) return res.status(400).json({ error: `Insufficient stock for ${product.name}` });
  }

  const total = items.reduce((sum, item) => sum + Number(item.qty) * Number(item.price), 0);
  const saveInvoice = db.transaction(() => {
    db.prepare('INSERT INTO factures(facture_num,date,client,vendeur,caissier,total) VALUES(?,?,?,?,?,?)')
      .run(String(factureNum), date, '', String(vendeur).toUpperCase(), String(caissier).toUpperCase(), total);
    const insertItem = db.prepare('INSERT INTO invoice_items(facture_num,ref,name,qty,price,cond) VALUES(?,?,?,?,?,?)');
    for (const item of items) {
      insertItem.run(String(factureNum), item.ref, item.name, Number(item.qty), Number(item.price), item.cond);
    }
  });
  saveInvoice();
  audit('invoice.created', { factureNum, total, itemCount: items.length });
  res.status(201).json(getState());
});

app.get('/api/audit', authAdmin, (_req, res) => {
  res.json(db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 200').all());
});

app.get('/health', (_req, res) => {
  res.json({ ok: true, database: path.basename(dbFile) });
});

app.listen(port, '0.0.0.0', () => console.log(`ETS PerahGroup server running on port ${port}`));