/* 五金商城商家后台 · 主逻辑
 * 直接打开 HTML 时使用本地缓存数据（localStorage）；通过 /admin/ 访问时使用同源 API。
 */
const USE_MOCK = location.protocol === 'file:';
const API = '/admin';
const adminImage = src => !USE_MOCK && src.startsWith('/uploads/') ? API + src : src;
const MAX_IMAGES = 12; // 商品实物图上限（与后端一致）

const STATUS = { pending: '待付款', paid: '待发货', shipped: '待收货', done: '已完成', refunding: '退款中', refunded: '已退款', closed: '已取消' };
const PILL = { pending: 'y', paid: 'b', shipped: 'p', done: 'g', refunding: 'r', refunded: 'n', closed: 'n' };
/* 售后单状态（订单 refund.state）与类型（订单 refund.type） */
const REFUND_STATE = {
  applied: '待处理', returning: '待买家寄回', received: '待商家处理', processing: '退款处理中',
  abnormal: '退款结果待核实', success: '售后完成', rejected: '已拒绝', failed: '退款失败', cancelled: '已取消'
};
/* 线下退款到账渠道（两段式登记用） */
const OFFLINE_CHANNEL = { wechat: '微信商户平台', bank: '银行转账', cash: '现金/其他' };
const SALE_TYPE = { refund: '仅退款', return: '退货退款', exchange: '换货', reship: '补寄' };
const NEED_RETURN = ['return', 'exchange'];
const HAS_MONEY = ['refund', 'return'];
const saleTypeOf = r => (r && SALE_TYPE[r.type] ? r.type : 'refund');
const saleStateOf = r => (r && r.state ? r.state : '');
const OPEN_STATES = ['applied', 'returning', 'received', 'processing', 'abnormal'];
const $ = id => document.getElementById(id);
const money = n => Number(n || 0).toFixed(2);
// 重量（kg）：去掉多余的 0，如 1 → 1kg、1.50 → 1.5kg
const weightText = n => String(Math.round(Number(n || 0) * 1000) / 1000) + 'kg';
const fmtDay = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ================= 本地种子数据（file:// 打开时的初始数据） ================= */
const SEED_CATS = [
  { id: 'c1', key: 'power_tools', name: '电动工具', icon: '⚡', bg: '#FFF1E6' },
  { id: 'c2', key: 'hand_tools',  name: '手动工具', icon: '🪛', bg: '#EAF3FF' },
  { id: 'c3', key: 'fasteners',   name: '五金配件', icon: '🔩', bg: '#EFFFED' },
  { id: 'c4', key: 'plumbing',    name: '管阀水暖', icon: '🚿', bg: '#FFF7E0' },
  { id: 'c5', key: 'electrical',  name: '电气电工', icon: '💡', bg: '#FFF0F0' },
  { id: 'c6', key: 'safety',      name: '劳保安防', icon: '🦺', bg: '#F0F0FF' },
  { id: 'c7', key: 'paint',       name: '油漆涂料', icon: '🎨', bg: '#FDF4E7' },
  { id: 'c8', key: 'materials',   name: '建材辅料', icon: '🧱', bg: '#EEF6FF' }
];
const SEED_GOODS = [
  { id: 'WJ-0001', name: '博世 13mm 电锤冲击钻 两用三功能 GSB600RE', cat: 'power_tools', price: 399, old: 459, stock: 236, sales: 23410, tags: ['自营', '包邮'], em: '🪛', bg: '#E8F1FF', hot: true, on: true },
  { id: 'WJ-0002', name: '威克士 20V 无刷锂电钻 WUX263 双电池', cat: 'power_tools', price: 329, old: 399, stock: 120, sales: 8620, tags: ['自营', '48h发货'], em: '⚙️', bg: '#EAF3FF', hot: true, on: true },
  { id: 'WJ-0003', name: '东成 850W 角磨机 S1J-FF-850 工业级', cat: 'power_tools', price: 168, old: 199, stock: 430, sales: 5120, tags: ['次日达'], em: '🌀', bg: '#FFF3E0', hot: true, on: true },
  { id: 'WJ-0004', name: '1400W 电动切割机 金属钢材专用 12寸', cat: 'power_tools', price: 289, old: 339, stock: 86, sales: 2103, tags: ['包邮'], em: '🪚', bg: '#EAF3FF', hot: false, on: true },
  { id: 'WJ-0005', name: '304 不锈钢膨胀螺丝 M8×100（100 支装）', cat: 'fasteners', price: 19.9, old: 25.9, stock: 1892, sales: 86500, tags: ['热销', '次日达'], em: '🔩', bg: '#FFF3E0', hot: true, on: true },
  { id: 'WJ-0006', name: '十字沉头自攻螺丝 M4×20 黑色（500 支）', cat: 'fasteners', price: 16.8, old: 21.8, stock: 2300, sales: 42100, tags: ['包邮'], em: '🪛', bg: '#F3EFFF', hot: false, on: true },
  { id: 'WJ-0007', name: '10m 钢卷尺 自动锁止 防摔工程款', cat: 'hand_tools', price: 15.8, old: 19.9, stock: 6, sales: 41020, tags: ['爆款'], em: '📏', bg: '#E9FBEE', hot: true, on: true },
  { id: 'WJ-0008', name: '棘轮两用扳手套装 8-24mm 12 件', cat: 'hand_tools', price: 69, old: 89, stock: 340, sales: 6210, tags: ['自营'], em: '🔧', bg: '#EEF6FF', hot: false, on: true },
  { id: 'WJ-0009', name: 'PPR 热熔球阀 4分 加厚铜芯 双内丝', cat: 'plumbing', price: 12.5, old: 16, stock: 760, sales: 19800, tags: ['热销'], em: '🚿', bg: '#EAF9EF', hot: true, on: true },
  { id: 'WJ-0010', name: 'PPR 等径弯头 4分 90° 10 只装', cat: 'plumbing', price: 9.9, old: 13.5, stock: 1500, sales: 15200, tags: ['包邮'], em: '🚰', bg: '#EAF3FF', hot: false, on: true },
  { id: 'WJ-0011', name: '电工绝缘胶带 阻燃 PVC 黑 5 卷装', cat: 'electrical', price: 9.9, old: 12.8, stock: 540, sales: 33760, tags: ['热销', '自营'], em: '⚡', bg: '#F3EFFF', hot: true, on: true },
  { id: 'WJ-0012', name: 'LED 灯泡 E27 白光 12W 深度防频闪（2 只）', cat: 'electrical', price: 18.8, old: 24.9, stock: 980, sales: 12400, tags: ['次日达'], em: '💡', bg: '#FFF7E0', hot: false, on: true },
  { id: 'WJ-0013', name: '防滑耐磨劳保手套 加厚乳胶点塑（12 双）', cat: 'safety', price: 28.8, old: 36, stock: 660, sales: 9800, tags: ['包邮'], em: '🧤', bg: '#EFFFED', hot: false, on: true },
  { id: 'WJ-0014', name: '安全帽 V 型 ABS 工程黄 可调尺码', cat: 'safety', price: 25, old: 32, stock: 420, sales: 3600, tags: ['自营'], em: '⛑️', bg: '#FFF7E0', hot: false, on: true },
  { id: 'WJ-0015', name: '水性防锈漆 白色 2.5kg 环保净味', cat: 'paint', price: 68, old: 85, stock: 0, sales: 4520, tags: ['环保'], em: '🎨', bg: '#FFF0F0', hot: false, on: false },
  { id: 'WJ-0016', name: '瓷砖胶 20kg 强力粘结 防脱落', cat: 'materials', price: 45, old: 55, stock: 300, sales: 7800, tags: ['大件'], em: '🧱', bg: '#EEF6FF', hot: false, on: true }
];
const BUYERS = [
  ['张师傅', '138****6688', '广东省深圳市南山区粤海街道深南大道 9988 号 3 栋 501'],
  ['王工', '139****1200', '广东省深圳市宝安区西乡街道宝源路 12 号工地项目部'],
  ['陈师傅', '137****8899', '广东省东莞市南城区宏图路 66 号建材市场 A12'],
  ['刘女士', '135****0055', '广东省深圳市龙华区民治街道星河传奇 2 栋 1802'],
  ['赵工', '136****7788', '广东省惠州市惠城区三栋镇工业园区 7 号']
];

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function seedOrders() {
  const rnd = mulberry32(20261030);
  const out = [];
  const today = new Date();
  for (let d = 6; d >= 0; d--) {
    const dt = new Date(today); dt.setDate(today.getDate() - d);
    const day = fmtDay(dt);
    const n = 5 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) {
      const itemCount = 1 + Math.floor(rnd() * 3);
      const items = [];
      let sub = 0;
      for (let j = 0; j < itemCount; j++) {
        const g = SEED_GOODS[Math.floor(rnd() * SEED_GOODS.length)];
        const q = 1 + Math.floor(rnd() * 4);
        items.push({ id: g.id, name: g.name, price: g.price, count: q, em: g.em, bg: g.bg, image: g.image || '' });
        sub += g.price * q;
      }
      // 演示订单固定按「满 99 包邮，否则 8 元」生成，与后台可改的运费设置无关
      const fee = sub >= 99 ? 0 : 8;
      const b = BUYERS[Math.floor(rnd() * BUYERS.length)];
      let status;
      if (d >= 3) status = rnd() < 0.92 ? 'done' : 'closed';
      else if (d >= 1) { const r = rnd(); status = r < 0.72 ? 'done' : (r < 0.86 ? 'shipped' : 'paid'); }
      else { const r = rnd(); status = r < 0.12 ? 'pending' : (r < 0.38 ? 'paid' : (r < 0.68 ? 'shipped' : 'done')); }
      const hh = String(8 + Math.floor(rnd() * 13)).padStart(2, '0');
      const mm = String(Math.floor(rnd() * 60)).padStart(2, '0');
      out.push({
        id: 'WJ' + day.replace(/-/g, '') + String(1000 + out.length),
        status, day, createdAt: day + ' ' + hh + ':' + mm + ':' + String(Math.floor(rnd() * 60)).padStart(2, '0'),
        items, fee, total: Number((sub + fee).toFixed(2)),
        address: { name: b[0], phone: b[1], text: b[2] },
        customerId: 'seed', mode: d <= 1 ? 'mock' : 'v3'
      });
    }
  }
  return out.sort((a, b) => a.createdAt < b.createdAt ? 1 : -1);
}

/* ================= 评价 / 优惠券 种子数据 ================= */
const SEED_RV_TEXTS = [
  '做工扎实，扭力够用，配的钻头精度不错，师傅说值这个价。',
  '发货速度快，第二天就送到了，包装结实没有磕碰。',
  '材质厚实，尺寸标准，工地用了一周没有生锈。',
  '性价比高，回购第二次了，客服态度也不错。',
  '整体满意，就是说明书太简单，第一次用摸索了一会儿。',
  '外观有点小瑕疵，但不影响使用，价格摆在这里可以接受。',
  '物流显示签收但实际第二天才到，商品本身没问题。',
  '和描述一致，做工比本地建材市场的同款好。'
];
function seedReviews() {
  const rnd = mulberry32(20261124);
  const nicks = ['张**', '王**', '陈**', '刘**', '赵**', '李**', '周**', '匿名用户'];
  const out = [];
  const today = new Date();
  for (let i = 0; i < 23; i++) {
    const g = SEED_GOODS[Math.floor(rnd() * SEED_GOODS.length)];
    const d = new Date(today); d.setDate(today.getDate() - Math.floor(rnd() * 25));
    const hh = String(9 + Math.floor(rnd() * 12)).padStart(2, '0');
    const mm = String(Math.floor(rnd() * 60)).padStart(2, '0');
    const roll = rnd();
    const rating = roll < 0.6 ? 5 : (roll < 0.8 ? 4 : (roll < 0.93 ? 3 : 2));
    const day = fmtDay(d);
    out.push({
      id: 'rv' + String(1000 + i),
      goodsId: g.id,
      orderId: 'WJ' + day.replace(/-/g, '') + String(2000 + i),
      nick: nicks[Math.floor(rnd() * nicks.length)],
      rating,
      content: SEED_RV_TEXTS[Math.floor(rnd() * SEED_RV_TEXTS.length)],
      images: [],
      createdAt: day + ' ' + hh + ':' + mm + ':00',
      hidden: rnd() < 0.12
    });
  }
  return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}
function seedCoupons() {
  const now = new Date();
  const start = fmtDay(now) + ' 00:00:00';
  const d30 = new Date(now); d30.setDate(now.getDate() + 30);
  const d7 = new Date(now); d7.setDate(now.getDate() + 7);
  const end30 = fmtDay(d30) + ' 23:59:59';
  const end7 = fmtDay(d7) + ' 23:59:59';
  return [
    { id: 'cp1001', title: '新客立减 5 元', description: '全场通用，每位用户限领 1 张', type: 'amount', threshold: 0, amount: 5, percent: 0, total: 500, claimed: 128, usedCount: 96, startAt: start, endAt: end30, on: true },
    { id: 'cp1002', title: '满 199 减 20', description: '电动工具类目可用，与包邮同享', type: 'amount', threshold: 199, amount: 20, percent: 0, total: 200, claimed: 45, usedCount: 31, startAt: start, endAt: end30, on: true },
    { id: 'cp1003', title: '全场 9 折', description: '订单商品小计减免 10%', type: 'percent', threshold: 99, amount: 0, percent: 10, total: 100, claimed: 100, usedCount: 74, startAt: start, endAt: end7, on: true },
    { id: 'cp1004', title: '配件专区满 99 减 10', description: '五金配件 / 紧固件类目', type: 'amount', threshold: 99, amount: 10, percent: 0, total: 300, claimed: 12, usedCount: 5, startAt: start, endAt: end30, on: false }
  ];
}

/* ================= 状态与存储 ================= */
const S = {
  cats: [], goods: [], orders: [], gPage: 1, gSize: 8, oPage: 1, oSize: 8, oTab: 'all', editingId: null, images: [], specs: [], mockPay: true,
  reviews: [], coupons: [], rvPage: 1, rvSize: 10, rvTotal: 0, rvGoodsId: '',
  cpEditing: null
};

const pad2 = n => String(n).padStart(2, '0');
function nowStr() {
  const d = new Date();
  return fmtDay(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}
function addDaysStr(str, days) {
  const d = new Date(String(str || nowStr()).replace(/-/g, '/'));
  if (isNaN(d.getTime())) return nowStr();
  d.setDate(d.getDate() + days);
  return fmtDay(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}
/* 'YYYY-MM-DD HH:mm:ss' ↔ <input type="datetime-local"> 的 'YYYY-MM-DDTHH:mm:ss' */
function toLocalInput(v) {
  const s = String(v || '').trim().replace(' ', 'T');
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return s + ':00';
  return s.slice(0, 19);
}
function fromLocalInput(v) {
  const s = String(v || '').trim().replace('T', ' ');
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s)) return s + ':00';
  return s.slice(0, 19);
}
function trunc(s, n) {
  const v = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return v.length > n ? v.slice(0, n) + '…' : v;
}

function loadLS(key, seed) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch (e) { /* ignore */ }
  const v = typeof seed === 'function' ? seed() : JSON.parse(JSON.stringify(seed));
  localStorage.setItem(key, JSON.stringify(v));
  return v;
}
function persist() {
  if (!USE_MOCK) return;
  localStorage.setItem('wj_cats', JSON.stringify(S.cats));
  localStorage.setItem('wj_goods', JSON.stringify(S.goods));
  localStorage.setItem('wj_orders', JSON.stringify(S.orders));
  localStorage.setItem('wj_reviews', JSON.stringify(S.reviews));
  localStorage.setItem('wj_coupons', JSON.stringify(S.coupons));
}
function api(path, body, method) {
  method = method || (body ? 'POST' : 'GET');
  return fetch(API + path, {
    method,
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  }).then(r => r.json()).then(j => {
    if (!j.ok) throw new Error(j.error || '请求失败');
    return j.data;
  });
}

