'use strict';
/* سفرة - واجهة الموقع (صفحة واحدة بدون مكتبات) */

// ---------- أدوات ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => `${(+n).toLocaleString('en-US', { maximumFractionDigits: 2 })} ر.س`;
const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const STATUS = {
  new: ['بانتظار موافقة الأسرة', 'gold'], accepted: ['تم القبول', 'blue'], preparing: ['قيد التجهيز', 'blue'],
  ready: ['جاهز للاستلام', 'blue'], delivered: ['تم التسليم', ''], rejected: ['مرفوض', 'red'], cancelled: ['ملغي', 'red'],
};
const FLOW = ['new', 'accepted', 'preparing', 'ready', 'delivered'];
const ACTION_LABEL = { accepted: 'قبول الطلب', rejected: 'رفض', preparing: 'بدء التجهيز', ready: 'الطلب جاهز', delivered: 'تم التسليم', cancelled: 'إلغاء' };
const fmtDay = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const fmtShortDay = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { weekday: 'short', timeZone: 'UTC' });
const fmtShortDate = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dateOf = (ds) => new Date(ds + 'T00:00:00Z');
const fmtTime = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'ص' : 'م'}`; };
const fmtSlot = (s) => s.split('-').map(fmtTime).join(' – ');
const stars = (n) => '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n));
const waLink = (p) => { let d = p.replace(/\D/g, ''); if (d.startsWith('0')) d = '966' + d.slice(1); return `https://wa.me/${d}`; };
const icon = (name, cls = '') => `<i data-lucide="${name}" class="${cls}" aria-hidden="true"></i>`;
const categoryIcon = (key) => ({ food: 'utensils', sweets: 'cake-slice', perfume: 'sparkles', crafts: 'scissors' }[key] || 'store');
const categoryPhoto = (key) => ({
  food: 'https://images.unsplash.com/photo-1547592180-85f173990554?auto=format&fit=crop&w=900&q=82&fm=webp',
  sweets: 'https://images.unsplash.com/photo-1488477181946-6428a0291777?auto=format&fit=crop&w=900&q=82&fm=webp',
  perfume: 'https://images.unsplash.com/photo-1594035910387-fea47794261f?auto=format&fit=crop&w=900&q=82&fm=webp',
  crafts: 'https://images.unsplash.com/photo-1452860606245-08befc0ff44b?auto=format&fit=crop&w=900&q=82&fm=webp'
}[key] || 'https://images.unsplash.com/photo-1547592180-85f173990554?auto=format&fit=crop&w=900&q=82&fm=webp');
const refreshIcons = () => { if (window.lucide?.createIcons) window.lucide.createIcons(); };

let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

async function api(url, method = 'GET', body) {
  const opt = { method, headers: {}, credentials: 'same-origin' };
  if (method !== 'GET') { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body || {}); }
  let res;
  try { res = await fetch(url, opt); } catch { throw new Error('تعذّر الاتصال بالخادم، تأكد من الإنترنت'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'صار خطأ، حاول مرة ثانية');
  return data;
}

// ---------- الحالة ----------
const state = { meta: null, me: null, cat: '', city: '', q: '', timer: null, co: {}, days: [], dash: { tab: 'orders', filter: 'active', edit: null } };
const loadCart = () => { try { return JSON.parse(localStorage.getItem('sufra_cart')) || { family_id: null, family_name: '', items: [] }; } catch { return { family_id: null, family_name: '', items: [] }; } };
let cart = loadCart();
const saveCart = () => { localStorage.setItem('sufra_cart', JSON.stringify(cart)); updateCartBar(); };
const cartCount = () => cart.items.reduce((s, i) => s + i.qty, 0);
const cartSubtotal = () => cart.items.reduce((s, i) => s + i.qty * i.price, 0);
const cartLead = () => cart.items.reduce((m, i) => Math.max(m, i.prep), 0);
const qtyOf = (fid, pid) => (cart.family_id === fid ? cart.items.find((i) => i.id === pid)?.qty || 0 : 0);

function changeCart(family, p, delta) {
  if (cart.family_id !== family.id) {
    if (cart.items.length && !confirm('عندك سلة من أسرة ثانية. تبي تفرّغها وتبدأ سلة جديدة من هذي الأسرة؟')) return false;
    cart = { family_id: family.id, family_name: family.name, items: [] };
  }
  let it = cart.items.find((i) => i.id === p.id);
  if (!it) { if (delta < 0) return false; it = { id: p.id, name: p.name, price: p.price, emoji: p.emoji, prep: p.prep_hours, qty: 0 }; cart.items.push(it); }
  it.qty = Math.max(0, Math.min(50, it.qty + delta));
  cart.items = cart.items.filter((i) => i.qty > 0);
  if (!cart.items.length) cart = { family_id: null, family_name: '', items: [] };
  saveCart();
  return true;
}

function updateCartBar() {
  const onCart = location.hash.startsWith('#/cart');
  const n = cartCount();
  $('#cartbar').innerHTML = n && !onCart
    ? `<div class="cartbar"><a href="#/cart"><span>🛒 عرض السلة (${n})</span><span>${money(cartSubtotal())}</span></a></div>` : '';
}

function renderNav() {
  const nav = $('#nav');
  nav.innerHTML = state.me
    ? `<a href="#/dashboard">${icon('layout-dashboard')} لوحة التحكم</a><button type="button" data-act="logout">${icon('log-out')} خروج</button>`
    : `<a href="#/track">${icon('package-check')} تتبع طلبك</a><a href="#/login">${icon('store')} دخول الأسر</a><a class="pill" href="#/register">${icon('plus-circle')} سجّل متجرك</a>`;
  const mobileNav = $('.mobile-nav'); if (mobileNav) mobileNav.hidden = !!state.me;
  refreshIcons();
}

const view = (html) => { $('#app').innerHTML = html; refreshIcons(); };
const errBox = (m) => `<div class="err">${esc(m)}</div>`;
const loading = () => view('<div class="empty"><div class="big">⏳</div>جاري التحميل...</div>');

