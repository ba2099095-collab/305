import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { db, CATEGORIES, hashPassword, verifyPassword, seedIfEmpty } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
const FEE_PERCENT = Number(process.env.PLATFORM_FEE_PERCENT ?? 5); // عمولة المنصة على قيمة المنتجات
const TZ_OFFSET_MS = 3 * 3600 * 1000; // توقيت السعودية UTC+3
const SLOT_HOURS = 2;

if (process.env.SEED !== '0' && seedIfEmpty()) {
  console.log('تمت إضافة بيانات تجريبية (حسابات الأسر: *@demo.sa، كلمة المرور demo1234)');
}

// ---------------- أدوات مساعدة ----------------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg, status = 400) => new HttpError(status, msg);

const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v));
const intIn = (v, min, max) => {
  const n = num(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};
const round2 = (n) => Math.round(n * 100) / 100;
const phoneOk = (p) => /^\+?\d{9,15}$/.test(p);
const normPhone = (p) => str(p, 20).replace(/[\s\-()]/g, '');
const timeOk = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const pad = (n) => String(n).padStart(2, '0');
const fromMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

// "الآن" بتوقيت الرياض ممثلاً كحقول UTC
const nowRiyadh = () => new Date(Date.now() + TZ_OFFSET_MS);
const dateStr = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

function genSlots(f) {
  const out = [];
  const end = toMin(f.slot_end);
  for (let s = toMin(f.slot_start); s + SLOT_HOURS * 60 <= end; s += SLOT_HOURS * 60) {
    out.push({ start: s, value: `${fromMin(s)}-${fromMin(s + SLOT_HOURS * 60)}` });
  }
  return out;
}

const ACTIVE_STATUSES = "('new','accepted','preparing','ready','delivered')";
function usedCapacity(familyId, date) {
  return db.prepare(`SELECT COUNT(*) c FROM orders WHERE family_id=? AND scheduled_date=? AND status IN ${ACTIVE_STATUSES}`).get(familyId, date).c;
}

// أيام الحجز المتاحة لأسرة (14 يوم قادمة) بناءً على ساعات التجهيز المطلوبة
function buildAvailability(f, leadHours) {
  const lead = Math.max(leadHours, f.min_lead_hours);
  const earliestMs = Date.now() + TZ_OFFSET_MS + lead * 3600 * 1000;
  const days = new Set(f.working_days.split(',').filter(Boolean).map(Number));
  const slots = genSlots(f);
  const today = nowRiyadh();
  const out = [];
  for (let i = 0; i < 14; i++) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i));
    const ds = dateStr(d);
    const working = days.has(d.getUTCDay());
    const remaining = Math.max(0, f.daily_capacity - usedCapacity(f.id, ds));
    const daySlots = slots.map((s) => {
      const slotMs = d.getTime() + s.start * 60000;
      return { value: s.value, ok: working && remaining > 0 && slotMs >= earliestMs };
    });
    out.push({ date: ds, weekday: d.getUTCDay(), working, remaining, full: working && remaining === 0, slots: daySlots });
  }
  return out;
}

function publicFamily(f, extra = {}) {
  return {
    id: f.id, name: f.name, category: f.category, category_label: CATEGORIES[f.category]?.label,
    city: f.city, bio: f.bio, emoji: f.emoji, color: f.color,
    allows_pickup: !!f.allows_pickup, allows_delivery: !!f.allows_delivery, delivery_fee: f.delivery_fee,
    is_open: !!f.is_open, min_lead_hours: f.min_lead_hours, working_days: f.working_days,
    slot_start: f.slot_start, slot_end: f.slot_end, ...extra,
  };
}

function ratingOf(familyId) {
  const r = db.prepare('SELECT COUNT(*) n, AVG(rating) a FROM reviews WHERE family_id=?').get(familyId);
  return { rating_count: r.n, rating_avg: r.n ? Math.round(r.a * 10) / 10 : null };
}

function orderWithItems(o) {
  const items = db.prepare('SELECT product_id, name, price, qty FROM order_items WHERE order_id=?').all(o.id);
  return { ...o, items };
}