/* ================= 通用 UI ================= */
let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}
function dialog(title, body, opts) {
  opts = opts || {};
  return new Promise(res => {
    $('mTitle').textContent = title;
    const mBody = $('mBody');
    mBody.classList.add('pre');
    mBody.textContent = body;
    const box = document.querySelector('.modal-box');
    if (box) box.classList.toggle('wide', !!opts.wide);
    const wrap = $('mInputWrap'), input = $('mInput');
    const hasInput = opts.input !== undefined;
    wrap.classList.toggle('hidden', !hasInput);
    if (hasInput) { input.value = opts.input; input.placeholder = opts.placeholder || ''; }
    $('modal').classList.remove('hidden');
    function done(v) {
      $('modal').classList.add('hidden');
      if (box) box.classList.remove('wide');
      $('mOk').onclick = null; $('mCancel').onclick = null;
      res(v);
    }
    $('mOk').onclick = () => done(hasInput ? $('mInput').value.trim() : true);
    $('mCancel').onclick = () => done(null);
  });
}
/* 表单型弹窗：调用方给出 HTML（字段自行 esc），resolve(true) 后从 DOM 读值 */
function formDialog(title, html, okText, wide) {
  return new Promise(res => {
    $('mTitle').textContent = title;
    const mBody = $('mBody');
    mBody.classList.remove('pre');
    mBody.innerHTML = html;
    const box = document.querySelector('.modal-box');
    if (box) box.classList.toggle('wide', !!wide);
    $('mInputWrap').classList.add('hidden');
    $('mOk').textContent = okText || '确定';
    $('modal').classList.remove('hidden');
    function done(v) {
      $('modal').classList.add('hidden');
      if (box) box.classList.remove('wide');
      $('mOk').onclick = null; $('mCancel').onclick = null;
      $('mOk').textContent = '确定';
      res(v);
    }
    $('mOk').onclick = () => done(true);
    $('mCancel').onclick = () => done(null);
  });
}
function catName(key) {
  const c = S.cats.find(x => x.key === key);
  return c ? c.name : key;
}
function thumbHtml(g, size) {
  const n = Array.isArray(g.imageList) ? g.imageList.length : (g.image ? 1 : 0);
  const badge = n > 1 ? '<span class="th-n">' + n + '</span>' : '';
  if (g.image) return '<img src="' + esc(adminImage(g.image)) + '" alt="">' + badge;
  return '<span>' + esc(g.em || '📦') + '</span>' + badge;
}

/* ================= 导航 ================= */
function go(t) {
  document.querySelectorAll('.sec').forEach(s => s.classList.toggle('on', s.id === 'sec-' + t));
  document.querySelectorAll('.mi').forEach(m => {
    const on = m.dataset.t === t;
    m.classList.toggle('on', on);
    if (on) {
      let title = m.dataset.title;
      if (t === 'new') title = S.editingId ? '编辑商品' : '新建商品';
      $('ptitle').textContent = title;
      $('pcrumb').textContent = title;
    }
  });
  if (t === 'dash') renderDash();
  if (t === 'goods') renderGoods();
  if (t === 'cats') renderCats();
  if (t === 'orders') renderOrders();
  if (t === 'flows') loadFlows(true);
  if (t === 'reviews') renderReviews();
  if (t === 'coupons') renderCoupons();
  if (t === 'new' && !S.editingId) { /* 保持表单 */ }
  if (t === 'copy') loadCopy(false);
  if (t === 'service') loadService(false);
}

/* ================= 数据看板 ================= */
function gmvOf(list) {
  return list.filter(o => o.status === 'paid' || o.status === 'shipped' || o.status === 'done')
    .reduce((s, o) => s + Number(o.total), 0);
}
function renderDash() {
  const today = fmtDay(new Date());
  const yd = new Date(); yd.setDate(yd.getDate() - 1);
  const yday = fmtDay(yd);
  const paidStatuses = ['paid', 'shipped', 'done'];

  const tOrders = S.orders.filter(o => o.day === today && paidStatuses.indexOf(o.status) >= 0);
  const yOrders = S.orders.filter(o => o.day === yday && paidStatuses.indexOf(o.status) >= 0);
  const gmv = gmvOf(tOrders), gmvY = gmvOf(yOrders);
  const cnt = tOrders.length, cntY = yOrders.length;
  const visitors = 1392, visitorsY = 1311;
  const conv = visitors ? (cnt / visitors * 100) : 0;
  const convY = visitorsY ? (cntY / visitorsY * 100) : 0;

  function delta(now, old, suffix, inv) {
    if (!old) return '<span class="up">新增</span>';
    const p = (now - old) / old * 100;
    const good = inv ? p < 0 : p >= 0;
    const cls = good ? 'up' : 'down';
    const arrow = p >= 0 ? '↑' : '↓';
    return '<span class="' + cls + '">' + arrow + ' ' + Math.abs(p).toFixed(1) + (suffix || '%') + '</span>';
  }
  const spark = (pts, color) => '<svg class="spark" width="92" height="30" viewBox="0 0 92 30"><polyline points="' + pts + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linecap="round"/></svg>';

  $('metrics').innerHTML =
    '<div class="mcard"><div class="lb"><i style="background:#FF7A1A"></i>今日 GMV</div>' +
    '<div class="num"><small>¥</small>' + money(gmv).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',') + '</div>' +
    '<div class="delta">较昨日 ' + delta(gmv, gmvY) + '</div>' + spark('0,24 15,20 30,22 46,13 61,15 77,7 92,4', '#FF7A1A') + '</div>' +
    '<div class="mcard"><div class="lb"><i style="background:#2F6FED"></i>支付订单</div>' +
    '<div class="num">' + cnt + '<small> 单</small></div>' +
    '<div class="delta">较昨日 ' + delta(cnt, cntY) + '</div>' + spark('0,22 15,23 30,17 46,19 61,12 77,13 92,6', '#2F6FED') + '</div>' +
    '<div class="mcard"><div class="lb"><i style="background:#16A34A"></i>访客数</div>' +
    '<div class="num">' + visitors.toLocaleString() + '</div>' +
    '<div class="delta">较昨日 ' + delta(visitors, visitorsY) + '</div>' + spark('0,20 15,18 30,21 46,14 61,16 77,10 92,8', '#16A34A') + '</div>' +
    '<div class="mcard"><div class="lb"><i style="background:#F5A524"></i>支付转化率</div>' +
    '<div class="num">' + conv.toFixed(1) + '<small>%</small></div>' +
    '<div class="delta">较昨日 ' + delta(conv, convY, 'pt', false) + '</div>' + spark('0,10 15,12 30,9 46,14 61,13 77,17 92,18', '#F5A524') + '</div>';

  /* 近 7 日趋势 */
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const key = fmtDay(d);
    const list = S.orders.filter(o => o.day === key && paidStatuses.indexOf(o.status) >= 0);
    days.push({ key, label: key.slice(5), v: gmvOf(list) });
  }
  const maxV = Math.max.apply(null, days.map(d => d.v).concat([1]));
  const top = Math.ceil(maxV / 1000) * 1000;
  const W = 680, X0 = 50, X1 = 630, Y0 = 20, Y1 = 180;
  const px = i => X0 + (X1 - X0) * i / 6;
  const py = v => Y1 - (Y1 - Y0) * (v / top);
  let grid = '', ylab = '';
  for (let g = 0; g <= 4; g++) {
    const y = Y0 + (Y1 - Y0) * g / 4;
    const val = top * (1 - g / 4);
    grid += '<line x1="42" y1="' + y + '" x2="660" y2="' + y + '" stroke="#EDEFF2" stroke-width="1"/>';
    ylab += '<text x="6" y="' + (y + 4) + '" font-size="11" fill="#9AA1AC">' + (val >= 1000 ? (val / 1000) + 'k' : val) + '</text>';
  }
  const pts = days.map((d, i) => px(i) + ',' + py(d.v)).join(' ');
  const area = 'M' + px(0) + ',' + py(days[0].v) + ' ' + days.slice(1).map((d, i) => 'L' + px(i + 1) + ',' + py(d.v)).join(' ') + ' L' + X1 + ',' + Y1 + ' L' + X0 + ',' + Y1 + ' Z';
  const dots = days.map((d, i) => '<circle cx="' + px(i) + '" cy="' + py(d.v) + '" r="4" fill="#fff" stroke="#FF7A1A" stroke-width="2.5"/>').join('');
  const xlab = days.map((d, i) => '<text x="' + px(i) + '" y="200" font-size="11" fill="#9AA1AC" text-anchor="middle">' + d.label + '</text>').join('');
  $('trendChart').innerHTML =
    '<svg width="100%" viewBox="0 0 ' + W + ' 210" preserveAspectRatio="xMidYMid meet">' +
    '<defs><linearGradient id="ga" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FF7A1A" stop-opacity=".28"/><stop offset="1" stop-color="#FF7A1A" stop-opacity="0"/></linearGradient></defs>' +
    grid + ylab + '<path d="' + area + '" fill="url(#ga)"/>' +
    '<polyline points="' + pts + '" fill="none" stroke="#FF7A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>' +
    dots + xlab + '</svg>';

  /* 类目占比（近 7 日） */
  const weekAgo = new Date(); weekAgo.setDate(weekAgo.getDate() - 6);
  const weekKey = fmtDay(weekAgo);
  const weekOrders = S.orders.filter(o => o.day >= weekKey && paidStatuses.indexOf(o.status) >= 0);
  const byCat = {};
  weekOrders.forEach(o => (o.items || []).forEach(it => {
    const g = S.goods.find(x => x.id === it.id);
    const key = g ? g.cat : 'other';
    byCat[key] = (byCat[key] || 0) + it.price * it.count;
  }));
  const COLORS = ['#FF7A1A', '#2F6FED', '#16A34A', '#7C3AED', '#C9CED6'];
  let entries = Object.keys(byCat).map(k => ({ k, v: byCat[k] })).sort((a, b) => b.v - a.v);
  const total = entries.reduce((s, e) => s + e.v, 0) || 1;
  if (entries.length > 4) {
    const rest = entries.slice(4).reduce((s, e) => s + e.v, 0);
    entries = entries.slice(0, 4).concat([{ k: 'other', v: rest }]);
  }
  const C = 2 * Math.PI * 60;
  let off = 0;
  const segs = entries.map((e, i) => {
    const len = C * e.v / total;
    const seg = '<circle cx="90" cy="90" r="60" stroke="' + COLORS[i % COLORS.length] + '" stroke-dasharray="' + len.toFixed(1) + ' ' + (C - len).toFixed(1) + '" stroke-dashoffset="' + (-off).toFixed(1) + '"/>';
    off += len;
    return seg;
  }).join('');
  const legend = entries.map((e, i) =>
    '<div><i style="display:inline-block;width:9px;height:9px;border-radius:3px;background:' + COLORS[i % COLORS.length] + ';margin-right:8px"></i>' +
    (e.k === 'other' ? '其他' : esc(catName(e.k))) + ' ' + (e.v / total * 100).toFixed(0) + '%</div>').join('');
  $('shareBox').innerHTML =
    '<div style="display:flex;align-items:center;gap:14px;margin-top:10px">' +
    '<svg width="150" height="150" viewBox="0 0 180 180"><g transform="rotate(-90 90 90)" fill="none" stroke-width="26">' + segs + '</g>' +
    '<text x="90" y="84" text-anchor="middle" font-size="18" font-weight="700" fill="#1A1D21">¥' + (total >= 10000 ? (total / 10000).toFixed(1) + '万' : total.toFixed(0)) + '</text>' +
    '<text x="90" y="106" text-anchor="middle" font-size="11" fill="#9AA1AC">近 7 日合计</text></svg>' +
    '<div style="font-size:13px;line-height:2.35;color:#5A616B">' + legend + '</div></div>';

  /* TOP5 */
  const bySku = {};
  weekOrders.forEach(o => (o.items || []).forEach(it => {
    if (!bySku[it.id]) bySku[it.id] = { id: it.id, name: it.name, qty: 0, amt: 0 };
    bySku[it.id].qty += it.count;
    bySku[it.id].amt += it.price * it.count;
  }));
  const top5 = Object.keys(bySku).map(k => bySku[k]).sort((a, b) => b.qty - a.qty).slice(0, 5);
  $('topBody').innerHTML = top5.length ? top5.map((t, i) => {
    const g = S.goods.find(x => x.id === t.id) || {};
    return '<tr><td>' + (i + 1) + '</td><td><div class="gcell"><span class="th">' + thumbHtml(g) + '</span>' +
      '<div><div class="nm">' + esc(t.name) + '</div><div class="id">' + esc(t.id) + '</div></div></div></td>' +
      '<td>' + esc(catName(g.cat)) + '</td><td>' + t.qty + '</td><td><b>¥' + money(t.amt) + '</b></td></tr>';
  }).join('') : '<tr><td colspan="5" class="empty-row">近 7 日暂无成交</td></tr>';

  /* 待处理 */
  const pend = S.orders.filter(o => o.status === 'pending').length;
  const waitShip = S.orders.filter(o => o.status === 'paid').length;
  const waitRefund = S.orders.filter(o => o.status === 'refunding').length;
  const lowStock = S.goods.filter(g => g.on !== false && g.stock < 10).length;
  const offShelf = S.goods.filter(g => g.on === false).length;
  $('todoBox').innerHTML =
    '<div class="todo"><span class="pill y">待付款</span>超时将自动关闭，请及时跟进<span class="n">' + pend + '</span></div>' +
    '<div class="todo"><span class="pill b">待发货</span>需 48 小时内发货<span class="n">' + waitShip + '</span></div>' +
    '<div class="todo"><span class="pill r">待处理退款</span>买家已申请，请尽快同意或拒绝<span class="n r">' + waitRefund + '</span></div>' +
    '<div class="todo"><span class="pill r">库存预警</span>库存 &lt; 10 的在售商品<span class="n r">' + lowStock + '</span></div>' +
    '<div class="todo"><span class="pill n">已下架</span>暂不可购买<span class="n b">' + offShelf + '</span></div>';

  $('badgeGoods').textContent = S.goods.length;
  $('badgeOrders').textContent = pend + waitShip + waitRefund;
}

/* ================= 商品管理 ================= */
function renderGoods() {
  const kw = ($('gKw').value || '').trim().toLowerCase();
  const cat = $('gCat').value;
  const st = $('gSt').value;
  let list = S.goods.slice();
  if (kw) list = list.filter(g => g.name.toLowerCase().indexOf(kw) >= 0 || String(g.id).toLowerCase().indexOf(kw) >= 0);
  if (cat) list = list.filter(g => g.cat === cat);
  if (st) list = list.filter(g => (st === 'on' ? g.on !== false : g.on === false));

  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / S.gSize));
  if (S.gPage > pages) S.gPage = pages;
  const rows = list.slice((S.gPage - 1) * S.gSize, S.gPage * S.gSize);

  const onCnt = S.goods.filter(g => g.on !== false).length;
  $('goodsSub').textContent = '共 ' + S.goods.length + ' 件 · 在售 ' + onCnt + ' · 下架 ' + (S.goods.length - onCnt);
  $('badgeGoods').textContent = S.goods.length;

  $('goodsBody').innerHTML = rows.length ? rows.map(g =>
    '<tr>' +
    '<td><input type="checkbox"></td>' +
    '<td><div class="gcell"><span class="th">' + thumbHtml(g) + '</span><div><div class="nm">' + esc(g.name) + '</div><div class="id">' + esc(g.id) + '</div></div></div></td>' +
    '<td>' + esc(catName(g.cat)) + '</td>' +
    '<td><b>¥' + money(g.price) + '</b>' + (Array.isArray(g.specs) && g.specs.length ? '<div class="id">' + g.specs.length + ' 个型号</div>' : '') + '</td>' +
    '<td>' + (g.weight === '' || g.weight == null ? '<span class="id">默认</span>' : weightText(g.weight)) + '</td>' +
    '<td' + (g.stock < 10 ? ' style="color:#E5484D;font-weight:700"' : '') + '>' + g.stock + '</td>' +
    '<td>' + (g.sales || 0) + '</td>' +
    '<td><span class="sw' + (g.on !== false ? ' on' : '') + '" data-id="' + esc(g.id) + '" onclick="Admin.toggleGoods(this)"></span></td>' +
    '<td><button class="lnk o" onclick="Admin.editGoods(\'' + esc(g.id) + '\')">编辑</button>' +
    '<button class="lnk" onclick="Admin.detailGoods(\'' + esc(g.id) + '\')">详情</button>' +
    '<button class="lnk r" onclick="Admin.removeGoods(\'' + esc(g.id) + '\')">删除</button></td>' +
    '</tr>').join('')
    : '<tr><td colspan="9" class="empty-row">没有匹配的商品</td></tr>';

  $('goodsPager').textContent = '共 ' + total + ' 条 · 第 ' + S.gPage + '/' + pages + ' 页';
}