// ---------- الرئيسية ----------
async function viewHome() {
  const cats = Object.entries(state.meta.categories);
  view(`
    <section class="hero">
      <div class="hero-copy">
        <span class="eyebrow">من مطبخهم.. إلى سفرتك</span>
        <h1>كل اللي تشتهيه، <span>من مشاريع قريبة منك.</span></h1>
        <p>اكتشف أكل بيتي وحلويات ومنتجات مميزة من الأسر والمتاجر المحلية.</p>
      </div>
      <form class="search" data-form="search">
        ${icon('search')}
        <input id="q" type="search" placeholder="وش ودك تطلب اليوم؟" value="${esc(state.q)}" aria-label="ابحث عن وجبة أو متجر">
        <button class="btn" type="submit">ابحث</button>
      </form>
      <div class="hero-note">${icon('badge-check')} اطلب بسهولة وادعم المشاريع المحلية</div>
    </section>

    <section class="browse-section" aria-label="تصفح التصنيفات">
      <div class="section-head"><div><span class="section-kicker">تصفح على ذوقك</span><h2>وش تشتهي اليوم؟</h2></div></div>
      <div class="chips" id="chips">
        <button type="button" class="chip ${!state.cat ? 'on' : ''}" data-act="cat" data-v="">${icon('layout-grid')} الكل</button>
        ${cats.map(([k, c]) => `<button type="button" class="chip ${state.cat === k ? 'on' : ''}" data-act="cat" data-v="${k}">${icon(categoryIcon(k))} ${esc(c.label)}</button>`).join('')}
      </div>
      <div class="filter-row">
        <div class="filter-label">${icon('sliders-horizontal')} <span>تصفية النتائج</span></div>
        <label class="city-select">${icon('map-pin')}<select id="city" data-act-change="city" aria-label="اختر المدينة"><option value="">كل المدن</option></select></label>
      </div>
    </section>

    <section class="stores-section">
      <div class="section-head"><div><span class="section-kicker">اكتشف الجديد</span><h2>متاجر وأسر سفرة</h2><p class="muted small">مشاريع محلية تستحق تجربتك</p></div><span class="section-side-note">${icon('store')} خيارات قريبة منك</span></div>
      <div id="grid" class="cards"></div>
    </section>

    <section class="steps-section">
      <div class="section-head"><div><span class="section-kicker">بكل سهولة</span><h2>كيف تطلب من سفرة؟</h2></div></div>
      <div class="steps">
        <div class="card step"><div class="step-icon">${icon('store')}</div><h3>اختر متجرك</h3><span class="muted">تصفح المشاريع حسب التصنيف والمدينة.</span></div>
        <div class="card step"><div class="step-icon">${icon('calendar-clock')}</div><h3>حدد وقتك</h3><span class="muted">اختر موعد الاستلام أو التوصيل المناسب.</span></div>
        <div class="card step"><div class="step-icon">${icon('package-check')}</div><h3>استمتع بطلبك</h3><span class="muted">تابع طلبك واستمتع بمنتجات مشروعك المفضل.</span></div>
      </div>
    </section>

    <section class="cta">
      <div class="cta-icon">${icon('store')}</div><div class="cta-copy"><span class="section-kicker">عندك مشروع؟</span><h2>خلّ سفرة تكون واجهتك الجديدة.</h2><p>انضم للأسر والمتاجر المحلية وابدأ عرض منتجاتك لعملاء أكثر.</p></div>
      <a class="btn" href="#/register">انضم إلى سفرة ${icon('arrow-left')}</a>
    </section>`);
  loadGrid();
}
async function loadGrid() {
  const grid = $('#grid'); if (!grid) return;
  const qs = new URLSearchParams({ category: state.cat, city: state.city, q: state.q });
  try {
    const { families, cities } = await api('/api/families?' + qs);
    const sel = $('#city');
    if (sel && sel.options.length === 1) {
      sel.innerHTML += cities.map((c) => `<option ${c === state.city ? 'selected' : ''}>${esc(c)}</option>`).join('');
    }
    grid.innerHTML = families.length ? families.map(famCard).join('') : '<div class="empty" style="grid-column:1/-1"><div class="big">🔍</div>ما لقينا نتائج، جرّب بحث ثاني.</div>';
  } catch (e) { grid.innerHTML = errBox(e.message); }
}

const famCard = (f) => `
  <a class="card fam ${f.is_open ? '' : 'closed'}" href="#/family/${f.id}">
    <div class="fam-cover">
      <img src="${categoryPhoto(f.category)}" alt="صورة تعبر عن ${esc(f.category_label)}" loading="lazy" decoding="async">
      <span class="fam-cover-tag">${icon(categoryIcon(f.category))} ${esc(f.category_label)}</span>
      ${f.is_open ? '<span class="open-tag">متاح للطلب</span>' : '<span class="closed-tag">مغلق حالياً</span>'}
    </div>
    <div class="fam-body">
      <div class="fam-title-row"><h3>${esc(f.name)}</h3>${f.rating_count ? `<span class="rating">${icon('star')} ${f.rating_avg}</span>` : '<span class="tag gold">جديد</span>'}</div>
      <div class="muted small fam-location">${icon('map-pin')} ${esc(f.city)}</div>
      <div class="fam-meta">
        <span>${icon('package')} ${f.product_count} منتجات</span>
        ${f.allows_delivery ? `<span>${icon('truck')} توصيل متاح</span>` : `<span>${icon('store')} استلام</span>`}
        ${f.rating_count ? `<span class="muted">(${f.rating_count} تقييم)</span>` : ''}
      </div>
    </div>
  </a>`;