// ---------------- الجلسات ----------------
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function getFamily(req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  const row = db.prepare(`SELECT f.* FROM sessions s JOIN families f ON f.id=s.family_id
    WHERE s.token=? AND s.created_at > datetime('now','-30 days')`).get(token);
  return row || null;
}
function startSession(req, res, familyId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, family_id) VALUES (?,?)').run(token, familyId);
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${30 * 86400}${secure}`);
}

// ---------------- تحديد المعدل (بسيط، في الذاكرة) ----------------
const hits = new Map();
function rateLimit(req, key, max, windowMs) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
  const k = `${key}:${ip}`;
  const now = Date.now();
  const arr = (hits.get(k) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) throw bad('محاولات كثيرة، حاول بعد قليل', 429);
  arr.push(now);
  hits.set(k, arr);
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some((t) => now - t < 3600e3)) hits.delete(k); }, 600e3).unref();

// ---------------- المسارات ----------------
const routes = [];
const route = (method, p, handler, opts = {}) =>
  routes.push({ method, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler, auth: !!opts.auth });

route('GET', '/api/meta', () => ({ categories: CATEGORIES, fee_percent: FEE_PERCENT }));

// --- حسابات الأسر ---
route('POST', '/api/auth/register', (c) => {
  rateLimit(c.req, 'register', 10, 3600e3);
  const b = c.body;
  const email = str(b.email, 120).toLowerCase();
  const password = typeof b.password === 'string' ? b.password : '';
  const name = str(b.name, 60), city = str(b.city, 40), bio = str(b.bio, 500);
  const phone = normPhone(b.phone), category = str(b.category, 20);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('البريد الإلكتروني غير صحيح');
  if (password.length < 8) throw bad('كلمة المرور لازم تكون 8 خانات على الأقل');
  if (name.length < 2) throw bad('اكتب اسم الأسرة / المشروع');
  if (!CATEGORIES[category]) throw bad('اختر نوع النشاط');
  if (city.length < 2) throw bad('اكتب المدينة');
  if (!phoneOk(phone)) throw bad('رقم الجوال غير صحيح');
  if (db.prepare('SELECT 1 FROM families WHERE email=?').get(email)) throw bad('هذا البريد مسجّل من قبل', 409);
  const colors = ['#b5541c', '#c2487a', '#d99a1e', '#6b4a8c', '#2f7d7a', '#3f7d3a'];
  const r = db.prepare(`INSERT INTO families (email,password_hash,name,category,city,bio,phone,emoji,color)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(email, hashPassword(password), name, category, city, bio, phone,
    CATEGORIES[category].emoji, colors[Math.floor(Math.random() * colors.length)]);
  startSession(c.req, c.res, r.lastInsertRowid);
  return { ok: true, id: Number(r.lastInsertRowid) };
});

route('POST', '/api/auth/login', (c) => {
  rateLimit(c.req, 'login', 15, 15 * 60e3);
  const email = str(c.body.email, 120).toLowerCase();
  const password = typeof c.body.password === 'string' ? c.body.password : '';
  const f = db.prepare('SELECT * FROM families WHERE email=?').get(email);
  if (!f || !verifyPassword(password, f.password_hash)) throw bad('البريد أو كلمة المرور غير صحيحة', 401);
  startSession(c.req, c.res, f.id);
  return { ok: true };
});

route('POST', '/api/auth/logout', (c) => {
  const token = parseCookies(c.req).sid;
  if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(token);
  c.res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  return { ok: true };
});

route('GET', '/api/me', (c) => {
  const f = getFamily(c.req);
  return f ? { family: { ...publicFamily(f), email: f.email, phone: f.phone } } : { family: null };
});

