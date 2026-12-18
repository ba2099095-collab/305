import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const db = new DatabaseSync(process.env.DB_PATH || path.join(__dirname, 'sufra.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

export const CATEGORIES = {
  food:    { label: 'أكل وطبخ بيتي',   emoji: '🍲' },
  sweets:  { label: 'حلويات ومعجنات',  emoji: '🧁' },
  perfume: { label: 'عطور وبخور',      emoji: '🪔' },
  crafts:  { label: 'حرف يدوية وأزياء', emoji: '🧵' },
};

db.exec(`
CREATE TABLE IF NOT EXISTS families (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  city TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '🏠',
  color TEXT NOT NULL DEFAULT '#2f6f4f',
  working_days TEXT NOT NULL DEFAULT '0,1,2,3,4,6',
  daily_capacity INTEGER NOT NULL DEFAULT 8,
  min_lead_hours INTEGER NOT NULL DEFAULT 3,
  slot_start TEXT NOT NULL DEFAULT '10:00',
  slot_end TEXT NOT NULL DEFAULT '22:00',
  allows_pickup INTEGER NOT NULL DEFAULT 1,
  allows_delivery INTEGER NOT NULL DEFAULT 1,
  delivery_fee REAL NOT NULL DEFAULT 10,
  is_open INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL,
  emoji TEXT NOT NULL DEFAULT '🍽️',
  prep_hours INTEGER NOT NULL DEFAULT 2,
  available INTEGER NOT NULL DEFAULT 1,
  image_data TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  family_id INTEGER NOT NULL REFERENCES families(id),
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_address TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL,
  subtotal REAL NOT NULL,
  delivery_fee REAL NOT NULL DEFAULT 0,
  platform_fee REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  scheduled_date TEXT NOT NULL,
  slot TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_orders_family_date ON orders(family_id, scheduled_date);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER,
  name TEXT NOT NULL,
  price REAL NOT NULL,
  qty INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  rating INTEGER NOT NULL,
  comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
// ترقية آمنة لقواعد البيانات المنشأة بإصدارات أقدم.
const productCols = db.prepare('PRAGMA table_info(products)').all().map((c) => c.name);
if (!productCols.includes('image_data')) db.exec("ALTER TABLE products ADD COLUMN image_data TEXT NOT NULL DEFAULT ''");

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
export function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(password, salt, 64);
  const orig = Buffer.from(hash, 'hex');
  return orig.length === test.length && crypto.timingSafeEqual(orig, test);
}

// ---------- بيانات تجريبية (تُضاف فقط لو القاعدة فاضية) ----------
export function seedIfEmpty() {
  if (db.prepare('SELECT COUNT(*) c FROM families').get().c > 0) return false;
  const pw = hashPassword('demo1234');
  const insF = db.prepare(`INSERT INTO families
    (email,password_hash,name,category,city,bio,phone,emoji,color,working_days,daily_capacity,min_lead_hours,slot_start,slot_end,allows_pickup,allows_delivery,delivery_fee)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insP = db.prepare('INSERT INTO products (family_id,name,description,price,emoji,prep_hours) VALUES (?,?,?,?,?,?)');
  const fams = [
    ['umsaad@demo.sa', 'مطبخ أم سعد', 'food', 'الرياض', 'أكلات نجدية أصيلة على أصولها: كبسة، مرقوق، جريش. كل شيء يتحضر طازج يوم الطلب.', '0500000001', '🍲', '#b5541c', '0,1,2,3,4,6', 6, 5, '11:00', '21:00', 1, 1, 15, [
      ['كبسة لحم (تكفي 4)', 'أرز بسمتي مع لحم غنم طري وبهارات البيت', 120, '🍛', 4],
      ['مرقوق', 'مرقوق باللحم والخضار، وجبة تكفي 3', 85, '🥘', 3],
      ['جريش بالدجاج', 'جريش مطبوخ على نار هادئة', 70, '🍲', 3],
      ['سمبوسة (30 حبة)', 'محشية لحم أو جبن، تتجهز مقلية أو مجمدة', 60, '🥟', 6]]],
    ['hlawiyat@demo.sa', 'حلويات نورة', 'sweets', 'جدة', 'كيك وحلويات مناسبات بتصميم حسب الطلب، وكل القطع بدون مواد حافظة.', '0500000002', '🧁', '#c2487a', '0,1,2,3,4,5,6', 5, 24, '10:00', '20:00', 1, 1, 20, [
      ['كيك الكراميل المملح', 'كيك طبقات حجم وسط (8 أشخاص)', 150, '🍰', 24],
      ['علبة كوكيز (12 حبة)', 'كوكيز شوكولاتة بلجيكية', 55, '🍪', 12],
      ['صندوق حلى مشكّل', 'تشكيلة حلى فردية 12 قطعة للضيافة', 110, '🧁', 24]]],
    ['maajeen@demo.sa', 'معجنات الجازي', 'sweets', 'الدمام', 'معجنات مالحة وحلوة طازجة، فطائر وعجينة ومناقيش للفطور والعزايم.', '0500000003', '🥐', '#d99a1e', '0,1,2,3,4,6', 10, 3, '07:00', '17:00', 1, 1, 12, [
      ['صينية فطاير مشكّلة (20 حبة)', 'جبن وزعتر ولحم', 75, '🥧', 3],
      ['كرواسون زبدة (10)', 'مخبوز صباح اليوم', 45, '🥐', 3],
      ['خبز بر بالسمسم', 'خبز بيتي صحي', 18, '🍞', 2]]],
    ['oud@demo.sa', 'بخور وعطر الديرة', 'perfume', 'الرياض', 'مباخر ودهن عود وعطور مخلوطة يدوياً، وتغليف مناسب للهدايا.', '0500000004', '🪔', '#6b4a8c', '0,1,2,3,4,6', 12, 24, '12:00', '22:00', 1, 1, 15, [
      ['بخور عود معطر (50 غرام)', 'خلطة خاصة', 90, '🪵', 24],
      ['دهن عود مخلوط (3 مل)', 'ثبات عالي', 180, '🧴', 24],
      ['طقم هدية بخور + مبخرة', 'مغلف جاهز للإهداء', 140, '🎁', 48]]],
    ['hirafy@demo.sa', 'أنامل الحرفية', 'crafts', 'أبها', 'سدو وخيوط وتطريز يدوي بنقوش الجنوب: مفارش وحقائب وإكسسوارات.', '0500000005', '🧵', '#2f7d7a', '0,1,2,3,4', 4, 72, '09:00', '18:00', 1, 0, 0, [
      ['مفرش سدو (حجم وسط)', 'صناعة يدوية بالكامل', 220, '🧶', 72],
      ['حقيبة تطريز يدوي', 'قماش قطني وتطريز تراثي', 160, '👜', 72],
      ['سوار خيوط مشغول (3)', 'ألوان حسب الطلب', 35, '📿', 48]]],
    ['bayt@demo.sa', 'بيت الطبخ الشرقي', 'food', 'الخبر', 'مأكولات شامية ومشاوي منزلية، ووجبات اشتراك أسبوعية للموظفين.', '0500000006', '🥙', '#3f7d3a', '0,1,2,3,4,5,6', 8, 4, '11:00', '22:00', 1, 1, 14, [
      ['وجبة كبة وتبولة', 'وجبة تكفي شخصين', 48, '🥗', 3],
      ['ورق عنب (50 حبة)', 'محشي بالزيت والليمون', 65, '🍃', 4],
      ['مشاوي دجاج بيتي', 'مع أرز وسلطة', 55, '🍗', 3]]],
  ];
  db.exec('BEGIN');
  try {
    for (const f of fams) {
      const [email, name, cat, city, bio, phone, emoji, color, days, cap, lead, s, e, pu, de, fee, prods] = [f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7], f[8], f[9], f[10], f[11], f[12], f[13], f[14], f[15], f[16]];
      const r = insF.run(email, pw, name, cat, city, bio, phone, emoji, color, days, cap, lead, s, e, pu, de, fee);
      for (const p of prods) insP.run(r.lastInsertRowid, ...p);
    }
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return true;
}