// ---------- صفحة الأسرة ----------
let currentFamily = null;
async function viewFamily(id) {
  loading();
  try {
    const d = await api(`/api/families/${id}`);
    currentFamily = d;
    const f = d.family;
    const days = f.working_days.split(',').filter(Boolean).map((n) => DAY_NAMES[n]).join('، ');
    view(`
      <a href="#/" class="muted small">← كل الأسر</a>
      <div class="card" style="margin-top:10px">
        <div class="fam-head">
          <div class="avatar" style="background:${esc(f.color)}">${esc(f.emoji)}</div>
          <div class="grow"><h1 style="margin:0">${esc(f.name)}</h1>
            <div class="muted">${esc(f.category_label)} · ${esc(f.city)}</div>
            <div class="row small" style="margin-top:4px">${f.rating_count ? `<span class="stars">${stars(f.rating_avg)}</span><b>${f.rating_avg}</b><span class="muted">(${f.rating_count} تقييم)</span>` : '<span class="tag gold">أسرة جديدة</span>'}
            ${f.is_open ? '<span class="tag">تستقبل الطلبات</span>' : '<span class="tag red">مغلقة حالياً</span>'}</div></div>
        </div>
        ${f.bio ? `<p style="margin-bottom:10px">${esc(f.bio)}</p>` : ''}
        <div class="row small muted">
          <span>📅 أيام العمل: ${days}</span><span>⏱️ أقل مدة تجهيز: ${f.min_lead_hours} ساعة</span>
          <span>${f.allows_pickup ? '🏠 استلام' : ''} ${f.allows_delivery ? `🚚 توصيل (${f.delivery_fee ? money(f.delivery_fee) : 'مجاني'})` : ''}</span>
        </div>
      </div>
      <h2 style="margin-top:22px">المنتجات</h2>
      <div class="card" id="prods"></div>
      <h2 style="margin-top:22px">التقييمات</h2>
      <div class="card">${d.reviews.length ? d.reviews.map((r) => `<div class="review"><div class="row between"><b>${esc(r.customer_name)}</b><span class="stars">${stars(r.rating)}</span></div>${r.comment ? `<div>${esc(r.comment)}</div>` : ''}</div>`).join('') : '<div class="muted">ما فيه تقييمات للحين.</div>'}</div>`);
    renderProds();
  } catch (e) { view(errBox(e.message)); }
}

function renderProds() {
  const box = $('#prods'); if (!box || !currentFamily) return;
  const { family: f, products } = currentFamily;
  box.innerHTML = products.length ? products.map((p) => {
    const q = qtyOf(f.id, p.id);
    return `<div class="prod">${p.image_data ? `<img class="product-thumb" src="${p.image_data}" alt="${esc(p.name)}" loading="lazy" decoding="async">` : `<div class="pe">${icon('image')}<small>${esc(p.emoji)}</small></div>`}
      <div class="grow"><b>${esc(p.name)}</b>${p.description ? `<div class="muted small">${esc(p.description)}</div>` : ''}
        <div class="small muted">⏱️ يحتاج تجهيز ${p.prep_hours} ساعة</div><div class="price">${money(p.price)}</div></div>
      ${f.is_open ? (q ? `<div class="qty"><button type="button" data-act="dec" data-id="${p.id}">−</button><span>${q}</span><button type="button" data-act="inc" data-id="${p.id}">+</button></div>`
        : `<button type="button" class="btn sm" data-act="inc" data-id="${p.id}">أضف</button>`) : ''}
    </div>`;
  }).join('') : '<div class="muted">ما أضافت الأسرة منتجات للحين.</div>';
}

// ---------- السلة والطلب ----------
async function viewCart() {
  if (!cart.items.length) {
    view('<div class="empty"><div class="big">🛒</div><h2>السلة فاضية</h2><a class="btn" href="#/">تصفح الأسر</a></div>');
    return;
  }
  loading();
  let fam;
  try {
    const d = await api(`/api/families/${cart.family_id}`);
    fam = d.family;
    // مزامنة الأسعار والتوفر مع آخر بيانات
    const before = cart.items.length;
    cart.items = cart.items.map((i) => { const p = d.products.find((x) => x.id === i.id); return p ? { ...i, name: p.name, price: p.price, prep: p.prep_hours, emoji: p.emoji } : null; }).filter(Boolean);
    if (cart.items.length !== before) toast('بعض المنتجات لم تعد متوفرة وتم حذفها من السلة');
    saveCart();
    if (!cart.items.length) return viewCart();
  } catch (e) { return view(errBox(e.message)); }

  const saved = (() => { try { return JSON.parse(localStorage.getItem('sufra_cust')) || {}; } catch { return {}; } })();
  state.co = { method: fam.allows_pickup ? 'pickup' : 'delivery', name: saved.name || '', phone: saved.phone || '', address: saved.address || '', notes: '', date: '', slot: '' };
  state.fam = fam;
  view(`
    <a href="#/family/${fam.id}" class="muted small">← ${esc(fam.name)}</a>
    <h1 style="margin-top:8px">إتمام الطلب</h1>
    ${fam.is_open ? '' : errBox('هذي الأسرة لا تستقبل طلبات حالياً')}
    <div class="stack">
      <div class="card"><h3>طلبك من ${esc(fam.name)}</h3><div id="cartitems"></div></div>
      <div class="card"><h3>طريقة الاستلام</h3><div class="seg">
        ${fam.allows_pickup ? `<label><input type="radio" name="method" value="pickup" data-ck="method" ${state.co.method === 'pickup' ? 'checked' : ''}> 🏠 استلام من الأسرة</label>` : ''}
        ${fam.allows_delivery ? `<label><input type="radio" name="method" value="delivery" data-ck="method" ${state.co.method === 'delivery' ? 'checked' : ''}> 🚚 توصيل (${fam.delivery_fee ? money(fam.delivery_fee) : 'مجاني'})</label>` : ''}
      </div><div id="addrbox" class="field" style="margin-top:12px"></div></div>
      <div class="card"><h3>موعد الاستلام</h3><div class="muted small" id="leadnote"></div><div id="schedule" style="margin-top:10px"></div></div>
      <form class="card" data-form="order">
        <h3>بياناتك</h3>
        <div class="grid2"><div class="field"><label for="cn">الاسم</label><input id="cn" data-ck="name" value="${esc(state.co.name)}" autocomplete="name" maxlength="60" required></div>
        <div class="field"><label for="cp">رقم الجوال</label><input id="cp" data-ck="phone" value="${esc(state.co.phone)}" inputmode="tel" autocomplete="tel" placeholder="05xxxxxxxx" required></div></div>
        <div class="field"><label for="cno">ملاحظات للأسرة (اختياري)</label><textarea id="cno" data-ck="notes" maxlength="300" placeholder="مثلاً: بدون حار، أو تغليف هدية"></textarea></div>
        <div id="formerr"></div>
        <div class="sum" id="summary"></div>
        <p class="muted small">💵 الدفع عند الاستلام. الأسرة بتأكد طلبك وتوصلك إشعار عبر صفحة التتبع.</p>
        <button class="btn block" type="submit" id="submitbtn" ${fam.is_open ? '' : 'disabled'}>تأكيد الطلب</button>
      </form>
    </div>`);
  renderCartItems(); renderAddr(); renderSummary(); loadSchedule();
}