// --- تصفح الأسر ---
route('GET', '/api/families', (c) => {
  const { category, city, q } = c.query;
  const where = ['1=1'], args = [];
  if (category && CATEGORIES[category]) { where.push('category=?'); args.push(category); }
  if (city) { where.push('city=?'); args.push(city); }
  if (q) { where.push('(name LIKE ? OR bio LIKE ? OR id IN (SELECT family_id FROM products WHERE name LIKE ?))'); const l = `%${q.slice(0, 40)}%`; args.push(l, l, l); }
  const rows = db.prepare(`SELECT * FROM families WHERE ${where.join(' AND ')} ORDER BY is_open DESC, id`).all(...args);
  const cities = db.prepare('SELECT DISTINCT city FROM families ORDER BY city').all().map((r) => r.city);
  return {
    cities,
    families: rows.map((f) => publicFamily(f, {
      ...ratingOf(f.id),
      product_count: db.prepare('SELECT COUNT(*) c FROM products WHERE family_id=? AND available=1').get(f.id).c,
    })),
  };
});

route('GET', '/api/families/:id', (c) => {
  const f = db.prepare('SELECT * FROM families WHERE id=?').get(c.params.id);
  if (!f) throw bad('الأسرة غير موجودة', 404);
  const products = db.prepare('SELECT id,name,description,price,emoji,prep_hours,image_data FROM products WHERE family_id=? AND available=1 ORDER BY id').all(f.id);
  const reviews = db.prepare('SELECT customer_name,rating,comment,created_at FROM reviews WHERE family_id=? ORDER BY id DESC LIMIT 30').all(f.id);
  return { family: publicFamily(f, ratingOf(f.id)), products, reviews };
});

route('GET', '/api/families/:id/availability', (c) => {
  const f = db.prepare('SELECT * FROM families WHERE id=?').get(c.params.id);
  if (!f) throw bad('الأسرة غير موجودة', 404);
  const hours = intIn(c.query.hours ?? 0, 0, 720) ?? 0;
  return { days: buildAvailability(f, hours) };
});

