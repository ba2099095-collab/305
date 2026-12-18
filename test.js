// اختبار شامل للمسارات الأساسية: node test.js
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

process.env.DB_PATH = path.join(os.tmpdir(), `sufra-test-${Date.now()}.db`);
const { server } = await import('./server.js');
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}`;

let cookie = '';
async function call(method, url, body, useCookie = false) {
  const res = await fetch(base + url, {
    method,
    headers: { ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(useCookie && cookie ? { Cookie: cookie } : {}) },
    body: method !== 'GET' ? JSON.stringify(body || {}) : undefined,
  });
  const sc = res.headers.get('set-cookie');
  if (sc && useCookie) cookie = sc.split(';')[0];
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
let passed = 0;
const t = async (name, fn) => { try { await fn(); passed++; console.log('✔', name); } catch (e) { console.error('✘', name, '\n  ', e.message); process.exitCode = 1; } };

await t('الصفحة الرئيسية تُخدم', async () => {
  const r = await fetch(base + '/'); assert.equal(r.status, 200); assert.match(await r.text(), /سفرة/);
});
await t('منع الخروج من مجلد public', async () => {
  const r = await fetch(base + '/..%2fserver.js'); assert.notEqual((await r.text()).includes('createServer'), true);
});
await t('قائمة الأسر والبيانات التجريبية', async () => {
  const { data } = await call('GET', '/api/families'); assert.equal(data.families.length, 6);
  const f = (await call('GET', '/api/families?category=perfume')).data.families; assert.equal(f.length, 1);
  assert.equal((await call('GET', '/api/families?q=كبسة')).data.families.length, 1);
});

const fam = (await call('GET', '/api/families/1')).data;
await t('المواعيد المتاحة تحترم ساعات التجهيز', async () => {
  const { data } = await call('GET', '/api/families/2/availability?hours=24');
  assert.equal(data.days.length, 14);
  const first = data.days.find((d) => d.slots.some((s) => s.ok));
  assert.ok(first, 'لازم يكون فيه موعد');
  // أول يوم لا يمكن أن يكون خلال أقل من 24 ساعة
  assert.ok(data.days[0].slots.every((s) => !s.ok));
});

let order, slot;
await t('إنشاء طلب مجدول', async () => {
  const av = (await call('GET', '/api/families/1/availability?hours=4')).data.days;
  const day = av.find((d) => d.slots.some((s) => s.ok)); slot = day.slots.find((s) => s.ok).value;
  const { status, data } = await call('POST', '/api/orders', {
    family_id: 1, items: [{ product_id: 1, qty: 1 }, { product_id: 2, qty: 2 }], customer_name: 'سارة', customer_phone: '0555555555',
    customer_address: 'الرياض حي النرجس', method: 'delivery', scheduled_date: day.date, slot,
  });
  assert.equal(status, 200, JSON.stringify(data)); order = { ...data, date: day.date };
  assert.equal(data.total, 120 + 85 * 2 + 15);
});
await t('رفض موعد في الماضي أو خارج الدوام', async () => {
  const r = await call('POST', '/api/orders', { family_id: 1, items: [{ product_id: 1, qty: 1 }], customer_name: 'سارة', customer_phone: '0555555555', method: 'pickup', scheduled_date: '2020-01-01', slot });
  assert.equal(r.status, 400);
});
await t('رفض سعر مفروض من العميل (السعر من الخادم)', async () => {
  const r = await call('POST', '/api/orders', { family_id: 1, items: [{ product_id: 1, qty: 1, price: 1 }], customer_name: 'سارة', customer_phone: '0555555555', method: 'pickup', scheduled_date: order.date, slot });
  assert.equal(r.status, 200); assert.equal(r.data.total, 120);
});
await t('رفض منتج من أسرة ثانية', async () => {
  const r = await call('POST', '/api/orders', { family_id: 1, items: [{ product_id: 5, qty: 1 }], customer_name: 'سارة', customer_phone: '0555555555', method: 'pickup', scheduled_date: order.date, slot });
  assert.equal(r.status, 400);
});
await t('تتبع الطلب يتطلب الجوال الصحيح', async () => {
  assert.equal((await call('GET', `/api/orders/track?code=${order.code}&phone=0500000000`)).status, 404);
  const r = await call('GET', `/api/orders/track?code=${order.code}&phone=0555555555`);
  assert.equal(r.status, 200); assert.equal(r.data.order.status, 'new'); assert.equal(r.data.order.platform_fee, undefined);
});
await t('لوحة الأسرة تتطلب تسجيل دخول', async () => {
  assert.equal((await call('GET', '/api/my/orders')).status, 401);
});
await t('تسجيل دخول خاطئ وصحيح', async () => {
  assert.equal((await call('POST', '/api/auth/login', { email: 'umsaad@demo.sa', password: 'wrong' })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { email: 'umsaad@demo.sa', password: 'demo1234' }, true)).status, 200);
});
await t('الأسرة ترى طلباتها وتغيّر الحالة بالترتيب فقط', async () => {
  const { data } = await call('GET', '/api/my/orders?status=active', null, true); assert.equal(data.orders.length, 2);
  const id = data.orders.find((o) => o.code === order.code).id;
  assert.equal((await call('PATCH', `/api/my/orders/${id}`, { status: 'delivered' }, true)).status, 400);
  for (const s of ['accepted', 'preparing', 'ready', 'delivered']) assert.equal((await call('PATCH', `/api/my/orders/${id}`, { status: s }, true)).status, 200);
});
await t('التقييم بعد التسليم ومرة واحدة', async () => {
  assert.equal((await call('POST', '/api/orders/review', { code: order.code, phone: '0555555555', rating: 5, comment: 'ممتاز' })).status, 200);
  assert.equal((await call('POST', '/api/orders/review', { code: order.code, phone: '0555555555', rating: 4 })).status, 409);
  assert.equal((await call('GET', '/api/families/1')).data.family.rating_avg, 5);
});
await t('الإحصائيات والعمولة', async () => {
  const { data } = await call('GET', '/api/my/stats', null, true);
  assert.equal(data.delivered, 1); assert.equal(data.sales, 290); assert.equal(data.platform_fees, 14.5); assert.equal(data.net, 290 - 14.5 + 15);
});
await t('الحد اليومي للطلبات', async () => {
  await call('PUT', '/api/my/profile', { name: 'مطبخ أم سعد', city: 'الرياض', bio: '', phone: '0500000001', emoji: '🍲', working_days: [0, 1, 2, 3, 4, 5, 6], daily_capacity: 1, min_lead_hours: 0, delivery_fee: 15, slot_start: '00:00', slot_end: '23:00', allows_pickup: true, allows_delivery: true, is_open: true }, true);
  const av = (await call('GET', '/api/families/1/availability?hours=3')).data.days;
  const d = av.find((x) => x.slots.some((s) => s.ok) && x.remaining === 1);
  const mk = () => call('POST', '/api/orders', { family_id: 1, items: [{ product_id: 3, qty: 1 }], customer_name: 'خالد', customer_phone: '0566666666', method: 'pickup', scheduled_date: d.date, slot: d.slots.find((s) => s.ok).value });
  assert.equal((await mk()).status, 200); assert.equal((await mk()).status, 400);
});
await t('إدارة المنتجات (إضافة/تعديل/حذف)', async () => {
  const add = await call('POST', '/api/my/products', { name: 'قرصان', price: 40, prep_hours: 3 }, true); assert.equal(add.status, 200);
  assert.equal((await call('PUT', `/api/my/products/${add.data.id}`, { name: 'قرصان', price: 45, prep_hours: 3 }, true)).status, 200);
  assert.equal((await call('POST', '/api/my/products', { name: 'س', price: -1, prep_hours: 3 }, true)).status, 400);
  assert.equal((await call('PUT', '/api/my/products/5', { name: 'منتج غريب', price: 5, prep_hours: 1 }, true)).status, 404); // منتج أسرة ثانية
  assert.equal((await call('DELETE', `/api/my/products/${add.data.id}`, {}, true)).status, 200);
});
await t('تسجيل أسرة جديدة', async () => {
  const r = await call('POST', '/api/auth/register', { name: 'أسرة تجربة', category: 'sweets', city: 'تبوك', phone: '0577777777', email: 'new@x.sa', password: 'password1' });
  assert.equal(r.status, 200);
  assert.equal((await call('POST', '/api/auth/register', { name: 'أسرة تجربة', category: 'sweets', city: 'تبوك', phone: '0577777777', email: 'new@x.sa', password: 'password1' })).status, 409);
});

console.log(`\n${passed} اختبار نجح`);
server.close(); process.exit(process.exitCode || 0);