function renderCartItems() {
  const box = $('#cartitems'); if (!box) return;
  box.innerHTML = cart.items.map((i) => `<div class="prod"><div class="pe">${esc(i.emoji)}</div>
    <div class="grow"><b>${esc(i.name)}</b><div class="price">${money(i.price * i.qty)}</div></div>
    <div class="qty"><button type="button" data-act="cdec" data-id="${i.id}">−</button><span>${i.qty}</span><button type="button" data-act="cinc" data-id="${i.id}">+</button></div></div>`).join('');
}
function renderAddr() {
  const box = $('#addrbox'); if (!box) return;
  box.innerHTML = state.co.method === 'delivery'
    ? `<label for="ca">عنوان التوصيل</label><textarea id="ca" data-ck="address" maxlength="300" placeholder="الحي، الشارع، رقم المبنى، أقرب معلم">${esc(state.co.address)}</textarea>`
    : `<div class="muted small">📍 تتواصل معك الأسرة بعد تأكيد الطلب لتحديد موقع الاستلام (${esc(state.fam.city)}).</div>`;
}
function renderSummary() {
  const box = $('#summary'); if (!box) return;
  const fee = state.co.method === 'delivery' ? state.fam.delivery_fee : 0;
  box.innerHTML = `<div><span>المنتجات</span><span>${money(cartSubtotal())}</span></div>
    <div><span>التوصيل</span><span>${state.co.method === 'delivery' ? (fee ? money(fee) : 'مجاني') : '—'}</span></div>
    <div class="tot"><span>الإجمالي</span><span>${money(cartSubtotal() + fee)}</span></div>`;
}

async function loadSchedule() {
  const box = $('#schedule'); if (!box) return;
  const lead = Math.max(cartLead(), state.fam.min_lead_hours);
  $('#leadnote').textContent = `أقرب موعد متاح يحسب مدة التجهيز لمنتجاتك (${lead} ساعة).`;
  try {
    state.days = (await api(`/api/families/${state.fam.id}/availability?hours=${cartLead()}`)).days;
    const cur = state.days.find((d) => d.date === state.co.date);
    if (!cur || !cur.slots.some((s) => s.ok)) { state.co.date = state.days.find((d) => d.slots.some((s) => s.ok))?.date || ''; state.co.slot = ''; }
    renderSchedule();
  } catch (e) { box.innerHTML = errBox(e.message); }
}
function renderSchedule() {
  const box = $('#schedule'); if (!box) return;
  if (!state.days.some((d) => d.slots.some((s) => s.ok))) { box.innerHTML = '<div class="err">ما فيه مواعيد متاحة خلال الأسبوعين القادمين. جرّب لاحقاً أو تواصل مع الأسرة.</div>'; return; }
  const day = state.days.find((d) => d.date === state.co.date);
  box.innerHTML = `<div class="days">${state.days.map((d, i) => {
    const ok = d.slots.some((s) => s.ok);
    const label = i === 0 ? 'اليوم' : i === 1 ? 'غداً' : fmtShortDay.format(dateOf(d.date));
    const sub = !d.working ? 'مغلق' : d.full ? 'اكتمل' : fmtShortDate.format(dateOf(d.date));
    return `<button type="button" class="day ${d.date === state.co.date ? 'on' : ''}" data-act="pickday" data-d="${d.date}" ${ok ? '' : 'disabled'}><b>${label}</b><small>${sub}</small></button>`;
  }).join('')}</div>
  ${day ? `<div class="small muted" style="margin-top:10px">${fmtDay.format(dateOf(day.date))} — متبقي ${day.remaining} طلب لهذا اليوم</div>
  <div class="slots">${day.slots.map((s) => `<button type="button" class="slot ${state.co.slot === s.value ? 'on' : ''}" data-act="pickslot" data-v="${s.value}" ${s.ok ? '' : 'disabled'}>${fmtSlot(s.value)}</button>`).join('')}</div>` : ''}`;
}

async function submitOrder(form) {
  const co = state.co, errEl = $('#formerr'), btn = $('#submitbtn');
  errEl.innerHTML = '';
  if (!co.date || !co.slot) { errEl.innerHTML = errBox('اختر يوم ووقت الاستلام'); return; }
  btn.disabled = true; btn.textContent = 'جاري إرسال الطلب...';
  try {
    const r = await api('/api/orders', 'POST', {
      family_id: cart.family_id, items: cart.items.map((i) => ({ product_id: i.id, qty: i.qty })),
      customer_name: co.name, customer_phone: co.phone, customer_address: co.address, method: co.method,
      scheduled_date: co.date, slot: co.slot, notes: co.notes,
    });
    localStorage.setItem('sufra_cust', JSON.stringify({ name: co.name, phone: co.phone, address: co.address }));
    cart = { family_id: null, family_name: '', items: [] }; saveCart();
    view(`<div class="card center stack" style="max-width:520px;margin:20px auto">
      <div style="font-size:3.5rem">🎉</div><h1>وصل طلبك للأسرة!</h1>
      <p>رقم طلبك: <b style="font-size:1.4rem;color:var(--green)">${esc(r.code)}</b></p>
      <p class="muted">${esc(r.family_name)} · ${esc(fmtDay.format(dateOf(r.scheduled_date)))}<br>${esc(fmtSlot(r.slot))}<br>الإجمالي ${money(r.total)} (الدفع عند الاستلام)</p>
      <p class="small muted">احفظ رقم الطلب وجوالك لمتابعة حالة الطلب.</p>
      <a class="btn" href="#/track?code=${encodeURIComponent(r.code)}">تتبع الطلب</a> <a class="btn alt" href="#/">رجوع للرئيسية</a></div>`);
    window.scrollTo(0, 0);
  } catch (e) { errEl.innerHTML = errBox(e.message); btn.disabled = false; btn.textContent = 'تأكيد الطلب'; if (/موعد|يوم|اكتمل/.test(e.message)) loadSchedule(); }
}

// ---------- تتبع الطلب ----------
async function viewTrack(params) {
  const cust = (() => { try { return JSON.parse(localStorage.getItem('sufra_cust')) || {}; } catch { return {}; } })();
  view(`<h1>تتبع طلبك</h1><div class="stack" style="max-width:560px">
    <form class="card" data-form="track"><div class="grid2">
      <div class="field"><label for="tc">رقم الطلب</label><input id="tc" name="code" value="${esc(params.get('code') || '')}" placeholder="S12345" required></div>
      <div class="field"><label for="tp">رقم الجوال</label><input id="tp" name="phone" value="${esc(cust.phone || '')}" inputmode="tel" placeholder="05xxxxxxxx" required></div></div>
      <div id="trackerr"></div><button class="btn" type="submit">عرض الطلب</button></form>
    <div id="trackres"></div></div>`);
  if (params.get('code') && cust.phone) $('form[data-form=track]').requestSubmit();
}