// --- الطلبات (الزبون بدون حساب) ---
route('POST', '/api/orders', (c) => {
  rateLimit(c.req, 'order', 20, 3600e3);
  const b = c.body;
  const f = db.prepare('SELECT * FROM families WHERE id=?').get(intIn(b.family_id, 1, 1e9) ?? 0);
  if (!f) throw bad('الأسرة غير موجودة', 404);
  if (!f.is_open) throw bad('الأسرة لا تستقبل طلبات حالياً');

  const name = str(b.customer_name, 60), phone = normPhone(b.customer_phone);
  const address = str(b.customer_address, 300), notes = str(b.notes, 300);
  const method = str(b.method, 10);
  if (name.length < 2) throw bad('اكتب اسمك');
  if (!phoneOk(phone)) throw bad('رقم الجوال غير صحيح');
  if (method === 'pickup' && !f.allows_pickup) throw bad('الأسرة لا توفر الاستلام من المكان');
  if (method === 'delivery' && !f.allows_delivery) throw bad('الأسرة لا توفر التوصيل');
  if (method !== 'pickup' && method !== 'delivery') throw bad('اختر طريقة الاستلام');
  if (method === 'delivery' && address.length < 5) throw bad('اكتب عنوان التوصيل');

  if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 30) throw bad('السلة فاضية');
  const merged = new Map();
  for (const it of b.items) {
    const pid = intIn(it?.product_id, 1, 1e9), qty = intIn(it?.qty, 1, 50);
    if (!pid || !qty) throw bad('بيانات السلة غير صحيحة');
    merged.set(pid, (merged.get(pid) || 0) + qty);
  }
  const lines = [];
  let subtotal = 0, maxPrep = 0;
  for (const [pid, qty] of merged) {
    const p = db.prepare('SELECT * FROM products WHERE id=? AND family_id=? AND available=1').get(pid, f.id);
    if (!p) throw bad('أحد المنتجات لم يعد متوفراً، حدّث السلة');
    lines.push({ p, qty });
    subtotal += p.price * qty;
    maxPrep = Math.max(maxPrep, p.prep_hours);
  }

  // التحقق من الجدولة
  const date = str(b.scheduled_date, 10), slot = str(b.slot, 11);
  const day = buildAvailability(f, maxPrep).find((d) => d.date === date);
  if (!day) throw bad('اختر تاريخ خلال الأسبوعين القادمين');
  if (!day.working) throw bad('الأسرة لا تعمل في هذا اليوم');
  if (day.remaining <= 0) throw bad('اكتملت طلبات هذا اليوم، اختر يوماً آخر');
  const s = day.slots.find((x) => x.value === slot);
  if (!s || !s.ok) throw bad('هذا الموعد غير متاح، اختر موعداً آخر');

  subtotal = round2(subtotal);
  const delivery_fee = method === 'delivery' ? f.delivery_fee : 0;
  const platform_fee = round2(subtotal * FEE_PERCENT / 100);
  const total = round2(subtotal + delivery_fee);

  let code;
  for (let i = 0; i < 5; i++) {
    code = 'S' + crypto.randomInt(10000, 99999);
    if (!db.prepare('SELECT 1 FROM orders WHERE code=?').get(code)) break;
  }
  db.exec('BEGIN');
  try {
    const r = db.prepare(`INSERT INTO orders (code,family_id,customer_name,customer_phone,customer_address,method,subtotal,delivery_fee,platform_fee,total,scheduled_date,slot,notes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(code, f.id, name, phone, method === 'delivery' ? address : '', method, subtotal, delivery_fee, platform_fee, total, date, slot, notes);
    const ins = db.prepare('INSERT INTO order_items (order_id,product_id,name,price,qty) VALUES (?,?,?,?,?)');
    for (const { p, qty } of lines) ins.run(r.lastInsertRowid, p.id, p.name, p.price, qty);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { ok: true, code, total, scheduled_date: date, slot, family_name: f.name };
});

route('GET', '/api/orders/track', (c) => {
  rateLimit(c.req, 'track', 30, 15 * 60e3);
  const code = str(c.query.code, 12).toUpperCase(), phone = normPhone(c.query.phone);
  const o = db.prepare('SELECT * FROM orders WHERE code=? AND customer_phone=?').get(code, phone);
  if (!o) throw bad('ما لقينا طلب بهذا الرقم والجوال', 404);
  const f = db.prepare('SELECT name,phone,city FROM families WHERE id=?').get(o.family_id);
  const review = db.prepare('SELECT rating,comment FROM reviews WHERE order_id=?').get(o.id) || null;
  const { platform_fee, ...safe } = orderWithItems(o);
  return { order: safe, family: f, review };
});

route('POST', '/api/orders/review', (c) => {
  rateLimit(c.req, 'review', 20, 3600e3);
  const code = str(c.body.code, 12).toUpperCase(), phone = normPhone(c.body.phone);
  const rating = intIn(c.body.rating, 1, 5), comment = str(c.body.comment, 400);
  if (!rating) throw bad('اختر التقييم من 1 إلى 5');
  const o = db.prepare('SELECT * FROM orders WHERE code=? AND customer_phone=?').get(code, phone);
  if (!o) throw bad('الطلب غير موجود', 404);
  if (o.status !== 'delivered') throw bad('يمكن التقييم بعد تسليم الطلب');
  if (db.prepare('SELECT 1 FROM reviews WHERE order_id=?').get(o.id)) throw bad('سبق وقيّمت هذا الطلب', 409);
  db.prepare('INSERT INTO reviews (order_id,family_id,customer_name,rating,comment) VALUES (?,?,?,?,?)')
    .run(o.id, o.family_id, o.customer_name, rating, comment);
  return { ok: true };
});

// --- لوحة تحكم الأسرة ---
const NEXT = {
  new: ['accepted', 'rejected'],
  accepted: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['delivered'],
};

route('GET', '/api/my/orders', (c) => {
  const status = str(c.query.status, 12);
  let rows;
  if (status === 'active') rows = db.prepare("SELECT * FROM orders WHERE family_id=? AND status IN ('new','accepted','preparing','ready') ORDER BY scheduled_date, slot, id").all(c.family.id);
  else if (status === 'done') rows = db.prepare("SELECT * FROM orders WHERE family_id=? AND status IN ('delivered','rejected','cancelled') ORDER BY id DESC LIMIT 100").all(c.family.id);
  else rows = db.prepare('SELECT * FROM orders WHERE family_id=? ORDER BY id DESC LIMIT 100').all(c.family.id);
  return { orders: rows.map(orderWithItems), next: NEXT };
}, { auth: true });

route('PATCH', '/api/my/orders/:id', (c) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=? AND family_id=?').get(c.params.id, c.family.id);
  if (!o) throw bad('الطلب غير موجود', 404);
  const status = str(c.body.status, 12);
  if (!(NEXT[o.status] || []).includes(status)) throw bad('لا يمكن تغيير الحالة إلى هذا الخيار');
  db.prepare('UPDATE orders SET status=? WHERE id=?').run(status, o.id);
  return { ok: true };
}, { auth: true });

route('GET', '/api/my/stats', (c) => {
  const id = c.family.id;
  const one = (sql) => db.prepare(sql).get(id);
  const s = one("SELECT COUNT(*) n FROM orders WHERE family_id=? AND status='new'").n;
  const done = one("SELECT COUNT(*) n, COALESCE(SUM(subtotal),0) sales, COALESCE(SUM(platform_fee),0) fees, COALESCE(SUM(delivery_fee),0) del FROM orders WHERE family_id=? AND status='delivered'");
  return {
    new_orders: s, delivered: done.n, sales: round2(done.sales), platform_fees: round2(done.fees),
    net: round2(done.sales - done.fees + done.del), fee_percent: FEE_PERCENT, ...ratingOf(id),
  };
}, { auth: true });

route('GET', '/api/my/profile', (c) => {
  const f = c.family;
  return { profile: { ...publicFamily(f), email: f.email, phone: f.phone, daily_capacity: f.daily_capacity } };
}, { auth: true });

route('PUT', '/api/my/profile', (c) => {
  const b = c.body, f = c.family;
  const name = str(b.name, 60), city = str(b.city, 40), bio = str(b.bio, 500), phone = normPhone(b.phone);
  const emoji = str(b.emoji, 8) || f.emoji;
  const days = Array.isArray(b.working_days) ? [...new Set(b.working_days.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort() : null;
  const cap = intIn(b.daily_capacity, 1, 200), lead = intIn(b.min_lead_hours, 0, 168);
  const fee = num(b.delivery_fee);
  const ss = str(b.slot_start, 5), se = str(b.slot_end, 5);
  if (name.length < 2) throw bad('اكتب اسم الأسرة');
  if (city.length < 2) throw bad('اكتب المدينة');
  if (!phoneOk(phone)) throw bad('رقم الجوال غير صحيح');
  if (!days || !days.length) throw bad('اختر يوم عمل واحد على الأقل');
  if (!cap) throw bad('الحد اليومي للطلبات بين 1 و200');
  if (lead === null) throw bad('أقل مدة تجهيز غير صحيحة');
  if (!Number.isFinite(fee) || fee < 0 || fee > 500) throw bad('رسوم التوصيل غير صحيحة');
  if (!timeOk(ss) || !timeOk(se) || toMin(se) - toMin(ss) < SLOT_HOURS * 60) throw bad(`وقت الدوام لازم يكون ${SLOT_HOURS} ساعات على الأقل`);
  const pickup = b.allows_pickup ? 1 : 0, delivery = b.allows_delivery ? 1 : 0;
  if (!pickup && !delivery) throw bad('فعّل الاستلام أو التوصيل على الأقل');
  db.prepare(`UPDATE families SET name=?,city=?,bio=?,phone=?,emoji=?,working_days=?,daily_capacity=?,min_lead_hours=?,
    delivery_fee=?,slot_start=?,slot_end=?,allows_pickup=?,allows_delivery=?,is_open=? WHERE id=?`)
    .run(name, city, bio, phone, emoji, days.join(','), cap, lead, round2(fee), ss, se, pickup, delivery, b.is_open ? 1 : 0, f.id);
  return { ok: true };
}, { auth: true });

function productInput(b) {
  const name = str(b.name, 80), description = str(b.description, 300), emoji = str(b.emoji, 8) || '🍽️';
  const price = num(b.price), prep = intIn(b.prep_hours, 0, 720);
  if (name.length < 2) throw bad('اكتب اسم المنتج');
  if (!Number.isFinite(price) || price <= 0 || price > 100000) throw bad('السعر غير صحيح');
  if (prep === null) throw bad('مدة التجهيز غير صحيحة (بالساعات)');
  const image_data = typeof b.image_data === 'string' ? b.image_data : '';
  if (image_data && (!/^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/.test(image_data) || image_data.length > 650000)) throw bad('الصورة غير صالحة أو حجمها كبير؛ اختر صورة أصغر');
  return { name, description, emoji, price: round2(price), prep, available: b.available === false ? 0 : 1, image_data };
}
route('GET', '/api/my/products', (c) => ({ products: db.prepare('SELECT * FROM products WHERE family_id=? ORDER BY id DESC').all(c.family.id) }), { auth: true });
route('POST', '/api/my/products', (c) => {
  const p = productInput(c.body);
  if (db.prepare('SELECT COUNT(*) c FROM products WHERE family_id=?').get(c.family.id).c >= 100) throw bad('وصلت للحد الأعلى للمنتجات');
  const r = db.prepare('INSERT INTO products (family_id,name,description,price,emoji,prep_hours,available,image_data) VALUES (?,?,?,?,?,?,?,?)')
    .run(c.family.id, p.name, p.description, p.price, p.emoji, p.prep, p.available, p.image_data);
  return { ok: true, id: Number(r.lastInsertRowid) };
}, { auth: true });
route('PUT', '/api/my/products/:id', (c) => {
  const p = productInput(c.body);
  const r = db.prepare('UPDATE products SET name=?,description=?,price=?,emoji=?,prep_hours=?,available=?,image_data=? WHERE id=? AND family_id=?')
    .run(p.name, p.description, p.price, p.emoji, p.prep, p.available, p.image_data, c.params.id, c.family.id);
  if (!r.changes) throw bad('المنتج غير موجود', 404);
  return { ok: true };
}, { auth: true });
route('DELETE', '/api/my/products/:id', (c) => {
  // الطلبات القديمة تحتفظ باسم وسعر المنتج في order_items، فالحذف آمن
  const r = db.prepare('DELETE FROM products WHERE id=? AND family_id=?').run(c.params.id, c.family.id);
  if (!r.changes) throw bad('المنتج غير موجود', 404);
  return { ok: true };
}, { auth: true });

// ---------------- الخادم ----------------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (ch) => { size += ch.length; if (size > 1e6) { reject(bad('الطلب كبير جداً', 413)); req.destroy(); } else chunks.push(ch); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(v && typeof v === 'object' ? v : {}); }
      catch { reject(bad('صيغة البيانات غير صحيحة')); }
    });
    req.on('error', reject);
  });
}

function send(res, status, obj) {
  const data = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(data);
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('غير موجود'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buf);
  });
}

export const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
      return serveStatic(req, res, url.pathname);
    }
    const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
    if (!r) throw bad('المسار غير موجود', 404);

    const mutating = req.method !== 'GET';
    if (mutating && !(req.headers['content-type'] || '').includes('application/json')) throw bad('نوع المحتوى غير مدعوم', 415);
    const body = mutating ? await readBody(req) : {};
    const family = getFamily(req);
    if (r.auth && !family) throw bad('سجّل دخولك أولاً', 401);

    const params = url.pathname.match(r.re).groups || {};
    const result = r.handler({ req, res, params, query: Object.fromEntries(url.searchParams), body, family });
    send(res, 200, result);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    console.error(e);
    send(res, 500, { error: 'صار خطأ في الخادم' });
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, () => console.log(`سفرة تعمل على http://localhost:${PORT}`));
}