/* ---- 规格型号（商品表单内） ---- */
function renderSpecs() {
  const body = $('specBody');
  body.innerHTML = S.specs.map((s, i) =>
    '<tr>' +
    '<td><input class="inp" data-i="' + i + '" data-k="name" value="' + esc(s.name) + '" placeholder="如：RB-41D-1 单叶轮 0.75kw（380V）" oninput="Admin.specEdit(this)"></td>' +
    '<td><input class="inp" data-i="' + i + '" data-k="price" type="number" step="0.01" min="0" value="' + esc(s.price) + '" placeholder="0.00" oninput="Admin.specEdit(this)"></td>' +
    '<td><input class="inp" data-i="' + i + '" data-k="stock" type="number" min="0" value="' + esc(s.stock) + '" placeholder="0" oninput="Admin.specEdit(this)"></td>' +
    '<td><input class="inp" data-i="' + i + '" data-k="weight" type="number" step="0.001" min="0" value="' + esc(s.weight) + '" placeholder="跟随商品" oninput="Admin.specEdit(this)"></td>' +
    '<td><button class="sx" type="button" title="删除此型号" onclick="Admin.rmSpec(' + i + ')">×</button></td>' +
    '</tr>').join('');
  $('specHint').textContent = S.specs.length
    ? '共 ' + S.specs.length + ' 个型号 · 型号名称与销售价必填；重量留空则跟随上面填写的单件重量'
    : '还没有型号 · 单规格商品，直接使用上面的销售价与库存';
}
function specEdit(el) {
  const i = Number(el.dataset.i);
  const k = el.dataset.k;
  if (!S.specs[i] || !k) return;
  S.specs[i][k] = el.value;
}
function addSpec() {
  if (S.specs.length >= 60) { toast('最多 60 个型号'); return; }
  S.specs.push({ id: '', name: '', price: $('fPrice').value.trim(), stock: '', weight: '' });
  renderSpecs();
  const trs = $('specBody').querySelectorAll('tr');
  const last = trs[trs.length - 1];
  if (last) { const inp = last.querySelector('input'); if (inp) inp.focus(); }
}
function rmSpec(i) {
  S.specs.splice(i, 1);
  renderSpecs();
}
/* 校验并整理表单里的型号；返回 { specs } 或 { msg } */
function specPayload() {
  const out = [];
  for (let i = 0; i < S.specs.length; i++) {
    const s = S.specs[i] || {};
    const name = String(s.name == null ? '' : s.name).trim();
    const priceRaw = String(s.price == null ? '' : s.price).trim();
    const stockRaw = String(s.stock == null ? '' : s.stock).trim();
    const weightRaw = String(s.weight == null ? '' : s.weight).trim();
    if (!name && !priceRaw && !stockRaw && !weightRaw) continue; // 整行留空按未填处理
    const at = '第 ' + (i + 1) + ' 个型号';
    if (!name) return { msg: at + '缺少型号名称' };
    if (name.length > 40) return { msg: at + '的型号名称最多 40 个字' };
    if (!/^\d+(?:\.\d{1,2})?$/.test(priceRaw)) return { msg: at + '的销售价不正确（元，最多两位小数）' };
    if (stockRaw !== '' && !/^\d{1,6}$/.test(stockRaw)) return { msg: at + '的库存不正确' };
    if (weightRaw !== '' && !/^\d{1,3}(?:\.\d{1,3})?$/.test(weightRaw)) return { msg: at + '的重量不正确（kg，最多三位小数）' };
    out.push({
      id: s.id || '',
      name,
      price: parseFloat(priceRaw),
      stock: stockRaw === '' ? 0 : parseInt(stockRaw, 10),
      weight: weightRaw === '' ? '' : parseFloat(weightRaw)
    });
  }
  return { specs: out };
}

function resetForm() {
  S.editingId = null;
  S.images = [];
  S.specs = [];
  renderSpecs();
  $('formTitle').textContent = '基本信息';
  $('newMenuText').textContent = '新建商品';
  ['fName', 'fSku', 'fPrice', 'fOld', 'fWeight', 'fTags', 'fDesc'].forEach(id => $(id).value = '');
  $('fStock').value = ''; $('fSales').value = '0';
  $('fSwOn').classList.add('on'); $('fOnText').textContent = '已开启';
  $('fSwRec').classList.add('on'); $('fRecText').textContent = '已开启';
  renderUploader();
}
function editGoods(id) {
  const g = S.goods.find(x => x.id === id);
  if (!g) return;
  S.editingId = id;
  S.images = (g.imageList && g.imageList.length) ? g.imageList.slice() : (g.image ? [g.image] : []);
  $('formTitle').textContent = '编辑商品 · ' + g.id;
  $('newMenuText').textContent = '编辑商品';
  $('fName').value = g.name;
  $('fCat').value = g.cat;
  $('fSku').value = g.id;
  $('fPrice').value = g.price;
  $('fOld').value = g.old || '';
  $('fStock').value = g.stock;
  $('fSales').value = g.sales || 0;
  $('fWeight').value = g.weight === '' || g.weight == null ? '' : g.weight;
  S.specs = (Array.isArray(g.specs) ? g.specs : []).map(s => ({
    id: s.id || '',
    name: s.name || '',
    price: s.price === '' || s.price == null ? '' : s.price,
    stock: s.stock == null ? '' : s.stock,
    weight: s.weight === '' || s.weight == null ? '' : s.weight
  }));
  renderSpecs();
  $('fTags').value = (g.tags || []).join(',');
  $('fDesc').value = g.desc || '';
  $('fSwOn').classList.toggle('on', g.on !== false);
  $('fOnText').textContent = g.on !== false ? '已开启' : '已关闭';
  $('fSwRec').classList.toggle('on', !!g.hot);
  $('fRecText').textContent = g.hot ? '已开启' : '已关闭';
  renderUploader();
  go('new');
}
function detailGoods(id) {
  const g = S.goods.find(x => x.id === id);
  if (!g) return;
  dialog('商品详情 · ' + g.id,
    g.name + '\n分类：' + catName(g.cat) + '　售价：¥' + money(g.price) +
    '\n重量：' + (g.weight === '' || g.weight == null ? '默认（跟随站点设置）' : weightText(g.weight) + ' / 件') +
    '\n型号：' + (Array.isArray(g.specs) && g.specs.length
      ? g.specs.map(s => s.name + '（¥' + money(s.price) + '／库存 ' + (s.stock || 0) +
        (s.weight === '' || s.weight == null ? '' : '／' + weightText(s.weight)) + '）').join('\n　　　')
      : '单规格') +
    '\n库存：' + g.stock + '　销量：' + (g.sales || 0) + '　状态：' + (g.on !== false ? '在售' : '已下架') +
    '\n商品图：' + (Array.isArray(g.imageList) ? g.imageList.length : (g.image ? 1 : 0)) + ' 张（第 1 张为主图）' +
    '\n标签：' + (g.tags || []).join('、') + '　描述：' + (g.desc || '（无）'));
}
function renderUploader() {
  const area = $('upArea');
  area.querySelectorAll('.uth').forEach(n => n.remove());
  const html = S.images.map((src, i) =>
    '<div class="uth">' +
    '<img src="' + esc(adminImage(src)) + '" alt="" title="点击预览" onclick="Admin.previewImg(' + i + ')">' +
    '<span class="x" onclick="Admin.rmImg(' + i + ')">×</span>' +
    (i === 0 ? '<span class="ok">主图</span>' : '') +
    (S.images.length > 1 ? '<span class="mv">' +
      (i > 0 ? '<b title="左移" onclick="Admin.moveImg(' + i + ',-1)">◀</b>' : '<i></i>') +
      (i < S.images.length - 1 ? '<b title="右移" onclick="Admin.moveImg(' + i + ',1)">▶</b>' : '<i></i>') +
      '</span>' : '') +
    '</div>').join('');
  area.insertAdjacentHTML('afterbegin', html);
  $('upHint').textContent = S.images.length ? ('已上传 ' + S.images.length + '/' + MAX_IMAGES + ' 张 · 第 1 张为主图，小程序详情页按顺序轮播') : '尚未上传图片';
}
function rmImg(i) { S.images.splice(i, 1); renderUploader(); }
function moveImg(i, step) {
  const j = i + step;
  if (j < 0 || j >= S.images.length) return;
  const t = S.images[i]; S.images[i] = S.images[j]; S.images[j] = t;
  renderUploader();
}
function previewImg(i) { window.open(adminImage(S.images[i]), '_blank'); }

function saveGoods(forceOn) {
  const name = $('fName').value.trim();
  const cat = $('fCat').value;
  const price = parseFloat($('fPrice').value);
  const stock = parseInt($('fStock').value, 10);
  const sp = specPayload();
  if (sp.msg) { toast(sp.msg); return; }
  const specs = sp.specs || [];
  if (!name) { toast('请填写商品名称'); $('fName').focus(); return; }
  if (!cat) { toast('请选择商品分类'); return; }
  // 有型号时售价与库存由型号决定，商品上的售价/库存只作为「起售价 / 合计库存」展示
  if (!specs.length && !(price >= 0)) { toast('请填写正确的销售价'); return; }
  if (!specs.length && !(stock >= 0)) { toast('请填写正确的库存'); return; }

  const on = forceOn ? true : $('fSwOn').classList.contains('on');
  const hot = $('fSwRec').classList.contains('on');
  const weightRaw = $('fWeight').value.trim();
  if (weightRaw !== '' && !/^\d{1,3}(?:\.\d{1,3})?$/.test(weightRaw)) { toast('请填写正确的重量（kg，最多三位小数）'); $('fWeight').focus(); return; }
  const weight = weightRaw === '' ? '' : parseFloat(weightRaw);
  // 有型号时：商品售价取型号最低价，库存取型号合计（服务端会再算一遍，这里让本地/MOCK 保持一致）
  const specMin = specs.length ? specs.reduce((m, s) => Math.min(m, s.price), Infinity) : null;
  const specStock = specs.length ? specs.reduce((n, s) => n + (Number(s.stock) || 0), 0) : null;
  const payload = {
    name, cat,
    price: specs.length ? specMin : price,
    stock: specs.length ? specStock : stock,
    specs: specs.map((s, i) => ({ id: s.id || ('S' + (i + 1)), name: s.name, price: s.price, stock: s.stock, weight: s.weight })),
    old: $('fOld').value ? parseFloat($('fOld').value) : '',
    weight,
    sales: parseInt($('fSales').value, 10) || 0,
    tags: $('fTags').value.split(/[,，]/).map(s => s.trim()).filter(Boolean),
    desc: $('fDesc').value.trim(),
    image: S.images[0] || '', imageList: S.images.slice(),
    on, hot
  };

  const next = () => {
    if (S.editingId) {
      const idx = S.goods.findIndex(g => g.id === S.editingId);
      if (idx >= 0) S.goods[idx] = Object.assign({}, S.goods[idx], payload, { id: S.editingId });
    } else {
      const id = $('fSku').value.trim() || ('WJ-' + String(9000 + S.goods.length + 1));
      if (S.goods.some(g => g.id === id)) { toast('SKU 已存在'); return; }
      payload.id = id;
      if (!payload.em) { payload.em = '📦'; payload.bg = '#F2F4F7'; }
      S.goods.unshift(payload);
    }
    persist();
    toast(S.editingId ? '商品已更新' : '商品已上架');
    S.editingId = null;
    resetForm();
    go('goods');
  };

  if (USE_MOCK) { next(); return; }
  const body = Object.assign({ id: S.editingId || undefined }, payload);
  api('/api/goods', body).then(saved => {
    if (S.editingId) {
      const idx = S.goods.findIndex(g => g.id === S.editingId);
      if (idx >= 0) S.goods[idx] = saved;
    } else S.goods.unshift(saved);
    toast('商品已保存');
    S.editingId = null;
    resetForm();
    go('goods');
  }).catch(e => toast('保存失败：' + e.message));
}
function toggleGoods(el) {
  const id = el.dataset.id;
  const g = S.goods.find(x => x.id === id);
  if (!g) return;
  const on = !(g.on !== false);
  g.on = on;
  el.classList.toggle('on', on);
  persist();
  toast(on ? '已上架' : '已下架');
  if (!USE_MOCK) api('/api/goods/' + id + '/status', { on }).catch(e => toast('同步失败：' + e.message));
}
function removeGoods(id) {
  const g = S.goods.find(x => x.id === id);
  dialog('删除商品', '确定删除「' + (g ? g.name : id) + '」吗？此操作不可恢复。').then(ok => {
    if (!ok) return;
    S.goods = S.goods.filter(x => x.id !== id);
    persist();
    renderGoods();
    toast('已删除');
    if (!USE_MOCK) api('/api/goods/' + id, undefined, 'DELETE').catch(e => toast('同步失败：' + e.message));
  });
}

/* ================= 分类管理 ================= */
function renderCats() {
  const kw = ($('cKw').value || '').trim().toLowerCase();
  let list = S.cats.slice();
  if (kw) list = list.filter(c => c.name.toLowerCase().indexOf(kw) >= 0 || c.key.indexOf(kw) >= 0);
  $('catBody').innerHTML = list.length ? list.map((c, i) =>
    '<tr>' +
    '<td style="color:#9AA1AC">⠿ ' + (i + 1) + '</td>' +
    '<td style="font-size:20px">' + esc(c.icon) + '</td>' +
    '<td><b>' + esc(c.name) + '</b></td>' +
    '<td style="color:#9AA1AC;font-family:Consolas,monospace;font-size:12px">' + esc(c.key) + '</td>' +
    '<td>' + S.goods.filter(g => g.cat === c.key).length + '</td>' +
    '<td><span class="sw' + (c.on !== false ? ' on' : '') + '" onclick="Admin.toggleCat(this,' + "'" + esc(c.id) + "'" + ')"></span></td>' +
    '<td><button class="lnk o" onclick="Admin.editCat(' + "'" + esc(c.id) + "'" + ')">编辑</button>' +
    '<button class="lnk r" onclick="Admin.removeCat(' + "'" + esc(c.id) + "'" + ')">删除</button></td>' +
    '</tr>').join('')
    : '<tr><td colspan="7" class="empty-row">没有匹配的分类</td></tr>';
  $('catPager').textContent = '共 ' + S.cats.length + ' 条';
}
function toggleCat(el, id) {
  const c = S.cats.find(x => x.id === id);
  if (!c) return;
  c.on = !(c.on !== false);
  el.classList.toggle('on', c.on !== false);
  persist();
  if (!USE_MOCK) api('/api/categories', c).catch(e => toast('同步失败：' + e.message));
}
function editCat(id) {
  const c = S.cats.find(x => x.id === id);
  if (!c) return;
  dialog('编辑分类', '分类名称（分类标识 ' + c.key + ' 不变）：', { input: c.name }).then(v => {
    if (v === null || v === undefined) return;
    if (!v) { toast('名称不能为空'); return; }
    c.name = v;
    persist(); renderCats();
    toast('已更新');
    if (!USE_MOCK) api('/api/categories', c).catch(e => toast('同步失败：' + e.message));
  });
}
function newCat() {
  dialog('新增分类', '输入分类名称：', { input: '' }).then(v => {
    if (v === null) return;
    if (!v) { toast('名称不能为空'); return; }
    const icons = ['⚡', '🪛', '🔩', '🚿', '💡', '🦺', '🎨', '🧱', '🪚', '🧰'];
    const c = {
      id: 'c' + Date.now(),
      key: 'cat_' + Date.now().toString(36).slice(-5),
      name: v, icon: icons[S.cats.length % icons.length], bg: '#FFF1E6', on: true
    };
    S.cats.push(c);
    persist(); renderCats();
    toast('分类已新增');
    if (!USE_MOCK) api('/api/categories', c).catch(e => toast('同步失败：' + e.message));
  });
}
function removeCat(id) {
  const c = S.cats.find(x => x.id === id);
  if (!c) return;
  const n = S.goods.filter(g => g.cat === c.key).length;
  if (n) { toast('该分类下有 ' + n + ' 件商品，请先移出'); return; }
  dialog('删除分类', '确定删除「' + c.name + '」吗？').then(ok => {
    if (!ok) return;
    S.cats = S.cats.filter(x => x.id !== id);
    persist(); renderCats();
    toast('已删除');
    if (!USE_MOCK) api('/api/categories/' + id, undefined, 'DELETE').catch(e => toast('同步失败：' + e.message));
  });
}