async function runTrack(form) {
  const code = form.code.value.trim(), phone = form.phone.value.trim();
  $('#trackerr').innerHTML = '';
  try {
    const d = await api(`/api/orders/track?code=${encodeURIComponent(code)}&phone=${encodeURIComponent(phone)}`);
    const o = d.order, st = STATUS[o.status];
    const dead = o.status === 'rejected' || o.status === 'cancelled';
    const idx = FLOW.indexOf(o.status);
    $('#trackres').innerHTML = `<div class="card stack">
      <div class="row between"><h3 style="margin:0">طلب ${esc(o.code)}</h3><span class="tag ${st[1]}">${st[0]}</span></div>
      ${dead ? '' : `<div class="timeline">${FLOW.map((s, i) => `<div class="${i <= idx ? 'on' : ''}"><i></i>${STATUS[s][0].replace('بانتظار موافقة الأسرة', 'بالانتظار')}</div>`).join('')}</div>`}
      <div><b>${esc(d.family.name)}</b> · ${esc(d.family.city)}<div class="row small" style="margin-top:6px"><a class="btn sm alt" href="tel:${esc(d.family.phone)}">📞 اتصال</a><a class="btn sm alt" target="_blank" rel="noopener" href="${esc(waLink(d.family.phone))}">واتساب</a></div></div>
      <div>📅 ${esc(fmtDay.format(dateOf(o.scheduled_date)))} · ${esc(fmtSlot(o.slot))}<br>${o.method === 'delivery' ? `🚚 توصيل إلى: ${esc(o.customer_address)}` : '🏠 استلام من الأسرة'}</div>
      <ul style="margin:0;padding-inline-start:20px">${o.items.map((i) => `<li>${esc(i.name)} × ${i.qty} — ${money(i.price * i.qty)}</li>`).join('')}</ul>
      <div class="sum"><div><span>المنتجات</span><span>${money(o.subtotal)}</span></div>${o.delivery_fee ? `<div><span>التوصيل</span><span>${money(o.delivery_fee)}</span></div>` : ''}<div class="tot"><span>الإجمالي</span><span>${money(o.total)}</span></div></div>
      ${o.status === 'delivered' ? (d.review ? `<div class="ok">تقييمك: <span class="stars">${stars(d.review.rating)}</span> شكراً لك 💚</div>` : reviewForm(o)) : ''}
    </div>`;
  } catch (e) { $('#trackerr').innerHTML = errBox(e.message); $('#trackres').innerHTML = ''; }
}
let pickedRating = 0;
const reviewForm = (o) => { pickedRating = 0; return `<form data-form="review" data-code="${esc(o.code)}" data-phone="${esc(o.customer_phone)}"><h3>قيّم تجربتك</h3>
  <div class="starpick" id="starpick">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-act="star" data-n="${n}" aria-label="${n} نجوم">★</button>`).join('')}</div>
  <div class="field"><textarea name="comment" maxlength="400" placeholder="رأيك في المنتج والخدمة (اختياري)"></textarea></div><div id="reverr"></div><button class="btn" type="submit">إرسال التقييم</button></form>`; };

// ---------- الدخول والتسجيل ----------
function viewLogin() {
  view(`<div class="card" style="max-width:440px;margin:20px auto"><h1>دخول الأسر</h1>
    <form data-form="login"><div id="autherr"></div>
      <div class="field"><label for="le">البريد الإلكتروني</label><input id="le" name="email" type="email" autocomplete="email" required></div>
      <div class="field"><label for="lp">كلمة المرور</label><input id="lp" name="password" type="password" autocomplete="current-password" required></div>
      <button class="btn block" type="submit">دخول</button></form>
    <p class="center muted">ما عندك حساب؟ <a href="#/register">سجّل أسرتك</a></p></div>`);
}
function viewRegister() {
  view(`<div class="card" style="max-width:560px;margin:20px auto"><h1>سجّل أسرتك</h1>
    <p class="muted">بدون رسوم اشتراك — عمولة ${state.meta.fee_percent}% فقط على قيمة المنتجات المباعة.</p>
    <form data-form="register"><div id="autherr"></div>
      <div class="field"><label for="rn">اسم الأسرة / المشروع</label><input id="rn" name="name" maxlength="60" required></div>
      <div class="grid2"><div class="field"><label for="rc">نوع النشاط</label><select id="rc" name="category" required><option value="">اختر...</option>${Object.entries(state.meta.categories).map(([k, c]) => `<option value="${k}">${c.emoji} ${esc(c.label)}</option>`).join('')}</select></div>
      <div class="field"><label for="rci">المدينة</label><input id="rci" name="city" maxlength="40" required></div></div>
      <div class="field"><label for="rb">نبذة عن مشروعك</label><textarea id="rb" name="bio" maxlength="500" placeholder="وش تقدمون؟ وش يميز منتجاتكم؟"></textarea></div>
      <div class="grid2"><div class="field"><label for="rp">رقم الجوال</label><input id="rp" name="phone" inputmode="tel" placeholder="05xxxxxxxx" required></div>
      <div class="field"><label for="re">البريد الإلكتروني</label><input id="re" name="email" type="email" required></div></div>
      <div class="field"><label for="rpw">كلمة المرور (8 خانات على الأقل)</label><input id="rpw" name="password" type="password" minlength="8" autocomplete="new-password" required></div>
      <button class="btn block" type="submit">إنشاء الحساب</button></form></div>`);
}

// ---------- لوحة تحكم الأسرة ----------
async function viewDashboard() {
  if (!state.me) { location.hash = '#/login'; return; }
  const d = state.dash;
  view(`<div class="dashboard-heading"><span class="section-kicker">مساحة التاجر</span><h1>أهلاً ${esc(state.me.name)}</h1><p class="muted small">تابع طلباتك ومبيعاتك وأدر متجرك من مكان واحد.</p></div>
    <div class="stats" id="stats"></div>
    <div class="tabs">${[['orders', 'package', 'الطلبات'], ['products', 'utensils', 'المنتجات'], ['settings', 'settings-2', 'إعدادات المتجر']].map(([k, ic, l]) => `<button type="button" class="${d.tab === k ? 'on' : ''}" data-act="tab" data-v="${k}">${icon(ic)} ${l}</button>`).join('')}</div>
    <div id="tabbody"></div>`);
  loadStats();
  if (d.tab === 'orders') { await loadOrders(); state.timer = setInterval(() => { loadOrders(true); loadStats(); }, 30000); }
  else if (d.tab === 'products') await loadMyProducts();
  else await loadSettings();
}
async function loadStats() {
  try {
    const s = await api('/api/my/stats'); const box = $('#stats'); if (!box) return;
    box.innerHTML = `<div class="card stat">${icon('inbox')}<b>${s.new_orders}</b><span>طلبات جديدة</span></div><div class="card stat">${icon('check-circle-2')}<b>${s.delivered}</b><span>طلبات مكتملة</span></div>
      <div class="card stat">${icon('wallet')}<b>${money(s.sales)}</b><span>إجمالي المبيعات</span></div><div class="card stat">${icon('trending-up')}<b>${money(s.net)}</b><span>صافي أرباحك (بعد عمولة ${s.fee_percent}%)</span></div>
      <div class="card stat">${icon('star')}<b>${s.rating_avg ?? '—'}</b><span>التقييم (${s.rating_count})</span></div>`;
  } catch { /* تجاهل */ }
}
async function loadOrders(silent) {
  const box = $('#tabbody'); if (!box || state.dash.tab !== 'orders') return;
  try {
    const { orders, next } = await api('/api/my/orders?status=' + state.dash.filter);
    const f = state.dash.filter;
    box.innerHTML = `<div class="row" style="margin-bottom:12px"><button type="button" class="chip ${f === 'active' ? 'on' : ''}" data-act="ofilter" data-v="active">الطلبات الحالية</button><button type="button" class="chip ${f === 'done' ? 'on' : ''}" data-act="ofilter" data-v="done">السجل</button></div>` +
      (orders.length ? orders.map((o) => orderCard(o, next)).join('') : '<div class="empty"><div class="big">📭</div>ما فيه طلبات هنا.</div>');
  } catch (e) { if (!silent) box.innerHTML = errBox(e.message); }
}
function orderCard(o, next) {
  const st = STATUS[o.status];
  return `<div class="card order"><div class="row between"><b>${esc(o.code)} · ${esc(o.customer_name)}</b><span class="tag ${st[1]}">${st[0]}</span></div>
    <div class="small muted">📅 ${esc(fmtDay.format(dateOf(o.scheduled_date)))} · ${esc(fmtSlot(o.slot))} · ${o.method === 'delivery' ? '🚚 توصيل' : '🏠 استلام'}</div>
    <ul>${o.items.map((i) => `<li>${esc(i.name)} × ${i.qty}</li>`).join('')}</ul>
    ${o.method === 'delivery' ? `<div class="small">📍 ${esc(o.customer_address)}</div>` : ''}${o.notes ? `<div class="small">📝 ${esc(o.notes)}</div>` : ''}
    <div class="row between small" style="margin-top:8px"><span>الإجمالي <b>${money(o.total)}</b> · صافيك <b>${money(o.subtotal - o.platform_fee + o.delivery_fee)}</b></span>
      <span class="row"><a class="btn sm alt" href="tel:${esc(o.customer_phone)}">📞 ${esc(o.customer_phone)}</a><a class="btn sm alt" target="_blank" rel="noopener" href="${esc(waLink(o.customer_phone))}">واتساب</a></span></div>
    <div class="row" style="margin-top:10px">${(next[o.status] || []).map((s) => `<button type="button" class="btn sm ${s === 'rejected' || s === 'cancelled' ? 'danger' : ''}" data-act="ostatus" data-id="${o.id}" data-v="${s}">${ACTION_LABEL[s]}</button>`).join('')}</div></div>`;
}

async function loadMyProducts() {
  const box = $('#tabbody'); if (!box) return;
  try {
    const { products } = await api('/api/my/products');
    state.myProducts = products;
    const e = state.dash.edit;
    box.innerHTML = `<div class="stack">
      <form class="card" data-form="product"><h3>${e ? 'تعديل المنتج' : 'إضافة منتج جديد'}</h3><div id="perr"></div>
        <div class="grid2"><div class="field"><label>اسم المنتج</label><input name="name" maxlength="80" value="${esc(e?.name)}" required></div>
        <div class="field"><label>السعر (ر.س)</label><input name="price" type="number" step="0.5" min="0.5" value="${esc(e?.price)}" required></div></div>
        <div class="field"><label>وصف مختصر</label><input name="description" maxlength="300" value="${esc(e?.description)}"></div>
        <div class="field"><label>صورة المنتج</label><input name="photo" type="file" accept="image/*" data-product-photo><small class="muted">اختر صورة من جوالك؛ سيتم ضغطها تلقائياً قبل الحفظ.</small>${e?.image_data ? `<img class="product-preview" src="${e.image_data}" alt="معاينة صورة المنتج">` : `<div class="photo-placeholder">${icon('image-plus')} ستظهر معاينة الصورة هنا</div>`}</div>
        <div class="grid2"><div class="field"><label>أيقونة (إيموجي)</label><input name="emoji" maxlength="8" value="${esc(e?.emoji || '🍽️')}"></div>
        <div class="field"><label>ساعات التجهيز المطلوبة</label><input name="prep_hours" type="number" min="0" max="720" value="${esc(e?.prep_hours ?? 2)}" required></div></div>
        <label class="check field"><input type="checkbox" name="available" ${e && !e.available ? '' : 'checked'}> متوفر للطلب</label>
        <div class="row"><button class="btn" type="submit">${e ? 'حفظ التعديل' : 'إضافة'}</button>${e ? '<button type="button" class="btn alt" data-act="pcancel">إلغاء</button>' : ''}</div></form>
      <div class="card">${products.length ? products.map((p) => `<div class="prod ${p.available ? '' : 'closed'}">${p.image_data ? `<img class="product-thumb" src="${p.image_data}" alt="${esc(p.name)}" loading="lazy">` : `<div class="pe">${icon('image')}</div>`}<div class="grow"><b>${esc(p.name)}</b> ${p.available ? '' : '<span class="tag red">غير متوفر</span>'}<div class="small muted">تجهيز ${p.prep_hours} ساعة</div><div class="price">${money(p.price)}</div></div>
        <button type="button" class="btn sm alt" data-act="pedit" data-id="${p.id}">تعديل</button><button type="button" class="btn sm danger" data-act="pdel" data-id="${p.id}">حذف</button></div>`).join('') : '<div class="muted">أضف أول منتج لمتجرك 👆</div>'}</div></div>`;
  } catch (er) { box.innerHTML = errBox(er.message); }
}

async function loadSettings() {
  const box = $('#tabbody'); if (!box) return;
  try {
    const { profile: p } = await api('/api/my/profile');
    const days = p.working_days.split(',').filter(Boolean).map(Number);
    box.innerHTML = `<div class="stack"><div class="card"><div class="small muted">رابط صفحة متجرك للمشاركة:</div><div class="row"><input readonly value="${esc(location.origin + '/#/family/' + p.id)}" id="plink" style="flex:1"><button type="button" class="btn alt" data-act="copylink">نسخ</button></div></div>
      <form class="card" data-form="profile"><div id="serr"></div>
        <label class="check field"><input type="checkbox" name="is_open" ${p.is_open ? 'checked' : ''}> أستقبل الطلبات الآن (أوقفها عند الإجازة)</label>
        <div class="grid2"><div class="field"><label>اسم الأسرة</label><input name="name" value="${esc(p.name)}" maxlength="60" required></div><div class="field"><label>المدينة</label><input name="city" value="${esc(p.city)}" maxlength="40" required></div></div>
        <div class="field"><label>نبذة</label><textarea name="bio" maxlength="500">${esc(p.bio)}</textarea></div>
        <div class="grid2"><div class="field"><label>الجوال</label><input name="phone" value="${esc(p.phone)}" inputmode="tel" required></div><div class="field"><label>أيقونة المتجر</label><input name="emoji" value="${esc(p.emoji)}" maxlength="8"></div></div>
        <h3>الجدولة والسعة</h3>
        <div class="field"><label>أيام العمل</label><div class="days7">${DAY_NAMES.map((n, i) => `<label><input type="checkbox" name="day" value="${i}" ${days.includes(i) ? 'checked' : ''}> ${n}</label>`).join('')}</div></div>
        <div class="grid2"><div class="field"><label>بداية الدوام</label><input type="time" name="slot_start" value="${esc(p.slot_start)}" required></div><div class="field"><label>نهاية الدوام</label><input type="time" name="slot_end" value="${esc(p.slot_end)}" required></div></div>
        <div class="grid2"><div class="field"><label>أقصى عدد طلبات في اليوم</label><input type="number" name="daily_capacity" min="1" max="200" value="${p.daily_capacity}" required></div><div class="field"><label>أقل مدة تجهيز (ساعات)</label><input type="number" name="min_lead_hours" min="0" max="168" value="${p.min_lead_hours}" required></div></div>
        <h3>الاستلام والتوصيل</h3>
        <div class="row field"><label class="check"><input type="checkbox" name="allows_pickup" ${p.allows_pickup ? 'checked' : ''}> استلام من عندي</label><label class="check"><input type="checkbox" name="allows_delivery" ${p.allows_delivery ? 'checked' : ''}> توصيل</label></div>
        <div class="field"><label>رسوم التوصيل (ر.س)</label><input type="number" name="delivery_fee" min="0" max="500" step="0.5" value="${p.delivery_fee}"></div>
        <button class="btn" type="submit">حفظ الإعدادات</button></form></div>`;
  } catch (e) { box.innerHTML = errBox(e.message); }
}

// ---------- التوجيه ----------
function clearTimer() { if (state.timer) { clearInterval(state.timer); state.timer = null; } }
async function router() {
  clearTimer();
  const [path, query = ''] = location.hash.replace(/^#/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  window.scrollTo(0, 0);
  try {
    if (!parts.length) await viewHome();
    else if (parts[0] === 'family' && parts[1]) await viewFamily(parts[1]);
    else if (parts[0] === 'cart') await viewCart();
    else if (parts[0] === 'track') await viewTrack(new URLSearchParams(query));
    else if (parts[0] === 'login') viewLogin();
    else if (parts[0] === 'register') viewRegister();
    else if (parts[0] === 'dashboard') await viewDashboard();
    else view('<div class="empty"><div class="big">🤷</div><h2>الصفحة غير موجودة</h2><a class="btn" href="#/">الرئيسية</a></div>');
  } catch (e) { view(errBox(e.message)); }
  updateCartBar();
}

// ---------- الأحداث ----------
const actions = {
  cat(el) { state.cat = el.dataset.v; document.querySelectorAll('#chips .chip').forEach((c) => c.classList.toggle('on', c === el)); loadGrid(); },
  inc(el) { const p = currentFamily.products.find((x) => x.id == el.dataset.id); if (changeCart(currentFamily.family, p, 1)) renderProds(); },
  dec(el) { const p = currentFamily.products.find((x) => x.id == el.dataset.id); if (changeCart(currentFamily.family, p, -1)) renderProds(); },
  cinc(el) { const p = cart.items.find((i) => i.id == el.dataset.id); p.qty = Math.min(50, p.qty + 1); saveCart(); renderCartItems(); renderSummary(); },
  cdec(el) {
    const i = cart.items.find((x) => x.id == el.dataset.id); i.qty -= 1;
    cart.items = cart.items.filter((x) => x.qty > 0);
    if (!cart.items.length) { cart = { family_id: null, family_name: '', items: [] }; saveCart(); return viewCart(); }
    saveCart(); renderCartItems(); renderSummary(); loadSchedule();
  },
  pickday(el) { state.co.date = el.dataset.d; state.co.slot = ''; renderSchedule(); },
  pickslot(el) { state.co.slot = el.dataset.v; renderSchedule(); },
  async logout() { await api('/api/auth/logout', 'POST'); state.me = null; renderNav(); location.hash = '#/'; toast('تم تسجيل الخروج'); },
  tab(el) { state.dash.tab = el.dataset.v; state.dash.edit = null; router(); },
  ofilter(el) { state.dash.filter = el.dataset.v; loadOrders(); },
  async ostatus(el) {
    if (['rejected', 'cancelled'].includes(el.dataset.v) && !confirm('متأكد؟ ما تقدر ترجع عن هذا الإجراء.')) return;
    try { await api('/api/my/orders/' + el.dataset.id, 'PATCH', { status: el.dataset.v }); await loadOrders(); loadStats(); toast('تم تحديث الطلب'); } catch (e) { toast(e.message); }
  },
  pedit(el) { state.dash.edit = state.myProducts.find((p) => p.id == el.dataset.id); loadMyProducts().then(() => window.scrollTo(0, 0)); },
  pcancel() { state.dash.edit = null; loadMyProducts(); },
  async pdel(el) { if (!confirm('حذف المنتج؟')) return; try { await api('/api/my/products/' + el.dataset.id, 'DELETE'); loadMyProducts(); toast('تم الحذف'); } catch (e) { toast(e.message); } },
  copylink() { const i = $('#plink'); i.select(); navigator.clipboard?.writeText(i.value).then(() => toast('تم نسخ الرابط')).catch(() => document.execCommand('copy')); },
  star(el) { pickedRating = +el.dataset.n; document.querySelectorAll('#starpick button').forEach((b) => b.classList.toggle('on', +b.dataset.n <= pickedRating)); },
};
document.addEventListener('click', (e) => {
  const searchLink = e.target.closest('[data-focus-search]');
  if (searchLink) {
    e.preventDefault();
    if (!location.hash || location.hash === '#/') router().then(() => $('#q')?.focus());
    else { location.hash = '#/'; setTimeout(() => $('#q')?.focus(), 100); }
    return;
  }
  const el = e.target.closest('[data-act]');
  if (el && actions[el.dataset.act]) actions[el.dataset.act](el, e);
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'city') { state.city = e.target.value; loadGrid(); }
});
document.addEventListener('input', (e) => {
  const k = e.target.dataset?.ck;
  if (k && k !== 'method') state.co[k] = e.target.value;
});
document.addEventListener('change', (e) => {
  if (e.target.dataset?.ck === 'method') { state.co.method = e.target.value; renderAddr(); renderSummary(); }
});

const formHandlers = {
  search(f) { state.q = f.q.value.trim(); loadGrid(); },
  order(f) { submitOrder(f); },
  track(f) { runTrack(f); },
  async review(f) {
    if (!pickedRating) { $('#reverr').innerHTML = errBox('اختر عدد النجوم'); return; }
    try {
      await api('/api/orders/review', 'POST', { code: f.dataset.code, phone: f.dataset.phone, rating: pickedRating, comment: f.comment.value });
      toast('شكراً على تقييمك 💚'); $('form[data-form=track]').requestSubmit();
    } catch (e) { $('#reverr').innerHTML = errBox(e.message); }
  },
  async login(f) {
    try { await api('/api/auth/login', 'POST', { email: f.email.value, password: f.password.value }); await refreshMe(); location.hash = '#/dashboard'; }
    catch (e) { $('#autherr').innerHTML = errBox(e.message); }
  },
  async register(f) {
    try {
      await api('/api/auth/register', 'POST', Object.fromEntries(new FormData(f)));
      await refreshMe(); location.hash = '#/dashboard'; toast('أهلاً فيك في سفرة! ابدأ بإضافة منتجاتك');
      state.dash.tab = 'products';
    } catch (e) { $('#autherr').innerHTML = errBox(e.message); }
  },
  async product(f) {
    const fd = new FormData(f), e = state.dash.edit;
    const body = { name: fd.get('name'), price: +fd.get('price'), description: fd.get('description'), emoji: fd.get('emoji'), prep_hours: +fd.get('prep_hours'), available: fd.get('available') === 'on', image_data: state.productImage || e?.image_data || '' };
    try {
      await api(e ? '/api/my/products/' + e.id : '/api/my/products', e ? 'PUT' : 'POST', body);
      state.dash.edit = null; state.productImage = ''; await loadMyProducts(); toast('تم الحفظ ✅');
    } catch (er) { $('#perr').innerHTML = errBox(er.message); }
  },
  async profile(f) {
    const fd = new FormData(f);
    const body = {
      name: fd.get('name'), city: fd.get('city'), bio: fd.get('bio'), phone: fd.get('phone'), emoji: fd.get('emoji'),
      working_days: fd.getAll('day').map(Number), slot_start: fd.get('slot_start'), slot_end: fd.get('slot_end'),
      daily_capacity: +fd.get('daily_capacity'), min_lead_hours: +fd.get('min_lead_hours'), delivery_fee: +fd.get('delivery_fee'),
      allows_pickup: fd.get('allows_pickup') === 'on', allows_delivery: fd.get('allows_delivery') === 'on', is_open: fd.get('is_open') === 'on',
    };
    try { await api('/api/my/profile', 'PUT', body); await refreshMe(); toast('تم حفظ الإعدادات ✅'); $('#serr').innerHTML = ''; }
    catch (e) { $('#serr').innerHTML = errBox(e.message); window.scrollTo(0, 0); }
  },
};
document.addEventListener('change', async (e) => {
  const file = e.target.closest('[data-product-photo]')?.files?.[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) return toast('اختر ملف صورة فقط');
  if (file.size > 8 * 1024 * 1024) return toast('حجم الصورة كبير؛ الحد 8 ميجابايت');
  try {
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader(); reader.onerror = reject;
      reader.onload = () => {
        const img = new Image(); img.onerror = reject;
        img.onload = () => {
          const scale = Math.min(1, 900 / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas'); canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/webp', .76));
        }; img.src = reader.result;
      }; reader.readAsDataURL(file);
    });
    if (data.length > 640000) throw new Error('الصورة كبيرة بعد الضغط؛ اختر صورة أخرى');
    state.productImage = data;
    const old = e.target.closest('.field').querySelector('.product-preview, .photo-placeholder');
    if (old) old.outerHTML = `<img class="product-preview" src="${data}" alt="معاينة صورة المنتج">`;
  } catch (err) { toast(err.message || 'تعذر تجهيز الصورة'); }
});

document.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-form]'); if (!f) return;
  e.preventDefault(); formHandlers[f.dataset.form]?.(f);
});

async function refreshMe() { state.me = (await api('/api/me')).family; renderNav(); }

(async function init() {
  try { [state.meta] = await Promise.all([api('/api/meta'), refreshMe()]); }
  catch (e) { return view(errBox(e.message)); }
  window.addEventListener('hashchange', router);
  router();
})();