/* ================= 订单管理 ================= */
const OTABS = [
  { k: 'all', t: '全部' }, { k: 'pending', t: '待付款' }, { k: 'paid', t: '待发货' },
  { k: 'shipped', t: '待收货' }, { k: 'done', t: '已完成' },
  { k: 'refunding', t: '售后中' }, { k: 'refunded', t: '已退款' }, { k: 'closed', t: '已取消' },
  { k: 'aftersale', t: '处理中售后' }
];
function ordFiltered() {
  const kw = ($('oKw').value || '').trim().toLowerCase();
  let list = S.orders.slice();
  if (S.oTab === 'aftersale') list = list.filter(o => o.refund && OPEN_STATES.includes(saleStateOf(o.refund)));
  else if (S.oTab !== 'all') list = list.filter(o => o.status === S.oTab);
  if (kw) list = list.filter(o =>
    String(o.id).toLowerCase().indexOf(kw) >= 0 ||
    (o.address && (o.address.name + o.address.phone).toLowerCase().indexOf(kw) >= 0));
  return list;
}
function renderOrders() {
  const counts = { all: S.orders.length };
  ['pending', 'paid', 'shipped', 'done', 'refunding', 'refunded', 'closed'].forEach(k => counts[k] = S.orders.filter(o => o.status === k).length);
  counts.aftersale = S.orders.filter(o => o.refund && OPEN_STATES.includes(saleStateOf(o.refund))).length;
  $('ordTabs').innerHTML = OTABS.map(t =>
    '<span class="tab' + (S.oTab === t.k ? ' on' : '') + '" data-k="' + t.k + '" onclick="Admin.setOrdTab(\'' + t.k + '\')">' +
    t.t + ' ' + (counts[t.k] || 0) + '</span>').join('');

  const list = ordFiltered();
  const pages = Math.max(1, Math.ceil(list.length / S.oSize));
  if (S.oPage > pages) S.oPage = pages;
  const rows = list.slice((S.oPage - 1) * S.oSize, S.oPage * S.oSize);
  const pend = counts.pending + counts.paid + counts.refunding;
  $('badgeOrders').textContent = pend;
  $('ordSub').textContent = '今日新单 ' + S.orders.filter(o => o.day === fmtDay(new Date())).length +
    ' · 待处理 ' + pend + (counts.aftersale ? '（含售后 ' + counts.aftersale + '）' : '');

  $('ordBody').innerHTML = rows.length ? rows.map(o => {
    const it = o.items && o.items[0] || { name: '—', count: 0, em: '📦', bg: '#F2F4F7' };
    const extra = (o.items || []).reduce((s, x) => s + x.count, it.count ? -it.count : 0);
    const acts = {
      pending: '<button class="lnk o" onclick="Admin.closeOrder(\'' + o.id + '\')">关闭</button>' +
        (o.mode === 'v3' ? '<button class="lnk o" onclick="Admin.payQuery(\'' + o.id + '\')">查单补单</button>' : '') +
        '<button class="lnk" onclick="Admin.detailOrder(\'' + o.id + '\')">详情</button>',
      paid: '<button class="lnk o" onclick="Admin.shipOrder(\'' + o.id + '\')">' + (o.delivery === 'pickup' ? '备货完成' : '发货') + '</button><button class="lnk" onclick="Admin.refundOrder(\'' + o.id + '\')">退款</button><button class="lnk" onclick="Admin.detailOrder(\'' + o.id + '\')">详情</button>',
      shipped: '<button class="lnk o" onclick="Admin.logisticsOrder(\'' + o.id + '\')">物流录入</button><button class="lnk" onclick="Admin.refundOrder(\'' + o.id + '\')">退款</button><button class="lnk" onclick="Admin.detailOrder(\'' + o.id + '\')">详情</button>',
      done: '<button class="lnk" onclick="Admin.detailOrder(\'' + o.id + '\')">详情</button><button class="lnk o" onclick="Admin.logisticsOrder(\'' + o.id + '\')">物流录入</button><button class="lnk o" onclick="Admin.refundOrder(\'' + o.id + '\')">退款</button>',
      refunding: '<button class="lnk o" onclick="Admin.refundOrder(\'' + o.id + '\')">处理售后</button><button class="lnk" onclick="Admin.detailOrder(\'' + o.id + '\')">详情</button>',
      refunded: '<button class="lnk" onclick="Admin.detailOrder(\'' + o.id + '\')">详情</button>',
      closed: '<button class="lnk" onclick="Admin.detailOrder(\'' + o.id + '\')">详情</button>'
    }[o.status] || '';
    return '<tr>' +
      '<td style="font-family:Consolas,monospace;font-size:12px">' + esc(o.id) +
      '<div class="cell-sub">' + (o.status === 'pending' ? '未支付' : (o.mode === 'mock' ? '微信支付 · 模拟' : '微信支付 · v3')) + '</div>' +
      (o.remindAt ? '<div class="cell-sub" style="color:#C77700">⏰ 提醒发货 ' + esc(String(o.remindAt).slice(5, 16)) +
        (Number(o.remindCount) > 1 ? '（' + Number(o.remindCount) + ' 次）' : '') + '</div>' : '') +
      '</td>' +
      '<td><div class="gcell"><span class="th">' + esc(it.em || '📦') + '</span><div><div class="nm">' + esc(it.name) + (it.specName ? ' · ' + esc(it.specName) : '') + ' ×' + it.count +
      (extra > 0 ? '</div><div class="id">另 ' + extra + ' 件商品' : '') + '</div></div></div></td>' +
      '<td>' + esc(o.address ? o.address.name : '—') + '<div class="cell-sub">' + esc(o.address ? o.address.phone : '') + '</div>' +
      (o.delivery === 'pickup' ? '<div class="cell-sub" style="color:#2F6FED">🏬 到店自提</div>' : '') + '</td>' +
      '<td><b>¥' + money(o.total) + '</b>' +
      (Number(o.discount) > 0 ? '<div class="cell-sub">优惠 -¥' + money(o.discount) + '</div>' : '') +
      (o.couponId ? '<div class="cell-sub">券 ' + esc(o.couponId) + '</div>' : '') +
      '</td>' +
      '<td><span class="pill ' + PILL[o.status] + '">' + STATUS[o.status] + '</span>' +
      (o.refund ? '<div class="cell-sub" style="color:' + (o.refund.needsCheck ? '#C0392B' : '#C77700') + '">' +
        (o.refund.needsCheck ? '⚠ ' : '') + esc(SALE_TYPE[saleTypeOf(o.refund)] + ' · ' + (REFUND_STATE[saleStateOf(o.refund)] || '—')) + '</div>' : '') +
      (o.refund && o.refund.offline && o.refund.offline.voucher ? '<div class="cell-sub">线下凭证 ' + esc(o.refund.offline.voucher) + '</div>' : '') +
      '</td>' +
      '<td>' + esc(String(o.createdAt).slice(5, 16)) + '</td>' +
      '<td>' + acts + '</td></tr>';
  }).join('') : '<tr><td colspan="7" class="empty-row">没有匹配的订单</td></tr>';

  $('ordPager').textContent = '共 ' + list.length + ' 条 · 第 ' + S.oPage + '/' + pages + ' 页';
}
function setOrdTab(k) { S.oTab = k; S.oPage = 1; renderOrders(); }
function detailOrder(id) {
  const o = S.orders.find(x => x.id === id);
  if (!o) return;
  const items = (o.items || []).map(i => '　· ' + i.name + (i.specName ? ' · ' + i.specName : '') + ' ×' + i.count + '（¥' + money(i.price) + '）').join('\n');
  const discount = Number(o.discount) || 0;
  const subtotal = Math.max(0, Number(o.total || 0) - Number(o.fee || 0) + discount);
  const sh = o.shipping || {};
  const expressNo = sh.no || o.express || '';
  const lines = [
    '状态：' + STATUS[o.status] + '　下单：' + (o.createdAt || '—'),
    '金额：商品 ¥' + money(subtotal) + ' + 运费 ¥' + money(o.fee) +
      (discount > 0 ? ' - 优惠 ¥' + money(discount) : '') + ' = ¥' + money(o.total),
    '优惠券：' + (o.couponId ? String(o.couponId) + '（抵扣 ¥' + money(discount) + '）' : '未使用'),
    '提醒发货：' + (o.remindAt ? o.remindAt + '（共 ' + (Number(o.remindCount) || 1) + ' 次）' : '买家未提醒'),
    '买家：' + (o.address ? o.address.name + ' ' + o.address.phone : '—'),
    '配送：' + (o.delivery === 'pickup' ? '到店自提（免运费，无需快递单号）' : '快递配送'),
    '地址：' + (o.address ? o.address.text : '—'),
    '物流：' + (expressNo ? (sh.company || '快递') + ' ' + expressNo + (sh.updatedAt ? '（更新于 ' + sh.updatedAt + '）' : '') : '尚未发货'),
    (sh.traces && sh.traces.length ? '物流轨迹：\n' + sh.traces.map(t => '　' + t.time + '　' + t.text).join('\n') : ''),
    (o.refund ? '售后：' + (SALE_TYPE[saleTypeOf(o.refund)] || '仅退款') + '　' + (REFUND_STATE[saleStateOf(o.refund)] || o.refund.state) +
      (HAS_MONEY.includes(saleTypeOf(o.refund)) ? '　¥' + money(o.refund.amount) : '　（不涉及退款）') +
      '　原因：' + (o.refund.reason || '—') +
      (o.refund.appliedAt ? '　申请：' + o.refund.appliedAt : '') +
      (o.refund.decidedAt ? '　处理：' + o.refund.decidedAt : '') +
      (o.refund.receivedAt ? '　收货：' + o.refund.receivedAt : '') +
      (o.refund.refundedAt ? '　到账：' + o.refund.refundedAt : '') +
      (o.refund.completedAt ? '　完成：' + o.refund.completedAt : '') +
      (o.refund.note ? '\n商家说明：' + o.refund.note : '') +
      (o.refund.returnAddress ? '\n寄回地址：' + o.refund.returnAddress : '') +
      (o.refund.returnNo ? '\n买家寄回：' + (o.refund.returnCompany || '快递') + ' ' + o.refund.returnNo : '') +
      (o.refund.exchangeNo ? '\n商家寄出：' + (o.refund.exchangeCompany || '快递') + ' ' + o.refund.exchangeNo : '') +
      (o.refund.needsCheck ? '\n⚠ 待核实：' + (o.refund.lastError || o.refund.abnormalReason || '需人工确认资金是否真正退出') : '') +
      (o.refund.outRefundNo ? '\n退款单号：' + o.refund.outRefundNo + (o.refund.channel === 'offline' ? '（线下退款）' : '') : '') +
      (o.refund.refundId ? '\n微信退款单号：' + o.refund.refundId : '') +
      (o.refund.offline && o.refund.offline.voucher ? '\n线下退款：' + (OFFLINE_CHANNEL[o.refund.offline.channel] || '线下') +
        '　凭证号 ' + o.refund.offline.voucher + '（' + (o.refund.offline.stage === 'confirmed' ? '已确认到账 ' + (o.refund.offline.confirmedAt || '') : '待确认到账') + '）' : '') : ''),
    '商品：\n' + items
  ].filter(Boolean);
  dialog('订单 ' + o.id, lines.join('\n'), { wide: true });
}
function closeOrder(id) {
  dialog('关闭订单', '确定关闭订单 ' + id + ' 吗？').then(ok => {
    if (!ok) return;
    const o = S.orders.find(x => x.id === id);
    if (o) { o.status = 'closed'; persist(); renderOrders(); toast('订单已关闭'); }
    if (!USE_MOCK) api('/api/orders/' + id + '/cancel', {}).catch(e => toast('同步失败：' + e.message));
  });
}

/* ---- 售后：同意 / 拒绝 / 查询进度 / 确认收货 / 寄出换货补寄 / 发起退款 ---- */
const SALE_DONE_TIP = {
  agree: '已同意售后申请', reject: '已拒绝售后申请', sync: '已同步退款进度',
  receive: '已确认收到退回商品', ship: '已登记寄出', refund: '退款已提交'
};
/* 勾选/取消「线下退款」时展开凭证与确认到账两个区块 */
function toggleOffline(on) {
  const show = v => { const el = $(v); if (el) el.style.display = on ? '' : 'none'; };
  show('rfOfflineBox'); show('rfOffVoucherBox'); show('rfOffConfirmBox');
  if (!on) { const c = $('rfOffConfirm'); if (c) c.checked = false; }
}
function refundOrder(id) {
  const o = S.orders.find(x => x.id === id);
  if (!o) return;
  if (o.status === 'pending' || o.status === 'closed') { toast('未支付的订单无需退款'); return; }
  if (o.status === 'refunded') { toast('该订单已退款完成'); return; }
  const rf = o.refund || null;
  const type = saleTypeOf(rf);
  const state = saleStateOf(rf);
  const amount = rf && Number(rf.amount) ? Number(rf.amount) : Number(o.total || 0);
  const hasMoney = HAS_MONEY.includes(type);
  const needReturn = NEED_RETURN.includes(type);
  const exchange = type === 'exchange' || type === 'reship';

  // 按售后类型 + 当前状态给出可执行动作（服务端会再次校验）
  const opts = [];
  if (!rf || ['applied', 'rejected', 'failed', 'cancelled'].includes(state)) {
    opts.push(['agree', needReturn ? '同意申请（等待买家寄回）' : (type === 'reship' ? '同意补寄（等待寄出）' : '同意退款（微信原路退回）')]);
    opts.push(['reject', '拒绝申请']);
  }
  if (needReturn && state === 'returning') opts.push(['receive', '确认收到退回商品']);
  if (needReturn && state === 'received' && hasMoney) opts.push(['refund', '确认收到退货并退款']);
  // 线下已登记但未确认到账：必须再走一次「确认到账」才算退款完成
  if (hasMoney && rf && rf.offline && rf.offline.stage === 'pending' && ['processing', 'applied'].includes(state)) {
    opts.unshift(['refund', '确认线下退款到账（凭证号相同 + 勾选确认）']);
  }
  if (exchange && (state === 'received' || type === 'reship')) opts.push(['ship', '填写寄出快递单号']);
  if (hasMoney && ['applied', 'processing', 'abnormal', 'failed'].includes(state)) opts.push(['sync', '查询微信退款进度']);
  if (!opts.length) opts.push(['sync', '查询微信退款进度']);

  const offlineInfo = (rf && rf.offline) || null;
  const offOn = !!(offlineInfo && offlineInfo.voucher);
  const html =
    '<div class="fld"><label>售后单</label>' +
      '<div class="inp" style="background:#F7F8FA;line-height:38px">' + esc(SALE_TYPE[type] + ' · ' + (REFUND_STATE[state] || '未申请售后') +
        (hasMoney ? ' · ¥' + money(amount) + '（订单实付 ¥' + money(o.total) + '）' : ' · 不涉及退款')) + '</div>' +
    '</div>' +
    (rf && rf.needsCheck ? '<div class="fld"><label>需人工核实</label><div class="inp" style="background:#FFF7E6;line-height:38px;color:#B25E00">' +
      esc(rf.lastError || rf.abnormalReason || '该售后单仍需人工核对资金是否真正退出，核实后再点「确认到账」收口') + '</div></div>' : '') +
    (offlineInfo && offlineInfo.voucher ? '<div class="fld"><label>已登记线下退款</label><div class="inp" style="background:#F7F8FA;line-height:38px">' +
      esc((OFFLINE_CHANNEL[offlineInfo.channel] || '线下') + ' · 凭证号 ' + offlineInfo.voucher + ' · ' + (offlineInfo.at || '')) +
      (offlineInfo.stage === 'confirmed' ? '　已确认到账 ' + esc(offlineInfo.confirmedAt || '') : '　待确认到账') + '</div></div>' : '') +
    (rf && rf.reason ? '<div class="fld"><label>买家申请原因</label><div class="inp" style="background:#F7F8FA;line-height:38px">' + esc(rf.reason) + '</div></div>' : '') +
    (rf && rf.note ? '<div class="fld"><label>买家说明</label><div class="inp" style="background:#F7F8FA;line-height:38px">' + esc(rf.note) + '</div></div>' : '') +
    (rf && rf.returnNo ? '<div class="fld"><label>买家寄回</label><div class="inp" style="background:#F7F8FA;line-height:38px">' + esc((rf.returnCompany || '快递') + ' ' + rf.returnNo) + '</div></div>' : '') +
    '<div class="fld"><label>处理动作 <b>*</b></label>' +
      '<select class="inp" id="rfDecision">' +
        opts.map(x => '<option value="' + x[0] + '">' + x[1] + '</option>').join('') +
      '</select></div>' +
    (needReturn ? '<div class="fld"><label>寄回地址（同意后买家可见）</label>' +
      '<input class="inp" id="rfAddress" value="' + esc((rf && rf.returnAddress) || '') + '" placeholder="选填，例如：XX 省 XX 市 XX 路 1 号 收货人 电话"></div>' : '') +
    (exchange ? '<div class="fld"><label>寄出快递公司</label>' +
      '<input class="inp" id="rfCompany" list="rfExpList" value="' + esc((rf && rf.exchangeCompany) || '顺丰速运') + '" placeholder="选择或直接输入快递公司">' +
      '<datalist id="rfExpList">' + EXPRESS_COMPANIES.map(c => '<option value="' + esc(c) + '"></option>').join('') + '</datalist></div>' +
      '<div class="fld"><label>寄出快递单号</label>' +
      '<input class="inp" id="rfNo" value="' + esc((rf && rf.exchangeNo) || '') + '" placeholder="寄出换货/补寄商品后填写"></div>' : '') +
    '<div class="fld"><label>商家说明（买家在订单详情可见）</label>' +
      '<textarea id="rfNote" placeholder="选填，例如：已确认商品破损，同意退款">' + esc((rf && rf.note) || '') + '</textarea></div>' +
    (hasMoney ? '<div class="fld"><label><input type="checkbox" id="rfOffline"' + (offOn ? ' checked' : '') + ' onchange="Admin.toggleOffline(this.checked)"> 线下退款（微信商户平台/银行转账/现金手工退款，不走微信退款接口）</label>' +
      '<div style="font-size:12px;color:#8A8F99;line-height:1.6">勾选后需填写转账凭证号「登记」，真正把钱转出去后再回来点「确认到账」收口；系统不会把未确认的登记当成已退款。</div></div>' +
      '<div class="fld" id="rfOfflineBox" style="display:' + (offOn ? '' : 'none') + '">' +
        '<label>线下退款渠道 <b>*</b></label>' +
        '<select class="inp" id="rfOffChannel">' +
          Object.keys(OFFLINE_CHANNEL).map(k => '<option value="' + k + '"' + (offlineInfo && offlineInfo.channel === k ? ' selected' : '') + '>' + OFFLINE_CHANNEL[k] + '</option>').join('') +
        '</select></div>' +
      '<div class="fld" id="rfOffVoucherBox" style="display:' + (offOn ? '' : 'none') + '">' +
        '<label>退款凭证号 <b>*</b></label>' +
        '<input class="inp" id="rfOffVoucher" value="' + esc((offlineInfo && offlineInfo.voucher) || '') + '" placeholder="转账流水号 / 商户平台退款单号，4-64 位字母数字">' +
        '<div style="font-size:12px;color:#8A8F99;margin-top:4px">第一次提交=登记凭证（售后单转「退款处理中」）；同一凭证号再次提交并勾选下方「确认到账」= 完成退款。</div></div>' +
      '<div class="fld" id="rfOffConfirmBox" style="display:' + (offOn ? '' : 'none') + '"><label><input type="checkbox" id="rfOffConfirm"> 我已确认这笔钱真实退出（确认到账，订单置已退款）</label></div>' : '');

  formDialog('售后处理 · ' + o.id, html, '提交').then(ok => {
    if (!ok) return;
    const decision = ($('rfDecision') && $('rfDecision').value) || 'agree';
    const note = (($('rfNote') && $('rfNote').value) || '').trim().slice(0, 200);
    const offline = !!(hasMoney && $('rfOffline') && $('rfOffline').checked);
    const address = (($('rfAddress') && $('rfAddress').value) || '').trim().slice(0, 200);
    const company = (($('rfCompany') && $('rfCompany').value) || '').trim().slice(0, 40);
    const no = (($('rfNo') && $('rfNo').value) || '').trim().slice(0, 60);
    const offlineChannel = (($('rfOffChannel') && $('rfOffChannel').value) || 'wechat');
    const offlineVoucher = (($('rfOffVoucher') && $('rfOffVoucher').value) || '').trim().slice(0, 64);
    const confirmOffline = !!(offline && $('rfOffConfirm') && $('rfOffConfirm').checked);
    if (decision === 'sync' && !rf) { toast('该订单没有售后申请'); return; }
    if (decision === 'ship' && !no) { toast('请填写寄出快递单号'); return; }
    if (offline && !offlineVoucher) { toast('线下退款必须填写转账凭证号，未真正退款的登记不会把订单标成已退款'); return; }
    if (offline && !confirmOffline && !/^[A-Za-z0-9_-]{4,64}$/.test(offlineVoucher)) {
      toast('凭证号只支持 4-64 位字母、数字、下划线或短横线'); return;
    }
    const stamp = nowStr();
    const localTips = Object.assign({}, SALE_DONE_TIP, { sync: '本地模式无法查询，请到商户平台确认', agree: '已同意，本地模式已更新状态' });
    const applyLocal = () => {
      const cur = o.refund || {
        outRefundNo: o.id + 'R1', type: 'refund', state: 'applied', amount: Number(o.total || 0),
        reason: '商家主动退款', from: o.status, appliedAt: stamp, channel: 'wechat'
      };
      const curType = saleTypeOf(cur);
      cur.decidedAt = stamp;
      if (note) cur.note = note;
      if (decision === 'reject') {
        cur.state = 'rejected';
        o.status = cur.from || 'paid';
      } else if (decision === 'sync') {
        // 本地模式没有微信后台，保持原状，仅提示
      } else if (decision === 'receive') {
        cur.state = 'received';
        cur.receivedAt = stamp;
      } else if (decision === 'ship') {
        cur.exchangeCompany = company;
        cur.exchangeNo = no;
        cur.shippedAt = stamp;
        cur.state = 'success';
        cur.completedAt = stamp;
        o.status = cur.from || 'done';
      } else if (decision === 'refund' || HAS_MONEY.includes(curType)) {
        if (offline) {
          // 本地模式同样两段式：先登记凭证 → 再确认到账，避免一点就标已退款
          const reg = cur.offline || {};
          if (confirmOffline) {
            if (!reg.voucher) { toast('请先登记线下退款凭证号，再确认到账'); return; }
            cur.state = 'success';
            cur.channel = 'offline';
            cur.needsCheck = false;
            cur.refundedAt = stamp;
            cur.completedAt = stamp;
            cur.offline = Object.assign({}, reg, { stage: 'confirmed', confirmedAt: stamp, confirmedBy: 'admin' });
            o.status = 'refunded';
            toast('已确认线下退款到账');
          } else {
            cur.state = 'processing';
            cur.channel = 'offline';
            cur.needsCheck = true;
            cur.updatedAt = stamp;
            cur.offline = { voucher: offlineVoucher, channel: offlineChannel, stage: 'pending', at: stamp, operator: 'admin' };
            toast('已登记线下退款凭证，请在真正转出资金后再确认到账');
          }
        } else {
          cur.state = 'success';
          cur.channel = 'wechat';
          cur.refundedAt = stamp;
          cur.completedAt = stamp;
          o.status = 'refunded';
        }
      } else {
        cur.state = curType === 'reship' ? 'received' : 'returning';
      }
      if (address) cur.returnAddress = address;
      o.refund = cur;
      persist();
      renderOrders();
      renderDash();
      toast(localTips[decision] || '已处理');
    };
    if (USE_MOCK) { applyLocal(); return; }
    const followUp = decision === 'receive' || decision === 'ship' || decision === 'refund';
    const path = '/api/orders/' + encodeURIComponent(id) + (followUp ? '/aftersale' : '/refund');
    const body = followUp
      ? { scope: 'admin', action: decision, note, offline, address, company, no, offlineChannel, offlineVoucher, confirmOffline }
      : { decision, note, offline, address, offlineChannel, offlineVoucher, confirmOffline };
    api(path, body).then(saved => {
      if (saved && saved.id) {
        Object.assign(o, saved);
        persist();
        renderOrders();
        renderDash();
        toast(saved.warning || SALE_DONE_TIP[decision] || '已处理');
      } else {
        applyLocal();
      }
    }).catch(e => toast('售后处理失败：' + e.message));
  });
}

/* ---- 发货：快递公司 + 运单号 ---- */
const EXPRESS_COMPANIES = ['顺丰速运', '京东物流', '中通快递', '圆通速递', '韵达快递', '申通快递', '极兔速递', '德邦物流', '邮政 EMS'];
function shipOrder(id, keep) {
  const o = S.orders.find(x => x.id === id);
  if (!o) return;
  if (o.status !== 'paid') { toast('仅待发货订单可发货'); return; }
  // 到店自提没有快递环节：商家备好货直接点「完成」，订单转为已完成
  if (o.delivery === 'pickup') {
    dialog('自提订单备货完成', '该订单为「到店自提」，无需填写快递单号。\n确认买家已提货后点「确定」，订单将标记为已完成。', { okText: '确认完成' }).then(done => {
      if (!done) return;
      const applyLocal = () => {
        o.status = 'done';
        o.doneAt = o.doneAt || nowStr();
        persist();
        renderOrders();
        toast('自提订单已完成');
      };
      if (USE_MOCK) { applyLocal(); return; }
      api('/api/orders/' + encodeURIComponent(id) + '/confirm', {}).then(saved => {
        if (saved && saved.id) Object.assign(o, saved); else applyLocal();
        persist();
        renderOrders();
        toast('自提订单已完成');
      }).catch(e => toast('操作失败：' + e.message));
    });
    return;
  }
  const initCompany = keep ? keep.company : ((o.shipping && o.shipping.company) || '顺丰速运');
  const initNo = keep ? keep.no : ((o.shipping && o.shipping.no) || 'SF' + Math.floor(1e9 + Math.random() * 9e9));
  const html =
    '<div class="fld"><label>快递公司 <b>*</b></label>' +
      '<input class="inp" id="shCompany" list="shExpList" value="' + esc(initCompany) + '" placeholder="选择或直接输入快递公司">' +
      '<datalist id="shExpList">' + EXPRESS_COMPANIES.map(c => '<option value="' + esc(c) + '"></option>').join('') + '</datalist>' +
    '</div>' +
    '<div class="fld"><label>快递单号 <b>*</b></label>' +
      '<input class="inp" id="shNo" value="' + esc(initNo) + '" placeholder="请输入运单号">' +
    '</div>';
  formDialog('订单发货 · ' + o.id, html, '确认发货').then(ok => {
    if (!ok) return;
    const company = ($('shCompany').value || '').trim().slice(0, 40);
    const express = ($('shNo').value || '').trim().slice(0, 80);
    if (!company) { toast('请选择或填写快递公司'); shipOrder(id, { company, no: express }); return; }
    if (!express) { toast('请输入快递单号'); shipOrder(id, { company, no: express }); return; }
    const applyLocal = () => {
      o.status = 'shipped';
      o.express = express;
      o.shippedAt = o.shippedAt || nowStr();
      o.shipping = Object.assign({}, o.shipping || {}, { company, no: express, traces: (o.shipping && o.shipping.traces) || [], updatedAt: nowStr() });
      persist();
      renderOrders();
      toast('已发货：' + company + ' ' + express);
    };
    if (USE_MOCK) { applyLocal(); return; }
    api('/api/orders/' + encodeURIComponent(id) + '/ship', { express, company }).then(saved => {
      if (saved && saved.id) Object.assign(o, saved); else applyLocal();
      persist();
      renderOrders();
      toast('已发货：' + company + ' ' + express);
    }).catch(e => toast('发货失败：' + e.message));
  });
}

/* ---- 物流录入：公司 / 单号 / 轨迹（每行「YYYY-MM-DD HH:mm:ss 描述」） ---- */
const TRACE_RE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?\s+(.+)$/;
function parseTraces(raw) {
  const lines = String(raw || '').split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const m = line.match(TRACE_RE);
    if (!m) return { error: '第 ' + (i + 1) + ' 行格式不正确，应为「2026-01-01 09:30:00 快件已发出」' };
    out.push({ time: m[1] + ' ' + m[2] + ':' + (m[3] || '00'), text: m[4].trim().slice(0, 120) });
  }
  if (!out.length) return { error: '请至少填写一条物流轨迹' };
  if (out.length > 100) return { error: '物流轨迹最多 100 条' };
  return { traces: out };
}
function logisticsOrder(id, keep) {
  const o = S.orders.find(x => x.id === id);
  if (!o) return;
  if (o.status !== 'shipped' && o.status !== 'done') { toast('订单发货后才能录入物流'); return; }
  const sh = o.shipping || {};
  const company = keep ? keep.company : (sh.company || '顺丰速运');
  const no = keep ? keep.no : (sh.no || o.express || '');
  const tracesText = keep ? keep.traces : (sh.traces || []).map(t => t.time + ' ' + t.text).join('\n');
  const html =
    '<div class="fld"><label>快递公司 <b>*</b></label>' +
      '<input class="inp" id="lgCompany" list="lgExpList" value="' + esc(company) + '" placeholder="选择或直接输入快递公司">' +
      '<datalist id="lgExpList">' + EXPRESS_COMPANIES.map(c => '<option value="' + esc(c) + '"></option>').join('') + '</datalist>' +
    '</div>' +
    '<div class="fld"><label>快递单号 <b>*</b></label>' +
      '<input class="inp" id="lgNo" value="' + esc(no) + '" placeholder="请输入运单号">' +
    '</div>' +
    '<div class="fld"><label>物流轨迹</label>' +
      '<textarea class="lg-ta" id="lgTraces" placeholder="每行一条，格式：2026-01-01 09:30:00 快件已发出">' + esc(tracesText) + '</textarea>' +
      '<div class="hint" style="margin:0">每行「YYYY-MM-DD HH:mm:ss 描述」，按时间倒序录入（最新在上）；提交时整体替换，最多 100 条</div>' +
    '</div>';
  formDialog('物流录入 · ' + o.id, html, '保存物流', true).then(ok => {
    if (!ok) return;
    const c = ($('lgCompany').value || '').trim().slice(0, 40);
    const n = ($('lgNo').value || '').trim().slice(0, 80);
    const raw = $('lgTraces').value;
    if (!c) { toast('请选择或填写快递公司'); return; }
    if (!n) { toast('请输入快递单号'); return; }
    const parsed = parseTraces(raw);
    if (parsed.error) {
      toast(parsed.error);
      logisticsOrder(id, { company: c, no: n, traces: raw });
      return;
    }
    const traces = parsed.traces;
    const applyLocal = () => {
      o.shipping = { company: c, no: n, traces, updatedAt: nowStr() };
      o.express = n;
      persist();
      renderOrders();
      toast('物流信息已保存（' + traces.length + ' 条轨迹）');
    };
    if (USE_MOCK) { applyLocal(); return; }
    api('/api/orders/' + encodeURIComponent(id) + '/logistics', { company: c, no: n, traces }).then(saved => {
      if (saved && saved.id) Object.assign(o, saved); else applyLocal();
      persist();
      renderOrders();
      toast('物流信息已保存（' + traces.length + ' 条轨迹）');
    }).catch(e => toast('保存失败：' + e.message));
  });
}
/* ---- 支付查单补单：支付回调丢失时，用微信查单把订单补成已支付 ---- */
function payQuery(id) {
  const o = S.orders.find(x => x.id === id);
  if (!o) return;
  if (USE_MOCK) { toast('本地模式无法查单，请到微信商户平台核对'); return; }
  dialog('支付查单补单', '将向微信支付查询订单 ' + id + ' 的真实支付状态。\n\n仅当微信侧确认已支付成功、且金额与订单一致时才会把订单置为待发货；已有交易号不会重复发货。').then(ok => {
    if (!ok) return;
    api('/api/orders/' + encodeURIComponent(id) + '/payquery', {}).then(saved => {
      if (saved && saved.id) {
        Object.assign(o, saved);
        persist();
        renderOrders();
        renderDash();
      }
      toast(saved && saved.warning ? saved.warning : '查单完成，订单已更新');
    }).catch(e => toast('查单失败：' + e.message));
  });
}
function exportCsv() {
  const rows = [['订单号', '状态', '买家', '手机', '金额', '下单时间']];
  ordFiltered().forEach(o => rows.push([o.id, STATUS[o.status], o.address ? o.address.name : '', o.address ? o.address.phone : '', money(o.total), o.createdAt]));
  const csv = '\ufeff' + rows.map(r => r.map(c => {
    const text = String(c);
    const safe = /^[\t\r\n]|^\s*[=+\-@]/.test(text) ? "'" + text : text;
    return '"' + safe.replace(/"/g, '""') + '"';
  }).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'orders-' + fmtDay(new Date()) + '.csv';
  a.click();
  toast('已导出 ' + (rows.length - 1) + ' 条订单');
}

/* ================= 资金对账 ================= */
/* 服务端 /admin/api/refund-flows 返回 { list, total, page, size, sum:{total,success,pending,abnormal,offline}, needsCheck }
 * 线上返回真实流水；file:// 本地模式没有服务端，直接给出提示。 */
const FLOW_STATE_TEXT = { apply: '买家申请', agree: '商家同意', reject: '商家拒绝', cancel: '买家取消售后', return: '买家寄回',
  receive: '商家确认收货', ship: '商家寄出', offline_apply: '线下退款登记', offline_confirm: '线下到账确认',
  refund_request: '提交微信退款', refund_query: '退款查单', uncertain: '结果待核实', processing: '退款处理中',
  success: '退款成功', failed: '退款关闭', abnormal: '退款异常', paid: '支付补单' };
S.flows = S.flows || { page: 1, size: 20, total: 0, sum: null, list: [] };
function flowQuery() {
  const q = new URLSearchParams();
  const st = ($('flState') && $('flState').value) || '';
  const ch = ($('flChannel') && $('flChannel').value) || '';
  const from = (($('flFrom') && $('flFrom').value) || '').trim();
  const to = (($('flTo') && $('flTo').value) || '').trim();
  const kw = (($('flKw') && $('flKw').value) || '').trim();
  if (st) q.set('state', st);
  if (ch) q.set('channel', ch);
  if (/^\d{4}-\d{2}-\d{2}$/.test(from)) q.set('from', from);
  if (/^\d{4}-\d{2}-\d{2}$/.test(to)) q.set('to', to);
  if (kw) q.set('kw', kw);
  return q;
}
function loadFlows(reset) {
  if (reset) S.flows.page = 1;
  if (USE_MOCK) {
    $('flSub').textContent = '本地模式（file://）没有服务端，无法读取资金流水';
    $('flBody').innerHTML = '<tr><td colspan="9" class="empty-row">请通过 /admin/ 访问后台以读取真实退款流水</td></tr>';
    $('flSum').textContent = '';
    $('flPager').textContent = '—';
    return;
  }
  const q = flowQuery();
  q.set('page', S.flows.page);
  q.set('size', S.flows.size);
  api('/api/refund-flows?' + q.toString(), null, 'GET').then(d => {
    S.flows.list = (d && d.list) || [];
    S.flows.total = (d && d.total) || 0;
    S.flows.sum = (d && d.sum) || null;
    renderFlows(d && d.needsCheck);
  }).catch(e => {
    $('flBody').innerHTML = '<tr><td colspan="9" class="empty-row">读取失败：' + esc(e.message) + '</td></tr>';
  });
}
function renderFlows(needsCheck) {
  const d = S.flows;
  const sum = d.sum || {};
  $('flSub').textContent = '共 ' + d.total + ' 条' + (needsCheck ? ' · 待核实 ' + needsCheck + ' 单' : '');
  const n = Number(needsCheck) || 0;
  if ($('badgeFlows')) $('badgeFlows').textContent = n || '0';
  $('flSum').innerHTML = '累计退款尝试 <b>¥' + money(sum.total) + '</b>　成功 <b style="color:#16A34A">¥' + money(sum.success) +
    '</b>　处理中 ¥' + money(sum.pending) + '　异常 <b style="color:#C0392B">¥' + money(sum.abnormal) +
    '</b>　其中线下 ¥' + money(sum.offline) +
    (n ? '　<span style="color:#C0392B">⚠ 有 ' + n + ' 单待人工核实资金是否退出</span>' : '');
  const pages = Math.max(1, Math.ceil(d.total / d.size));
  $('flBody').innerHTML = d.list.length ? d.list.map(f =>
    '<tr>' +
      '<td style="font-size:12px">' + esc(String(f.at || '').slice(0, 16)) + '</td>' +
      '<td style="font-family:Consolas,monospace;font-size:12px">' + esc(f.orderId) + '</td>' +
      '<td>' + esc(f.eventText || FLOW_STATE_TEXT[f.event] || f.event) + '</td>' +
      '<td>' + esc(f.typeText || '—') + '</td>' +
      '<td>' + (f.channel === 'offline' ? '线下' : '微信') + '</td>' +
      '<td>' + (Number(f.amount) ? '<b>¥' + money(f.amount) + '</b>' : '—') + '</td>' +
      '<td>' + esc(REFUND_STATE[f.state] || f.state || '—') + '</td>' +
      '<td>' + esc(f.operator || '—') + '</td>' +
      '<td style="font-size:12px;color:#666">' + esc(f.note || '') + '</td>' +
    '</tr>').join('') : '<tr><td colspan="9" class="empty-row">没有匹配的资金流水</td></tr>';
  $('flPager').innerHTML = '共 ' + d.total + ' 条 · 第 ' + d.page + '/' + pages + ' 页' +
    (pages > 1 ? '　<span class="lnk" onclick="Admin.flowPage(-1)">上一页</span>　<span class="lnk" onclick="Admin.flowPage(1)">下一页</span>' : '');
}
function flowPage(delta) {
  const pages = Math.max(1, Math.ceil(S.flows.total / S.flows.size));
  const next = Math.min(pages, Math.max(1, S.flows.page + delta));
  if (next === S.flows.page) return;
  S.flows.page = next;
  loadFlows(false);
}
function exportFlows() {
  if (USE_MOCK) { toast('本地模式没有服务端流水可导出'); return; }
  if (!S.flows.list.length) { toast('当前没有可导出的流水'); return; }
  const rows = [['时间', '订单号', '退款单号', '微信退款单号', '事件', '售后类型', '渠道', '金额', '售后状态', '订单状态', '操作人', '备注']];
  S.flows.list.forEach(f => rows.push([f.at, f.orderId, f.outRefundNo, f.refundId, FLOW_STATE_TEXT[f.event] || f.event,
    f.typeText || '', f.channel === 'offline' ? '线下' : '微信', money(f.amount), REFUND_STATE[f.state] || f.state || '',
    STATUS[f.orderStatus] || f.orderStatus || '', f.operator || '', f.note || '']));
  const csv = '\ufeff' + rows.map(r => r.map(c => {
    const text = String(c == null ? '' : c);
    const safe = /^[\t\r\n]|^\s*[=+\-@]/.test(text) ? "'" + text : text;
    return '"' + safe.replace(/"/g, '""') + '"';
  }).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'refund-flows-' + fmtDay(new Date()) + '.csv';
  a.click();
  toast('已导出 ' + (rows.length - 1) + ' 条资金流水');
}

/* ================= 评价管理 ================= */
function starsHtml(n) {
  const v = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
  return '<span class="stars">' + '★'.repeat(v) + '<i>' + '★'.repeat(5 - v) + '</i></span>';
}
function reviewGoodsName(r) {
  if (r.goodsName) return r.goodsName;
  const g = S.goods.find(x => x.id === r.goodsId);
  return g ? g.name : (r.goodsId || '—');
}
function reviewQuery() {
  return new Promise((resolve, reject) => {
    if (USE_MOCK) {
      const all = S.reviews.filter(r => !S.rvGoodsId || r.goodsId === S.rvGoodsId);
      const start = (S.rvPage - 1) * S.rvSize;
      resolve({ list: all.slice(start, start + S.rvSize), total: all.length });
      return;
    }
    const qs = 'goodsId=' + encodeURIComponent(S.rvGoodsId) + '&page=' + S.rvPage + '&size=' + S.rvSize;
    api('/api/reviews?' + qs).then(d => resolve({ list: (d && d.list) || [], total: Number(d && d.total) || 0 }), reject);
  });
}
function renderReviews() {
  const sel = $('rvGoods');
  if (sel) {
    sel.innerHTML = '<option value="">全部商品</option>' + S.goods.map(g =>
      '<option value="' + esc(g.id) + '"' + (g.id === S.rvGoodsId ? ' selected' : '') + '>' + esc(trunc(g.name, 28)) + '</option>').join('');
  }
  $('rvBody').innerHTML = '<tr><td colspan="7" class="empty-row">加载中…</td></tr>';
  reviewQuery().then(res => {
    const list = res.list, total = res.total;
    S.rvTotal = total;
    const pages = Math.max(1, Math.ceil(total / S.rvSize));
    if (S.rvPage > pages) { S.rvPage = pages; renderReviews(); return; }
    const hidden = list.filter(r => r.hidden === true).length;
    $('rvSub').textContent = '共 ' + total + ' 条' + (S.rvGoodsId ? '（已按商品筛选）' : '') + ' · 本页隐藏 ' + hidden;
    const badge = $('badgeReviews');
    /* 菜单角标只表示「全部商品」的总量，筛选时不覆盖 */
    if (badge && !S.rvGoodsId) badge.textContent = total > 999 ? '999+' : String(total);
    $('rvBody').innerHTML = list.length ? list.map(r => {
      const g = S.goods.find(x => x.id === r.goodsId) || {};
      const imgs = Array.isArray(r.images) ? r.images : [];
      return '<tr>' +
        '<td><div class="gcell"><span class="th">' + thumbHtml(g) + '</span><div>' +
          '<div class="nm">' + esc(reviewGoodsName(r)) + '</div>' +
          '<div class="id">' + esc(r.orderId || '—') + '</div>' +
        '</div></div></td>' +
        '<td>' + esc(r.nick || '匿名用户') + '</td>' +
        '<td>' + starsHtml(r.rating) + '<div class="cell-sub">' + (Math.round(Number(r.rating) || 0)) + '.0 分</div></td>' +
        '<td><div class="rv-txt">' + esc(trunc(r.content, 60)) + '</div>' +
          (imgs.length ? '<div class="rv-imgs">' + imgs.slice(0, 4).map(u =>
            '<img src="' + esc(adminImage(String(u))) + '" alt="">').join('') +
            (imgs.length > 4 ? '<span>+' + (imgs.length - 4) + '</span>' : '') + '</div>' : '') +
        '</td>' +
        '<td style="font-size:12px;color:var(--t2)">' + esc(String(r.createdAt || '').slice(0, 16)) + '</td>' +
        '<td><span class="pill ' + (r.hidden === true ? 'n' : 'g') + '">' + (r.hidden === true ? '已隐藏' : '显示中') + '</span></td>' +
        '<td><button class="lnk o" onclick="Admin.toggleReview(\'' + esc(r.id) + '\',' + (r.hidden === true ? 'false' : 'true') + ')">' +
          (r.hidden === true ? '显示' : '隐藏') + '</button>' +
        '<button class="lnk r" onclick="Admin.removeReview(\'' + esc(r.id) + '\')">删除</button></td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="7" class="empty-row">' + (S.rvGoodsId ? '该商品暂无评价' : '暂无评价') + '</td></tr>';
    $('rvPager').innerHTML = '<span>共 ' + total + ' 条 · 第 ' + S.rvPage + '/' + pages + ' 页</span>' +
      '<button class="btn gh btn-mini" onclick="Admin.rvGo(-1)"' + (S.rvPage <= 1 ? ' disabled' : '') + '>上一页</button>' +
      '<button class="btn gh btn-mini" onclick="Admin.rvGo(1)"' + (S.rvPage >= pages ? ' disabled' : '') + '>下一页</button>';
  }).catch(e => {
    $('rvSub').textContent = '加载失败';
    $('rvBody').innerHTML = '<tr><td colspan="7" class="empty-row">加载失败：' + esc(e.message) + '</td></tr>';
    $('rvPager').textContent = '—';
  });
}
function rvGo(delta) {
  const pages = Math.max(1, Math.ceil(S.rvTotal / S.rvSize));
  const next = Math.min(pages, Math.max(1, S.rvPage + delta));
  if (next === S.rvPage) return;
  S.rvPage = next;
  renderReviews();
}
function rvFilter() {
  S.rvGoodsId = ($('rvGoods').value || '').trim();
  S.rvPage = 1;
  renderReviews();
}
function rvReset() {
  S.rvGoodsId = '';
  S.rvPage = 1;
  $('rvGoods').value = '';
  renderReviews();
}
function findReview(id) {
  return S.reviews.find(r => r.id === id) || null;
}
function toggleReview(id, hidden) {
  const r = findReview(id);
  const next = hidden === true || hidden === 'true';
  const applyLocal = () => {
    if (r) r.hidden = next;
    persist();
    renderReviews();
    toast(next ? '已隐藏该评价（小程序端不再展示）' : '该评价已恢复展示');
  };
  if (USE_MOCK) { applyLocal(); return; }
  api('/api/reviews/' + encodeURIComponent(id), { hidden: next }).then(saved => {
    if (saved && saved.id) { if (r) Object.assign(r, saved); renderReviews(); }
    else applyLocal();
    toast(next ? '已隐藏该评价（小程序端不再展示）' : '该评价已恢复展示');
  }).catch(e => toast('操作失败：' + e.message));
}
function removeReview(id) {
  const r = findReview(id);
  dialog('删除评价', '确定删除「' + (r ? r.nick || '匿名用户' : id) + '」的这条评价吗？删除后不可恢复（只想前端不展示可用「隐藏」）。').then(ok => {
    if (!ok) return;
    const applyLocal = () => {
      S.reviews = S.reviews.filter(x => x.id !== id);
      persist();
      renderReviews();
      toast('评价已删除');
    };
    if (USE_MOCK) { applyLocal(); return; }
    api('/api/reviews/' + encodeURIComponent(id), undefined, 'DELETE').then(() => {
      S.reviews = S.reviews.filter(x => x.id !== id);
      renderReviews();
      toast('评价已删除');
    }).catch(e => toast('删除失败：' + e.message));
  });
}

/* ================= 优惠券管理 ================= */
function couponTypeLabel(c) { return c.type === 'percent' ? '折扣券' : '满减券'; }
function couponRule(c) {
  const th = Number(c.threshold) || 0;
  const base = th > 0 ? '满 ¥' + money(th) + ' 可用' : '无门槛';
  if (c.type === 'percent') {
    const p = Number(c.percent) || 0;
    const rate = Math.round((1 - p / 100) * 100) / 10;
    return base + ' · 减 ' + p + '%（约 ' + rate + ' 折）';
  }
  return base + ' · 立减 ¥' + money(c.amount);
}
function couponPayload(c) {
  return {
    title: String(c.title || '').trim(),
    description: String(c.description || '').trim(),
    type: c.type === 'percent' ? 'percent' : 'amount',
    threshold: Number(c.threshold) || 0,
    amount: Number(c.amount) || 0,
    percent: Number(c.percent) || 0,
    total: Math.round(Number(c.total) || 0),
    startAt: c.startAt || '',
    endAt: c.endAt || '',
    on: c.on !== false
  };
}
function loadCoupons() {
  return new Promise((resolve, reject) => {
    if (USE_MOCK) { resolve(S.coupons.slice()); return; }
    api('/api/coupons').then(d => resolve((d && d.list) || []), reject);
  });
}
function renderCoupons() {
  $('cpBody').innerHTML = '<tr><td colspan="7" class="empty-row">加载中…</td></tr>';
  loadCoupons().then(list => {
    S.coupons = list;
    const onCnt = list.filter(c => c.on !== false).length;
    $('cpSub').textContent = '共 ' + list.length + ' 张 · 启用 ' + onCnt + ' · 停用 ' + (list.length - onCnt);
    $('cpBody').innerHTML = list.length ? list.map(c => {
      const total = Number(c.total) || 0;
      const claimed = Number(c.claimed) || 0;
      const used = Number(c.usedCount) || 0;
      const end = String(c.endAt || '');
      const expired = end && end < nowStr();
      return '<tr>' +
        '<td><b>' + esc(c.title) + '</b><div class="cell-sub">' + esc(c.description || '—') + '</div></td>' +
        '<td><span class="pill ' + (c.type === 'percent' ? 'p' : 'b') + '">' + couponTypeLabel(c) + '</span></td>' +
        '<td style="font-size:12.5px">' + esc(couponRule(c)) + '</td>' +
        '<td>' + (total > 0 ? total : '不限') + ' / ' + claimed + ' / ' + used +
          (total > 0 ? '<div class="cell-sub">剩余 ' + Math.max(0, total - claimed) + '</div>' : '') + '</td>' +
        '<td style="font-size:12px;color:var(--t2)">' + esc(String(c.startAt || '').slice(0, 16)) +
          '<div class="cell-sub">至 ' + esc(end.slice(0, 16)) + (expired ? '（已过期）' : '') + '</div></td>' +
        '<td><span class="sw' + (c.on !== false ? ' on' : '') + '" data-id="' + esc(c.id) + '" onclick="Admin.toggleCoupon(this)"></span></td>' +
        '<td><button class="lnk o" onclick="Admin.editCoupon(\'' + esc(c.id) + '\')">编辑</button>' +
          '<button class="lnk r" onclick="Admin.removeCoupon(\'' + esc(c.id) + '\')">删除</button></td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="7" class="empty-row">还没有优惠券，点击右上角「新建优惠券」创建</td></tr>';
  }).catch(e => {
    $('cpSub').textContent = '加载失败';
    $('cpBody').innerHTML = '<tr><td colspan="7" class="empty-row">加载失败：' + esc(e.message) + '</td></tr>';
  });
}
function syncCouponType() {
  const type = $('cpType').value === 'percent' ? 'percent' : 'amount';
  $('cpAmountWrap').classList.toggle('hidden', type !== 'amount');
  $('cpPercentWrap').classList.toggle('hidden', type !== 'percent');
}
function newCoupon() { openCouponForm(null); }
function editCoupon(id) {
  const c = S.coupons.find(x => x.id === id);
  if (!c) { toast('优惠券不存在，请刷新列表'); return; }
  openCouponForm(c);
}
function openCouponForm(c) {
  S.cpEditing = c ? c.id : null;
  $('cpFormTitle').textContent = c ? ('编辑优惠券 · ' + c.title) : '新建优惠券';
  $('cpTitle').value = c ? (c.title || '') : '';
  $('cpDesc').value = c ? (c.description || '') : '';
  $('cpType').value = c && c.type === 'percent' ? 'percent' : 'amount';
  $('cpThreshold').value = c ? (Number(c.threshold) || 0) : 0;
  $('cpAmount').value = c && c.type !== 'percent' ? (Number(c.amount) || '') : '';
  $('cpPercent').value = c && c.type === 'percent' ? (Number(c.percent) || '') : '';
  $('cpTotal').value = c ? (Number(c.total) || 0) : 0;
  $('cpStart').value = toLocalInput(c ? c.startAt : nowStr());
  $('cpEnd').value = toLocalInput(c ? c.endAt : addDaysStr(nowStr(), 30));
  const on = c ? c.on !== false : true;
  $('cpOn').classList.toggle('on', on);
  $('cpOnText').textContent = on ? '已开启' : '已关闭';
  $('cpFormPing').textContent = '';
  syncCouponType();
  $('cpFormWrap').classList.remove('hidden');
  if ($('cpFormWrap').scrollIntoView) $('cpFormWrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('cpTitle').focus();
}
function closeCouponForm() {
  S.cpEditing = null;
  $('cpFormWrap').classList.add('hidden');
  $('cpFormPing').textContent = '';
}
function saveCoupon() {
  const title = ($('cpTitle').value || '').trim();
  const type = $('cpType').value === 'percent' ? 'percent' : 'amount';
  const threshold = Number($('cpThreshold').value || 0);
  let amount = 0, percent = 0;
  if (!title) { toast('请填写优惠券标题'); $('cpTitle').focus(); return; }
  if (!(threshold >= 0)) { toast('使用门槛不能为负数'); return; }
  if (type === 'amount') {
    amount = Number($('cpAmount').value || 0);
    if (!(amount > 0)) { toast('请填写优惠金额（大于 0）'); $('cpAmount').focus(); return; }
  } else {
    percent = Math.round(Number($('cpPercent').value || 0));
    if (!(percent >= 1 && percent <= 90)) { toast('减免百分比需在 1~90 之间（如 10 表示减免 10%）'); $('cpPercent').focus(); return; }
  }
  const total = Math.round(Number($('cpTotal').value || 0));
  if (!(total >= 0)) { toast('发放总量不能为负数（0 表示不限量）'); return; }
  const startAt = fromLocalInput($('cpStart').value);
  const endAt = fromLocalInput($('cpEnd').value);
  if (!startAt || !endAt) { toast('请选择开始与结束时间'); return; }
  if (endAt <= startAt) { toast('结束时间需晚于开始时间'); return; }
  const on = $('cpOn').classList.contains('on');
  const body = { title, description: ($('cpDesc').value || '').trim(), type, threshold, amount, percent, total, startAt, endAt, on };

  const btn = $('btnCpSave');
  const finish = saved => {
    if (S.cpEditing) toast('优惠券已更新');
    else toast('优惠券已创建');
    if (saved && saved.id) {
      const idx = S.coupons.findIndex(x => x.id === saved.id);
      if (idx >= 0) S.coupons[idx] = Object.assign({}, S.coupons[idx], saved);
    }
    closeCouponForm();
    renderCoupons();
  };
  if (USE_MOCK) {
    if (S.cpEditing) {
      const idx = S.coupons.findIndex(x => x.id === S.cpEditing);
      if (idx >= 0) S.coupons[idx] = Object.assign({}, S.coupons[idx], body, { id: S.cpEditing });
      finish({ id: S.cpEditing });
    } else {
      const c = Object.assign({}, body, {
        id: 'cp' + Date.now().toString(36), claimed: 0, usedCount: 0
      });
      S.coupons.unshift(c);
      persist();
      finish(c);
    }
    return;
  }
  btn.disabled = true;
  $('cpFormPing').textContent = '保存中…';
  api('/api/coupons', Object.assign({ id: S.cpEditing || undefined }, body)).then(saved => {
    $('cpFormPing').textContent = '';
    finish(saved);
  }).catch(e => {
    $('cpFormPing').textContent = '✕ ' + e.message;
    $('cpFormPing').style.color = 'var(--red)';
    toast('保存失败：' + e.message);
  }).then(() => { btn.disabled = false; });
}
function toggleCoupon(el) {
  const id = el.dataset.id;
  const c = S.coupons.find(x => x.id === id);
  if (!c) return;
  const next = c.on === false;
  const body = Object.assign(couponPayload(Object.assign({}, c, { on: next })), { id });
  c.on = next;
  el.classList.toggle('on', next);
  persist();
  toast(next ? '已启用该优惠券' : '已停用该优惠券（小程序端不再展示）');
  if (USE_MOCK) { renderCoupons(); return; }
  api('/api/coupons', body).then(saved => {
    if (saved && saved.id) Object.assign(c, saved);
    renderCoupons();
  }).catch(e => {
    c.on = !next;
    toast('同步失败：' + e.message);
    renderCoupons();
  });
}
function removeCoupon(id) {
  const c = S.coupons.find(x => x.id === id);
  dialog('删除优惠券', '确定删除「' + (c ? c.title : id) + '」吗？已发放到用户手里的券不会一并回收。').then(ok => {
    if (!ok) return;
    const applyLocal = () => {
      S.coupons = S.coupons.filter(x => x.id !== id);
      persist();
      renderCoupons();
      toast('优惠券已删除');
    };
    if (USE_MOCK) { applyLocal(); return; }
    api('/api/coupons/' + encodeURIComponent(id), undefined, 'DELETE').then(applyLocal)
      .catch(e => toast('删除失败：' + e.message));
  });
}

/* ================= 支付设置 ================= */
function initPay() {
  if (USE_MOCK) {
    S.mockPay = localStorage.getItem('wj_mockpay') !== '0';
    syncPayUi();
  } else {
    api('/api/ping').then(d => { S.payMode = d.mode; S.mockPay = d.mode === 'mock'; syncPayUi(); })
      .catch(() => { S.payMode = 'unknown'; S.mockPay = false; syncPayUi(); });
  }
}
function syncPayUi() {
  $('mockSw').classList.toggle('on', S.mockPay);
  $('mockText').textContent = S.mockPay ? '已开启' : '已关闭';
  $('footMode').textContent = S.mockPay ? '模拟支付，不扣款' : USE_MOCK ? '本地缓存（未接服务端）' : S.payMode === 'real' ? '真实微信支付' : '支付未启用或不可用';
}
function toggleMockPay() {
  if (!USE_MOCK) { toast('支付模式由服务器配置'); return; }
  S.mockPay = !S.mockPay;
  localStorage.setItem('wj_mockpay', S.mockPay ? '1' : '0');
  syncPayUi();
  toast(S.mockPay ? '已开启模拟支付（本地模拟回调）' : '已切换真实支付（需服务端配置 .env）');
}
function ping() {
  $('pingResult').textContent = '测试中…';
  if (USE_MOCK) {
    setTimeout(() => { $('pingResult').textContent = '✓ 本地环境正常（未连接服务端，数据保存在浏览器）'; }, 350);
    return;
  }
  api('/api/ping').then(d => {
    $('pingResult').textContent = '✓ 服务端连接正常 · ' + (d.mode === 'mock' ? '模拟支付' : d.mode === 'real' ? '真实支付' : '支付未启用或不可用');
  }).catch(e => { $('pingResult').textContent = '✕ 连接失败：' + e.message; $('pingResult').style.color = '#E5484D'; });
}

/* ================= 文案与图片（服务端 site 配置） ================= */
let COPY = null;                          // { groups, values, updatedAt }
const copyDirty = Object.create(null);    // 待保存的键 → 新值
const copyDirtyCount = () => Object.keys(copyDirty).length;

function copyPrevHtml(val) {
  return val ? '<img src="' + esc(adminImage(val)) + '" alt="">' : '<span>未设置</span>';
}
function copyFieldHtml(f) {
  const val = COPY.values[f.key] == null ? '' : COPY.values[f.key];
  const hint = f.hint ? '<div class="hint">' + esc(f.hint) + '</div>' : '';
  if (f.type === 'select') {
    const opts = (f.options || []).map(o => '<option value="' + esc(o.value) + '"' + (o.value === val ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('');
    return '<div class="fld"><label>' + esc(f.label) + '</label>' +
      '<select class="inp" data-k="' + esc(f.key) + '">' + opts + '</select>' + hint + '</div>';
  }
  if (f.type === 'image') {
    return '<div class="fld full"><label>' + esc(f.label) + '<span class="cp-tip">图片</span></label>' +
      '<div class="cp-img">' +
        '<div class="cp-prev" data-prev="' + esc(f.key) + '">' + copyPrevHtml(val) + '</div>' +
        '<div class="cp-imgr">' +
          '<input class="inp" data-k="' + esc(f.key) + '" value="' + esc(val) + '" placeholder="留空表示不显示 · 也可粘贴 https:// 图片地址">' +
          '<div class="cp-imgb">' +
            '<label class="btn gh cp-pick">上传图片<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" data-k="' + esc(f.key) + '"></label>' +
            '<button class="btn bl" data-clear="' + esc(f.key) + '">清除</button>' +
          '</div>' +
        '</div>' +
      '</div>' + hint + '</div>';
  }
  if (f.max > 80) {
    return '<div class="fld full"><label>' + esc(f.label) + '</label>' +
      '<textarea class="inp cp-ta" rows="3" maxlength="' + f.max + '" data-k="' + esc(f.key) + '">' + esc(val) + '</textarea>' + hint + '</div>';
  }
  return '<div class="fld"><label>' + esc(f.label) + '</label>' +
    '<input class="inp" maxlength="' + f.max + '" data-k="' + esc(f.key) + '" value="' + esc(val) + '">' + hint + '</div>';
}
function markCopyDirty() {
  const n = copyDirtyCount(), st = $('copyState');
  st.textContent = n ? '有 ' + n + ' 项修改尚未保存（小程序端仍是旧内容）' : '已与服务端同步';
  st.style.color = n ? '#C77700' : '';
}
function syncCopyPrev(k) {
  const el = $('copyForm').querySelector('[data-prev="' + k + '"]');
  if (!el) return;
  const v = copyDirty[k] !== undefined ? copyDirty[k] : (COPY.values[k] || '');
  el.innerHTML = copyPrevHtml(v);
}
function setCopyValue(k, v) {
  copyDirty[k] = v;
  const inp = $('copyForm').querySelector('input[data-k="' + k + '"]:not([type=file])');
  if (inp) inp.value = v;
  syncCopyPrev(k);
  markCopyDirty();
}
function renderCopy() {
  const form = $('copyForm');
  const total = COPY.groups.reduce((n, g) => n + g.fields.length, 0);
  form.innerHTML = COPY.groups.map(g =>
    '<div class="cp-group"><div class="cp-gt">' + esc(g.label) + '<span class="cp-gn">' + g.fields.length + ' 项</span></div>' +
    '<div class="fgrid">' + g.fields.map(copyFieldHtml).join('') + '</div></div>').join('');
  $('copySub').textContent = '共 ' + total + ' 项 · ' + (COPY.updatedAt ? '更新于 ' + COPY.updatedAt : '当前为内置默认值');
  form.querySelectorAll('[data-k]').forEach(el => {
    if (el.tagName === 'INPUT' && el.type === 'file') {
      el.addEventListener('change', () => uploadCopyImg(el));
      return;
    }
    const onChange = () => {
      copyDirty[el.dataset.k] = el.value;
      syncCopyPrev(el.dataset.k);
      markCopyDirty();
    };
    el.addEventListener('input', onChange);
    if (el.tagName === 'SELECT') el.addEventListener('change', onChange);
  });
  form.querySelectorAll('[data-clear]').forEach(b => { b.onclick = () => setCopyValue(b.dataset.clear, ''); });
  markCopyDirty();
}
function uploadCopyImg(el) {
  const f = el.files && el.files[0], k = el.dataset.k;
  el.value = '';
  if (!f) return;
  if (f.size > 2 * 1024 * 1024) { toast('单张不能超过 2MB：' + f.name); return; }
  const rd = new FileReader();
  rd.onload = () => {
    api('/api/upload', { name: f.name, data: rd.result })
      .then(d => { setCopyValue(k, d.url); toast('图片已上传，点击「保存配置」后小程序端生效'); })
      .catch(err => toast('上传失败：' + err.message));
  };
  rd.readAsDataURL(f);
}
function loadCopy(force) {
  if (USE_MOCK) {
    $('copySub').textContent = '不可用';
    $('copyState').textContent = '离线模式（file://）无法读写文案配置';
    $('copyState').style.color = '#C77700';
    $('copyForm').innerHTML = '<div class="desc" style="line-height:2">请先运行 <code>node server/index.js</code>，' +
      '再用同源地址（如 <code>http://127.0.0.1:3000/admin/</code>）登录后台，即可在此调配小程序端的全部文字与图片。</div>';
    return;
  }
  if (COPY && !force) { if (!copyDirtyCount()) renderCopy(); return; }
  $('copySub').textContent = '加载中…';
  $('copyState').textContent = '—';
  api('/api/site').then(d => {
    COPY = { groups: d.schema.groups, values: d.values || {}, updatedAt: d.updatedAt || '' };
    Object.keys(copyDirty).forEach(k => delete copyDirty[k]);
    renderCopy();
  }).catch(e => {
    $('copySub').textContent = '加载失败';
    $('copyState').textContent = '✕ ' + e.message;
    $('copyState').style.color = '#E5484D';
  });
}
function saveCopy() {
  if (USE_MOCK) { toast('离线模式不支持保存配置'); return; }
  const keys = Object.keys(copyDirty);
  if (!keys.length) { toast('没有需要保存的修改'); return; }
  const values = {};
  keys.forEach(k => { values[k] = copyDirty[k]; });
  const btn = $('btnCopySave');
  btn.disabled = true;
  api('/api/site', { values }).then(d => {
    COPY.values = d.values || {};
    COPY.updatedAt = d.updatedAt || '';
    keys.forEach(k => delete copyDirty[k]);
    renderCopy();
    toast('已保存 ' + keys.length + ' 项，小程序端已生效');
  }).catch(e => toast('保存失败：' + e.message)).then(() => { btn.disabled = false; });
}
function reloadCopy() {
  if (!copyDirtyCount()) { loadCopy(true); toast('已重新加载服务端配置'); return; }
  dialog('放弃修改', '当前有 ' + copyDirtyCount() + ' 项修改尚未保存，确定重新从服务端加载？').then(v => {
    if (!v) return;
    loadCopy(true);
    toast('已重新加载服务端配置');
  });
}
function resetCopy() {
  if (USE_MOCK) { toast('离线模式不支持重置配置'); return; }
  dialog('恢复默认文案', '将清空后台保存的全部自定义文案与图片，恢复小程序内置默认值。确定继续？').then(v => {
    if (!v) return;
    api('/api/site', null, 'DELETE').then(d => {
      COPY.values = d.values || {};
      COPY.updatedAt = d.updatedAt || '';
      Object.keys(copyDirty).forEach(k => delete copyDirty[k]);
      renderCopy();
      toast('已恢复默认文案与图片');
    }).catch(e => toast('恢复失败：' + e.message));
  });
}

/* ================= 客服设置（shop.servicePhone / shop.serviceTipPrefix） ================= */
const SVC_PHONE_KEY = 'shop.servicePhone';
const SVC_PREFIX_KEY = 'shop.serviceTipPrefix';
const SVC_PHONE_RE = /^[0-9+\-() ]{5,20}$/;   // 服务端 schema 未给 pattern 时的兜底
let MAX_PHONE = 20;
let SVC = null;            // { server:{phone,prefix}, defs:{phone,prefix}, re, reErr, updatedAt }
let svcHintHtml = null;    // 电话输入框下方提示的原始 HTML（出错时临时替换）

function svcPhoneError(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '请填写客服电话';
  if (s.length > MAX_PHONE) return '客服电话最多 ' + MAX_PHONE + ' 个字符';
  const re = (SVC && SVC.re) || SVC_PHONE_RE;
  if (!re.test(s)) return (SVC && SVC.reErr) || '只能包含数字与 - + ( ) 空格，长度 5–20 位';
  return '';
}
function svcPending() {
  const out = {};
  if (!SVC) return out;
  const phone = $('svcPhone').value.trim(), prefix = $('svcPrefix').value.trim();
  if (phone !== SVC.server.phone) out[SVC_PHONE_KEY] = phone;
  if (prefix !== SVC.server.prefix) out[SVC_PREFIX_KEY] = prefix;
  return out;
}
function renderSvcPreview() {
  const phone = $('svcPhone').value.trim(), prefix = $('svcPrefix').value.trim();
  $('svcPrevMine').textContent = phone || '未配置';
  $('svcPrevSettings').textContent = phone ? (prefix + phone) : '未配置';
}
function markSvcDirty() {
  const hint = $('svcPhoneHint');
  if (svcHintHtml == null) svcHintHtml = hint.innerHTML;
  const err = svcPhoneError($('svcPhone').value);
  if (err) {
    hint.textContent = '✕ ' + err;
    hint.style.color = '#E5484D';
  } else {
    hint.innerHTML = svcHintHtml;
    hint.style.color = '';
  }
  const n = Object.keys(svcPending()).length, st = $('svcState');
  st.textContent = n ? '有 ' + n + ' 项修改尚未保存（小程序端仍是旧号码）' : '已与服务端同步';
  st.style.color = n ? '#C77700' : '';
  renderSvcPreview();
}
function renderSvc() {
  $('svcPhone').value = SVC.server.phone || '';
  $('svcPrefix').value = SVC.server.prefix || '';
  $('svcSub').textContent = SVC.server.phone
    ? '当前号码 ' + SVC.server.phone + ' · ' + (SVC.updatedAt ? '更新于 ' + SVC.updatedAt : '当前为内置默认值')
    : '尚未配置客服电话';
  markSvcDirty();
}
function loadService(force) {
  if (USE_MOCK) {
    $('svcSub').textContent = '不可用';
    $('svcState').textContent = '离线模式（file://）无法读写客服设置';
    $('svcState').style.color = '#C77700';
    $('svcPing').textContent = '';
    return;
  }
  // 已有数据时不重绘，避免把用户尚未保存的输入冲掉（与「文案与图片」页一致）
  if (SVC && !force) { if (!Object.keys(svcPending()).length) renderSvc(); return; }
  $('svcSub').textContent = '加载中…';
  $('svcState').textContent = '—';
  $('svcState').style.color = '';
  api('/api/site').then(d => {
    const values = d.values || {};
    const fields = {};
    ((d.schema && d.schema.groups) || []).forEach(g => (g.fields || []).forEach(f => { fields[f.key] = f; }));
    const pf = fields[SVC_PHONE_KEY] || {};
    let re = SVC_PHONE_RE;
    if (pf.pattern) { try { re = new RegExp(pf.pattern); } catch (e) { re = SVC_PHONE_RE; } }
    if (Number.isInteger(pf.max) && pf.max > 0) MAX_PHONE = pf.max;
    SVC = {
      server: { phone: values[SVC_PHONE_KEY] || '', prefix: values[SVC_PREFIX_KEY] || '' },
      defs: {
        phone: pf.default || '400-000-0000',
        prefix: (fields[SVC_PREFIX_KEY] && fields[SVC_PREFIX_KEY].default) || ''
      },
      re,
      reErr: pf.patternError || '',
      updatedAt: d.updatedAt || ''
    };
    $('svcPhone').setAttribute('maxlength', String(MAX_PHONE));
    $('svcPing').textContent = '';
    renderSvc();
  }).catch(e => {
    $('svcSub').textContent = '加载失败';
    $('svcState').textContent = '✕ ' + e.message;
    $('svcState').style.color = '#E5484D';
  });
}
function saveService() {
  if (USE_MOCK) { toast('离线模式不支持保存客服设置'); return; }
  if (!SVC) { toast('配置尚未加载完成，请稍后重试'); return; }
  const err = svcPhoneError($('svcPhone').value);
  if (err) { toast(err); $('svcPhone').focus(); return; }
  const values = svcPending();
  const keys = Object.keys(values);
  if (!keys.length) { toast('没有需要保存的修改'); return; }
  const btn = $('btnSvcSave');
  btn.disabled = true;
  $('svcPing').textContent = '保存中…';
  $('svcPing').style.color = '';
  api('/api/site', { values }).then(d => {
    const v = d.values || {};
    SVC.server = { phone: v[SVC_PHONE_KEY] || '', prefix: v[SVC_PREFIX_KEY] || '' };
    SVC.updatedAt = d.updatedAt || '';
    renderSvc();
    $('svcPing').textContent = '✓ 已生效';
    $('svcPing').style.color = '';
    toast('客服设置已保存，小程序端 5 分钟内生效');
  }).catch(e => {
    $('svcPing').textContent = '';
    toast('保存失败：' + e.message);
  }).then(() => { btn.disabled = false; });
}
function reloadService() {
  if (!SVC) { loadService(true); return; }
  if (!Object.keys(svcPending()).length) { loadService(true); toast('已重新加载服务端设置'); return; }
  dialog('重新加载', '当前有未保存的修改，确定放弃并重新从服务端加载？').then(v => {
    if (!v) return;
    loadService(true);
    toast('已重新加载服务端设置');
  });
}
function resetService() {
  if (USE_MOCK) { toast('离线模式不支持恢复默认号码'); return; }
  if (!SVC) { toast('配置尚未加载完成，请稍后重试'); return; }
  const phone = SVC.defs.phone || '400-000-0000', prefix = SVC.defs.prefix || '';
  dialog('恢复默认号码', '将把客服电话恢复为内置默认值 ' + phone + '，并清空客服提示前缀。确定继续？').then(v => {
    if (!v) return;
    const values = {};
    values[SVC_PHONE_KEY] = phone;
    values[SVC_PREFIX_KEY] = prefix;
    const btn = $('btnSvcReset');
    btn.disabled = true;
    api('/api/site', { values }).then(d => {
      const val = d.values || {};
      SVC.server = { phone: val[SVC_PHONE_KEY] || '', prefix: val[SVC_PREFIX_KEY] || '' };
      SVC.updatedAt = d.updatedAt || '';
      renderSvc();
      $('svcPing').textContent = '✓ 已恢复默认';
      toast('已恢复默认客服号码');
    }).catch(e => toast('恢复失败：' + e.message)).then(() => { btn.disabled = false; });
  });
}

/* ================= 初始化 ================= */
function fillCatSelects() {
  const opts = '<option value="">全部分类</option>' + S.cats.map(c => '<option value="' + esc(c.key) + '">' + esc(c.name) + '</option>').join('');
  $('gCat').innerHTML = opts;
  $('fCat').innerHTML = S.cats.map(c => '<option value="' + esc(c.key) + '">' + esc(c.name) + '</option>').join('');
}
function boot() {
  if (USE_MOCK) {
    S.cats = loadLS('wj_cats', SEED_CATS);
    S.goods = loadLS('wj_goods', SEED_GOODS);
    S.orders = loadLS('wj_orders', seedOrders);
    S.reviews = loadLS('wj_reviews', seedReviews);
    S.coupons = loadLS('wj_coupons', seedCoupons);
    $('modeLine').textContent = '运行模式：本地缓存（浏览器 localStorage）· 点击左侧菜单切换页面；连接服务端后与小程序共享实时数据';
    $('footStore').textContent = 'localStorage · ' + S.goods.length + ' 商品 / ' + S.orders.length + ' 订单 / ' + S.reviews.length + ' 评价';
  } else {
    Promise.all([api('/api/categories'), api('/api/goods'), api('/api/orders')]).then(([c, g, o]) => {
      S.cats = c; S.goods = g; S.orders = o;
      $('modeLine').textContent = '运行模式：已连接服务端 · 与小程序实时共享数据';
      $('footStore').textContent = '服务端 · ' + g.length + ' 商品 / ' + o.length + ' 订单';
      fillCatSelects(); renderDash();
      renderReviews();
      renderCoupons();
    }).catch(e => {
      $('modeLine').textContent = '⚠ 服务端连接失败（' + e.message + '）：请先启动 node server/index.js';
      fillCatSelects(); renderDash();
    });
  }
  fillCatSelects();
  initPay();
  $('today').textContent = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' });

  document.querySelectorAll('.mi').forEach(m => m.addEventListener('click', () => go(m.dataset.t)));
  $('btnGQuery').onclick = () => { S.gPage = 1; renderGoods(); };
  $('btnGReset').onclick = () => { $('gKw').value = ''; $('gCat').value = ''; $('gSt').value = ''; S.gPage = 1; renderGoods(); };
  $('gKw').addEventListener('keydown', e => { if (e.key === 'Enter') { S.gPage = 1; renderGoods(); } });
  $('btnNewGoods').onclick = () => { resetForm(); go('new'); };
  $('btnSave').onclick = () => saveGoods(true);
  $('btnSave2').onclick = () => saveGoods(false);
  $('btnAddSpec').onclick = addSpec;
  $('btnCancel').onclick = () => { S.editingId = null; resetForm(); go('goods'); };
  $('fSwOn').onclick = function () { this.classList.toggle('on'); $('fOnText').textContent = this.classList.contains('on') ? '已开启' : '已关闭'; };
  $('fSwRec').onclick = function () { this.classList.toggle('on'); $('fRecText').textContent = this.classList.contains('on') ? '已开启' : '已关闭'; };
  $('upFile').addEventListener('change', e => {
    const files = Array.from(e.target.files || []);
    files.forEach(f => {
      if (S.images.length >= MAX_IMAGES) { toast('最多 ' + MAX_IMAGES + ' 张'); return; }
      if (f.size > 2 * 1024 * 1024) { toast('单张不能超过 2MB：' + f.name); return; }
      const rd = new FileReader();
      rd.onload = () => {
        const slot = S.images.push(rd.result) - 1;
        renderUploader();
        if (USE_MOCK) { toast('图片已添加（保存在浏览器本地）'); return; }
        api('/api/upload', { name: f.name, data: rd.result }).then(d => {
          if (S.images[slot] === rd.result) S.images[slot] = d.url;
          renderUploader();
          toast('图片已上传');
        }).catch(err => {
          if (S.images[slot] === rd.result) S.images.splice(slot, 1);
          renderUploader();
          toast('上传失败：' + err.message);
        });
      };
      rd.readAsDataURL(f);
    });
    e.target.value = '';
  });
  $('cKw').addEventListener('input', renderCats);
  $('btnNewCat').onclick = newCat;
  $('btnOQuery').onclick = () => { S.oPage = 1; renderOrders(); };
  $('oKw').addEventListener('keydown', e => { if (e.key === 'Enter') { S.oPage = 1; renderOrders(); } });
  $('btnOExport').onclick = exportCsv;
  $('btnFlQuery').onclick = () => loadFlows(true);
  $('btnFlExport').onclick = exportFlows;
  ['flState', 'flChannel'].forEach(id => $(id).addEventListener('change', () => loadFlows(true)));
  $('flKw').addEventListener('keydown', e => { if (e.key === 'Enter') loadFlows(true); });
  $('mockSw').onclick = toggleMockPay;
  $('btnPaySave').onclick = () => toast(USE_MOCK ? '本地模式：真实参数请写入 server/.env' : '配置已提示：请在服务端 .env 中维护密钥');
  $('btnPing').onclick = ping;
  $('btnCopySave').onclick = saveCopy;
  $('btnCopyReload').onclick = reloadCopy;
  $('btnCopyReset').onclick = resetCopy;
  $('btnSvcSave').onclick = saveService;
  $('btnSvcReload').onclick = reloadService;
  $('btnSvcReset').onclick = resetService;
  ['svcPhone', 'svcPrefix'].forEach(id => {
    $(id).addEventListener('input', markSvcDirty);
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter') saveService(); });
  });
  $('gCheckAll').onclick = function () {
    document.querySelectorAll('#goodsBody input[type=checkbox]').forEach(cb => { cb.checked = this.checked; });
  };

  $('btnRvQuery').onclick = rvFilter;
  $('btnRvReset').onclick = rvReset;
  $('rvGoods').addEventListener('change', rvFilter);
  $('btnNewCoupon').onclick = newCoupon;
  $('btnCpSave').onclick = saveCoupon;
  $('btnCpCancel').onclick = closeCouponForm;
  $('cpType').addEventListener('change', syncCouponType);
  $('cpOn').onclick = function () {
    this.classList.toggle('on');
    $('cpOnText').textContent = this.classList.contains('on') ? '已开启' : '已关闭';
  };

  resetForm();
  renderDash();
  renderGoods();
  renderOrders();
  renderReviews();
  renderCoupons();
}

window.Admin = {
  go, editGoods, detailGoods, removeGoods, toggleGoods, rmImg, moveImg, previewImg,
  addSpec, rmSpec, specEdit,
  editCat, removeCat, toggleCat, newCat,
  setOrdTab, detailOrder, closeOrder, shipOrder, refundOrder, exportCsv, toastMsg: toast, toggleOffline, payQuery,
  loadFlows, flowPage, exportFlows,
  loadCopy, saveCopy, resetCopy,
  loadService, saveService, reloadService, resetService,
  logisticsOrder,
  rvFilter, rvReset, rvGo, toggleReview, removeReview,
  newCoupon, editCoupon, saveCoupon, closeCouponForm, toggleCoupon, removeCoupon, syncCouponType
};

document.addEventListener('DOMContentLoaded', boot);

