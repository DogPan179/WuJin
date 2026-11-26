/* WuJin demo backend, Node 18+ built-ins only. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomBytes } = require('crypto');
const wpay = require('./wechatpay');
const { createAuth, ownerFor } = require('./auth');
const { SEED_CATS, SEED_GOODS, seedOrders, fmtDay, fmtNow } = require('./seed');
const siteCfg = require('./site');

const ROOT = path.resolve(__dirname, '..');
function loadEnv() {
  const file = path.join(__dirname, '.env');
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
    }
  }
  for (const k of ['WXPAY_PRIVATE_KEY', 'WXPAY_PLATFORM_CERT', 'WXPAY_PUBLIC_KEY']) {
    if (process.env[k]) process.env[k] = path.resolve(ROOT, process.env[k]);
  }
}

const inside = (base, file) => {
  const rel = path.relative(base, file);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
};
function store(dir) {
  if (!path.isAbsolute(dir)) throw new Error('DATA_DIR must be absolute');
  const absolute = path.resolve(dir);
  const excluded = ['admin', 'docs', 'server', 'miniprogram'].map(p => path.join(ROOT, p));
  const overlaps = d => excluded.some(p => inside(p, d) || inside(d, p));
  if (overlaps(absolute) || absolute === path.parse(absolute).root) throw new Error('Unsafe DATA_DIR');
  fs.mkdirSync(absolute, { recursive: true, mode: 0o700 });
  const data = fs.realpathSync(absolute);
  if (overlaps(data) || data === path.parse(data).root) throw new Error('Unsafe DATA_DIR');
  const file = path.join(data, 'db.json');
  const uploads = path.join(data, 'uploads');
  fs.mkdirSync(uploads, { mode: 0o700, recursive: true });
  if (fs.lstatSync(uploads).isSymbolicLink() || !fs.statSync(uploads).isDirectory()) throw new Error('Unsafe uploads directory');
  let db;
  let snapshot;
  if (fs.existsSync(file)) {
    if (!fs.lstatSync(file).isFile()) throw new Error('Unsafe database file');
    snapshot = fs.readFileSync(file, 'utf8');
    db = JSON.parse(snapshot);
    if (!db || !Array.isArray(db.goods) || !Array.isArray(db.cats) || !Array.isArray(db.orders)) {
      throw new Error('Invalid database; restore it from backup');
    }
    if (db.site !== undefined && (typeof db.site !== 'object' || db.site === null || Array.isArray(db.site))) {
      throw new Error('Invalid database; restore it from backup');
    }
  } else db = { cats: structuredClone(SEED_CATS), goods: structuredClone(SEED_GOODS), orders: seedOrders(), seq: 9000 };
  if (!db.site) db.site = {};
  if (typeof db.siteUpdatedAt !== 'string') db.siteUpdatedAt = '';
  // 地址簿 / 收藏 / 评价 / 优惠券 / 用户资料：老库缺字段时自动补齐，不阻断启动
  let migrated = false;
  for (const key of ['addresses', 'favorites', 'reviews', 'coupons', 'userCoupons']) {
    if (db[key] === undefined) { db[key] = []; migrated = true; }
    else if (!Array.isArray(db[key])) throw new Error('Invalid database; restore it from backup');
  }
  function save() {
    const next = JSON.stringify(db, null, 1);
    const tmp = file + '.' + randomBytes(8).toString('hex') + '.tmp';
    try {
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, next, 'utf8');
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
    } catch (error) {
      if (snapshot) db = JSON.parse(snapshot);
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      throw error;
    }
    snapshot = next;
  }
  if (!snapshot || migrated) save();
  return { get db() { return db; }, save, uploads };
}

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' };
function send(res, code, body, extra) {
  res.writeHead(code, { ...headers, 'Content-Type': 'application/json; charset=utf-8', ...extra });
  res.end(JSON.stringify(body));
}
const ok = (res, data) => send(res, 200, { ok: true, data });
const bad = (res, code, error, extra) => send(res, code, { ok: false, error }, extra);
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
async function readRaw(req, max = 64 * 1024) {
  if (Number(req.headers['content-length']) > max) { req.resume(); throw new HttpError(413, '请求体过大'); }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > max) reject(new HttpError(413, '请求体过大'));
      else chunks.push(chunk);
    });
    req.on('end', () => { if (size <= max) resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('aborted', () => reject(new HttpError(400, '请求中断')));
    req.on('error', reject);
  });
}
async function readBody(req, max) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw new HttpError(415, '需要 JSON 请求');
  const raw = await readRaw(req, max);
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* handled below */ }
  throw new HttpError(400, 'JSON 请求必须为对象');
}
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.md': 'text/plain; charset=utf-8'
};
async function serveStatic(res, base, rel) {
  try {
    const abs = path.resolve(base, rel);
    if (!inside(base, abs)) return bad(res, 404, '文件不存在');
    const real = await fs.promises.realpath(abs);
    if (!inside(base, real) || !(await fs.promises.stat(real)).isFile()) return bad(res, 404, '文件不存在');
    const type = MIME[path.extname(abs).toLowerCase()];
    if (!type) return bad(res, 404, '文件不存在');
    const buf = await fs.promises.readFile(real);
    res.writeHead(200, { ...headers, 'Content-Type': type });
    return res.end(buf);
  } catch (e) {
    return bad(res, e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 404 : 500, '无法读取文件');
  }
}
const paymentView = ({ owner, customerId, paymentStartedAt, transactionId, ...order }) => order;
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const safeKey = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
const color = (value, fallback) => typeof value === 'string' && /^#[\da-fA-F]{6}$/.test(value) ? value : fallback;
const cents = n => {
  if ((typeof n !== 'number' && typeof n !== 'string') || !/^\d+(?:\.\d{1,2})?$/.test(String(n))) return null;
  const v = Math.round(Number(n) * 100);
  return Number.isSafeInteger(v) && v <= 100000000 ? v : null;
};
const nonnegativeInt = value => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? Math.min(n, 100000000) : 0;
};
/* 微信支付下单的「商品描述 + 单品明细」：公众平台要求 description 必须是能真实代表商品的描述
   （不能是「五金商城·订单+订单号」这类模糊文案），并建议用 detail.goods_detail 传单品信息，
   供微信订单中心/用户账单展示。金额一律用「分」，订单有优惠时 unit_price 传优惠后单价。 */
const wxGoodsId = value => {
  const v = typeof value === 'string' ? value.replace(/[^a-zA-Z0-9_-]/g, '') : '';
  return v.slice(0, 32);
};
function payGoods(order) {
  const items = (Array.isArray(order.items) ? order.items : []).map((it, i) => ({
    id: wxGoodsId(it && it.id) || 'SKU' + (i + 1),
    name: text(it && it.name, 256) || '商品' + (i + 1),
    unit: cents(it && it.price),
    count: Math.max(1, nonnegativeInt(it && it.count))
  })).filter(r => r.unit !== null && r.unit > 0);
  const count = items.reduce((s, r) => s + r.count, 0);
  let description = items.length ? items[0].name : '五金商城商品';
  if (items.length > 1) description += ' 等' + count + '件商品';
  else if (count > 1) description += ' ×' + count;
  if (description.length > 127) description = description.slice(0, 127);
  const gross = items.map(r => r.unit * r.count);
  const grossTotal = gross.reduce((s, v) => s + v, 0);
  const discounted = Math.min(cents(order.discount) || 0, grossTotal);
  let allocated = 0;
  const goods_detail = items.length ? items.map((r, i) => {
    // 优惠按各商品小计占比分摊（尾项吃掉取整余数），unit_price 用分摊后的单价
    const share = i === items.length - 1 ? discounted - allocated : Math.floor(discounted * gross[i] / grossTotal);
    allocated += share;
    return {
      merchant_goods_id: r.id,
      goods_name: r.name,
      quantity: r.count,
      unit_price: Math.max(1, Math.round((gross[i] - share) / r.count))
    };
  }) : [{ merchant_goods_id: 'SKU1', goods_name: '五金商城商品', quantity: 1, unit_price: Math.max(1, cents(order.total) || 1) }];
  return { description, goods_detail };
}
/* ---------- 退款与售后 ---------- */
// 可申请售后：待发货、待收货，以及确认收货后 7 天内（对应页面上的「7 天无理由退换」）
const REFUND_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
// 售后类型：仅退款 / 退货退款（需寄回）/ 换货（需寄回）/ 补寄（无需寄回）
const AFTER_SALE_TYPES = { refund: '仅退款', return: '退货退款', exchange: '换货', reship: '补寄' };
const RETURN_TYPES = ['return', 'exchange'];   // 需要买家把商品寄回
const MONEY_TYPES = ['refund', 'return'];      // 需要退回货款
const AFTER_SALE_STATES = ['applied', 'returning', 'received', 'processing', 'success', 'rejected', 'failed', 'cancelled'];
// 兼容旧代码里的常量名
const REFUND_STATES = AFTER_SALE_STATES;
const AFTER_SALE_STATE_TEXT = {
  applied: '待商家处理',
  returning: '待买家寄回',
  received: '待商家处理',
  processing: '退款处理中',
  success: '售后完成',
  rejected: '商家已拒绝',
  failed: '退款失败',
  cancelled: '售后已取消'
};
const afterSaleType = value => (AFTER_SALE_TYPES[value] ? value : 'refund');
function refundOpen(order) {
  if (!order) return false;
  if (order.status === 'paid' || order.status === 'shipped') return true;
  if (order.status !== 'done') return false;
  const done = Date.parse(String(order.doneAt || '').replace(' ', 'T'));
  return Number.isFinite(done) && Date.now() - done <= REFUND_WINDOW_MS;
}
// 对外的售后视图：只暴露买家需要看到的字段（不泄漏内部标记）
function refundView(order) {
  const r = order && order.refund;
  if (!r || typeof r !== 'object') return null;
  const type = afterSaleType(r.type);
  const state = AFTER_SALE_STATES.includes(r.state) ? r.state : 'applied';
  return {
    type,
    typeText: AFTER_SALE_TYPES[type],
    returnNeeded: RETURN_TYPES.includes(type),
    state,
    stateText: AFTER_SALE_STATE_TEXT[state],
    outRefundNo: r.outRefundNo || '',
    refundId: r.refundId || '',
    amount: Number(r.amount) || 0,
    reason: r.reason || '',
    note: r.note || '',
    images: Array.isArray(r.images) ? r.images : [],
    channel: r.channel || 'wechat',
    appliedAt: r.appliedAt || '',
    decidedAt: r.decidedAt || '',
    receivedAt: r.receivedAt || '',
    returnAddress: r.returnAddress || '',
    returnCompany: r.returnCompany || '',
    returnNo: r.returnNo || '',
    returnAt: r.returnAt || '',
    exchangeCompany: r.exchangeCompany || '',
    exchangeNo: r.exchangeNo || '',
    shippedAt: r.shippedAt || '',
    refundedAt: r.refundedAt || '',
    completedAt: r.completedAt || ''
  };
}
// 微信退款结果（回调 / 主动查询共用）：SUCCESS → 已退款；CLOSED/ABNORMAL → 回退到申请前状态
function applyRefundState(order, result) {
  const r = order && order.refund;
  if (!r) return order;
  const state = String((result && result.status) || '').toUpperCase();
  if (result && result.refund_id) r.refundId = String(result.refund_id);
  if (state === 'SUCCESS') {
    r.state = 'success';
    r.refundedAt = fmtNow();
    r.completedAt = r.completedAt || r.refundedAt;
    order.status = 'refunded';
    order.refundedAt = r.refundedAt;
  } else if (state === 'CLOSED' || state === 'ABNORMAL') {
    r.state = 'failed';
    order.status = r.from || 'paid';
  } else {
    r.state = 'processing';
  }
  return order;
}
// 换货 / 补寄收口：不涉及退款，售后单直接完成
function completeAfterSale(order, result, nextStatus) {
  const r = order && order.refund;
  if (!r) return order;
  if (result && result.refund_id) r.refundId = String(result.refund_id);
  r.state = 'success';
  r.completedAt = fmtNow();
  if (r.channel === 'wechat' && !MONEY_TYPES.includes(afterSaleType(r.type))) r.channel = 'offline';
  order.status = nextStatus || r.from || 'done';
  return order;
}
const rasterFilename = /^[\w.\-\u4e00-\u9fa5]{1,120}\.(?:png|jpe?g|gif|webp)$/i;
function imagePath(v) {
  if (typeof v !== 'string' || !v.startsWith('/uploads/')) return '';
  try {
    const name = decodeURIComponent(v.slice('/uploads/'.length));
    return rasterFilename.test(name) ? '/uploads/' + encodeURIComponent(name) : '';
  } catch { return ''; }
}
function canonicalImage(v) {
  const local = imagePath(v);
  if (local) return local;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password && u.href.length <= 2048 ? u.href : '';
  } catch { return ''; }
}
function rasterType(buf) {
  if (buf.length >= 24 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && buf.toString('ascii', 12, 16) === 'IHDR') return 'png';
  if (buf.length >= 12 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255 && buf[buf.length - 2] === 255 && buf[buf.length - 1] === 217) return 'jpg';
  if (buf.length >= 14 && ['GIF87a', 'GIF89a'].includes(buf.toString('ascii', 0, 6))) return 'gif';
  if (buf.length >= 20 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return '';
}
function projectGoods(g) {
  const { id, name, cat, price, old, stock, sales, tags, desc, image, imageList, on, hot, em, bg } = g;
  return { id, name, cat, price, old, stock, sales, tags, desc, image: canonicalImage(image), imageList: (Array.isArray(imageList) ? imageList : []).map(canonicalImage).filter(Boolean), on, hot, em, bg };
}
const publicCategories = db => db.cats.filter(c => c.on === true);
function publicGoods(db) {
  const cats = new Set(publicCategories(db).map(c => c.key));
  return db.goods.filter(g => g.on === true && cats.has(g.cat));
}
// 未登录也能取到的上传图片：被上架商品或站点图片配置引用
function publicUpload(db, canonical) {
  if (publicGoods(db).some(g => [g.image, ...(Array.isArray(g.imageList) ? g.imageList : [])].some(i => imagePath(i) === canonical))) return true;
  const values = siteCfg.siteValues(db);
  return siteCfg.SITE_IMAGE_KEYS.some(key => imagePath(values[key]) === canonical);
}
function filterGoods(list, q) {
  if (q.get('on') === '1') list = list.filter(g => g.on !== false);
  if (q.get('cat')) list = list.filter(g => g.cat === q.get('cat'));
  if (q.get('hot') === '1') list = list.filter(g => g.hot);
  const kw = (q.get('kw') || '').toLowerCase();
  if (kw) list = list.filter(g => String(g.name).toLowerCase().includes(kw) || String(g.id).toLowerCase().includes(kw));
  if (q.get('ids')) list = q.get('ids').split(',').map(id => list.find(g => g.id === id)).filter(Boolean);
  return list;
}
function modeFor(env) {
  if (env.MOCK_PAY === '1') return 'mock';
  if (env.MOCK_PAY === '0') return 'real';
  if (env.MOCK_PAY) throw new Error('MOCK_PAY must be 1, 0, or unset');
  return 'disabled';
}

/* ---------- 地址 / 评价 / 优惠券 领域工具 ---------- */
const TIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const fmtTime = value => typeof value === 'string' && TIME_RE.test(value.trim()) ? value.trim() : '';
const yuanOf = value => {
  const c = cents(value);
  return c === null ? 0 : c / 100;
};
function parseAddress(b) {
  const src = b && typeof b === 'object' ? b : {};
  const name = text(src.name, 40);
  const phone = typeof src.phone === 'string' ? src.phone.trim() : '';
  const region = (Array.isArray(src.region) ? src.region : []).slice(0, 3).map(r => text(r, 20)).filter(Boolean);
  const detail = text(src.detail, 200);
  if (!name) return { error: '请填写收货人姓名' };
  if (!/^1\d{10}$/.test(phone)) return { error: '收货手机号格式不正确' };
  if (!region.length) return { error: '请选择所在地区' };
  if (detail.length < 2) return { error: '请填写详细地址' };
  return {
    value: {
      name, phone, region, detail,
      text: text(region.join('') + ' ' + detail, 300),
      tag: text(src.tag, 8) || '家',
      def: src.def === true
    }
  };
}
function maskNick(name) {
  const n = text(name, 20);
  if (!n) return '匿名用户';
  return n.slice(0, 1) + '**';
}
function publicReview(r) {
  return {
    id: r.id,
    nick: r.anonymous ? '匿名用户' : maskNick(r.nick),
    rating: Number.isSafeInteger(Number(r.rating)) ? Number(r.rating) : 5,
    content: typeof r.content === 'string' ? r.content : '',
    images: Array.isArray(r.images) ? r.images : [],
    createdAt: r.createdAt || ''
  };
}
function adminReview(r, db) {
  const g = db.goods.find(x => x.id === r.goodsId);
  return {
    id: r.id, goodsId: r.goodsId, goodsName: g ? g.name : '（商品已删除）', orderId: r.orderId || '',
    nick: r.anonymous ? '匿名用户' : (r.nick || ''), rating: Number(r.rating) || 0,
    content: r.content || '', images: Array.isArray(r.images) ? r.images : [],
    createdAt: r.createdAt || '', hidden: r.hidden === true
  };
}
function couponView(c, db, owner) {
  const holders = db.userCoupons.filter(uc => uc.couponId === c.id);
  const total = nonnegativeInt(c.total);
  return {
    id: c.id, title: c.title, description: c.description || '', type: c.type === 'percent' ? 'percent' : 'amount',
    threshold: Number(c.threshold) || 0, amount: Number(c.amount) || 0, percent: Number(c.percent) || 0,
    total, claimed: holders.length, remain: Math.max(0, total - holders.length),
    startAt: c.startAt || '', endAt: c.endAt || '',
    claimedByMe: !!owner && holders.some(uc => uc.owner === owner)
  };
}
function myCouponView(uc, c, nowStr) {
  const expired = !!(c && c.endAt && nowStr > c.endAt) || uc.status === 'expired';
  const status = uc.status === 'used' ? 'used' : (expired ? 'expired' : 'unused');
  return {
    id: uc.id, couponId: uc.couponId,
    title: c ? c.title : '优惠券', description: c ? c.description || '' : '',
    type: c && c.type === 'percent' ? 'percent' : 'amount',
    threshold: c ? Number(c.threshold) || 0 : 0, amount: c ? Number(c.amount) || 0 : 0, percent: c ? Number(c.percent) || 0 : 0,
    status, gotAt: uc.gotAt || '', usedAt: uc.usedAt || '', orderId: uc.orderId || '', endAt: c ? c.endAt || '' : ''
  };
}
function couponDiscountCents(c, subtotalCents) {
  if (!c) return 0;
  if (c.type === 'percent') {
    const pct = Math.min(90, Math.max(1, Math.round(Number(c.percent) || 0)));
    return Math.floor(subtotalCents * pct / 100);
  }
  const amount = cents(c.amount);
  return amount === null ? 0 : amount;
}
function couponProblem(uc, c, subtotalCents, nowStr) {
  if (!uc) return '优惠券不存在';
  if (!c || c.on !== true) return '优惠券已失效';
  if (uc.status === 'used') return '优惠券已使用';
  if (c.startAt && nowStr < c.startAt) return '优惠券尚未可领用';
  if (c.endAt && nowStr > c.endAt) return '优惠券已过期';
  const thresholdCents = Math.max(0, Math.round((Number(c.threshold) || 0) * 100));
  if (subtotalCents < thresholdCents) return '订单未满 ' + (Number(c.threshold) || 0) + ' 元，无法使用该券';
  return '';
}
// 订单关闭/取消时返还优惠券
function releaseCoupon(db, order) {
  if (!order.couponId) return false;
  const uc = db.userCoupons.find(x => x.id === order.couponId);
  if (uc && uc.status === 'used' && uc.orderId === order.id) {
    uc.status = 'unused'; uc.usedAt = ''; uc.orderId = '';
    return true;
  }
  return false;
}

function createServer({ env = process.env, payment = wpay } = {}) {
  const storage = store(env.DATA_DIR || path.join(ROOT, 'data'));
  const auth = createAuth(env);
  const mode = modeFor(env);
  const publicOrigin = env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN) : null;
  if (publicOrigin && (publicOrigin.protocol !== 'https:' || publicOrigin.origin !== env.PUBLIC_ORIGIN)) {
    throw new Error('PUBLIC_ORIGIN must be an HTTPS origin with no trailing slash');
  }
  const realReady = () => mode === 'real' && !!auth.appid && payment.isReady() && payment.cfg().appid === auth.appid;
  const isWrite = req => !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  // 订单对外视图：去掉支付内部字段，并派生「是否已评价」
  const viewOrder = o => {
    const v = paymentView(o);
    v.reviewed = storage.db.reviews.some(r => r.orderId === o.id);
    // 售后信息只给规范化后的字段；refundable 供小程序/后台决定是否显示「申请售后」
    v.refund = refundView(o);
    v.afterSale = v.refund;
    v.refundable = refundOpen(o);
    v.afterSaleOpen = refundOpen(o) && !(o.refund && o.refund.state === 'success');
    return v;
  };
  function guardAdmin(req, res) {
    if (!auth.adminConfigured) { bad(res, 503, '商家后台未配置'); return false; }
    const site = req.headers['sec-fetch-site'];
    const origin = req.headers.origin;
    const expected = publicOrigin?.origin || 'http://' + req.headers.host;
    if (isWrite(req) && ((site && site !== 'same-origin' && site !== 'none') || (origin && origin !== expected))) {
      bad(res, 403, '拒绝跨站商家请求'); return false;
    }
    if (!auth.isAdmin(req)) {
      bad(res, 401, '需要商家登录', { 'WWW-Authenticate': 'Basic realm="WuJin Admin", charset="UTF-8"' });
      return false;
    }
    return true;
  }
  const activePaymentRequests = new Map();
  const loginCalls = [];
  async function routes(req, res) {
    const u = new URL(req.url, 'http://localhost');
    const rawPath = u.pathname;
    const adminApi = rawPath.startsWith('/admin/api/');
    const p = adminApi ? rawPath.slice('/admin'.length) : rawPath;
    const method = req.method;
    const q = u.searchParams;
    const db = storage.db;
    if (adminApi && !guardAdmin(req, res)) return;

    if (p === '/api/ping' && method === 'GET') {
      const ready = realReady();
      return ok(res, { mode: mode === 'real' && !ready ? 'unconfigured' : mode, mock: mode === 'mock', ...(adminApi ? { configured: ready } : {}) });
    }
    if (!adminApi && p === '/api/auth/login' && method === 'POST') {
      if (!auth.loginConfigured) return bad(res, 503, '小程序登录未配置');
      const b = await readBody(req);
      if (typeof b.code !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(b.code)) return bad(res, 400, '缺少有效的 wx.login 凭证');
      const now = Date.now();
      while (loginCalls.length && loginCalls[0] <= now - 60000) loginCalls.shift();
      // A global demo limit does not trust spoofable proxy/client IP headers.
      if (loginCalls.length >= 120) return bad(res, 429, '登录请求过多，请稍后重试', { 'Retry-After': '60' });
      loginCalls.push(now);
      try {
        const openid = await payment.code2session(b.code, auth.appid, auth.appSecret);
        return ok(res, auth.issue(openid));
      } catch (e) {
        return bad(res, e.code === 'WX_LOGIN_REJECTED' ? 401 : 502, e.code === 'WX_LOGIN_REJECTED' ? '小程序登录凭证无效' : '小程序登录暂不可用');
      }
    }
    if (!adminApi && p === '/api/pay/notify' && method === 'POST') {
      if (!realReady()) return bad(res, 404, '接口不存在');
      const raw = await readRaw(req);
      try {
        const parsed = payment.verifyNotify(req.headers, raw);
        const event = payment.decryptResource(parsed.resource);
        const cfg = payment.cfg();
        const order = storage.db.orders.find(o => o.id === event.out_trade_no);
        if (parsed.event_type !== 'TRANSACTION.SUCCESS' || event.trade_state !== 'SUCCESS' ||
            !order || order.mode !== 'v3' || !order.paymentStartedAt || event.appid !== auth.appid ||
            event.mchid !== cfg.mchid || event.trade_type !== 'JSAPI' || typeof event.payer?.openid !== 'string' ||
            order.owner !== ownerFor(auth.appid, event.payer.openid) || event.amount?.currency !== 'CNY' ||
            event.amount.total !== Math.round(order.total * 100) || !safeKey(event.transaction_id)) {
          return send(res, 400, { code: 'FAIL', message: '回调与订单不匹配' });
        }
        if (order.status === 'pending') {
          order.status = 'paid'; order.paidAt = fmtNow(); order.transactionId = event.transaction_id; storage.save();
        } else if (order.transactionId !== event.transaction_id) {
          return send(res, 409, { code: 'FAIL', message: '订单状态不匹配' });
        }
        return send(res, 200, { code: 'SUCCESS', message: '成功' });
      } catch { return send(res, 400, { code: 'FAIL', message: '回调验证失败' }); }
    }
    if (!adminApi && p === '/api/pay/refund-notify' && method === 'POST') {
      // 微信退款结果通知：REFUND.SUCCESS 置「已退款」，REFUND.CLOSED/ABNORMAL 回退并等待人工处理
      if (!realReady()) return bad(res, 404, '接口不存在');
      const raw = await readRaw(req);
      try {
        const parsed = payment.verifyNotify(req.headers, raw);
        const event = payment.decryptResource(parsed.resource);
        const wcfg = payment.cfg();
        const order = storage.db.orders.find(o => o.id === event.out_trade_no);
        const refund = order && order.refund;
        if (!['REFUND.SUCCESS', 'REFUND.ABNORMAL', 'REFUND.CLOSED'].includes(parsed.event_type) ||
            !refund || refund.outRefundNo !== event.out_refund_no || order.mode !== 'v3' ||
            event.mchid !== wcfg.mchid || !safeKey(String(event.out_refund_no || ''))) {
          return send(res, 400, { code: 'FAIL', message: '回调与退款单不匹配' });
        }
        if (refund.state !== 'success' && refund.state !== 'failed') {
          applyRefundState(order, { status: parsed.event_type === 'REFUND.SUCCESS' ? 'SUCCESS' : event.refund_status, refund_id: event.refund_id });
          if (order.status === 'refunded') releaseCoupon(storage.db, order);
          storage.save();
        }
        return send(res, 200, { code: 'SUCCESS', message: '成功' });
      } catch { return send(res, 400, { code: 'FAIL', message: '回调验证失败' }); }
    }

    const goods = p.match(/^\/api\/goods(?:\/([A-Za-z0-9_-]{1,64})(\/status)?)?$/);
    const categories = p.match(/^\/api\/categories(?:\/([A-Za-z0-9_-]{1,64}))?$/);
    const orders = p.match(/^\/api\/orders(?:\/([A-Za-z0-9_-]{1,64})(?:\/(pay|mock-notify|cancel|confirm|ship|review|remind|logistics|refund|aftersale))?)?$/);
    if (categories && !categories[1] && method === 'GET') {
      const list = adminApi ? db.cats : publicCategories(db);
      return ok(res, list.map(({ id, key, name, icon, bg, on }) => ({ id, key, name, icon, bg, on })));
    }
    if (goods && !goods[2] && method === 'GET') {
      const list = adminApi ? db.goods : publicGoods(db);
      if (!goods[1]) return ok(res, filterGoods(list, q).map(projectGoods));
      const g = list.find(x => x.id === goods[1]);
      if (!g) return bad(res, 404, '商品不存在');
      const view = projectGoods(g);
      const reviews = db.reviews.filter(r => r.goodsId === g.id && r.hidden !== true);
      view.reviewCount = reviews.length;
      view.rating = reviews.length ? Math.round(reviews.reduce((s, r) => s + (Number(r.rating) || 0), 0) / reviews.length * 10) / 10 : 0;
      if (!adminApi) {
        const me = auth.customer(req);
        view.favorited = !!me && db.favorites.some(f => f.owner === me.owner && f.goodsId === g.id);
      }
      return ok(res, view);
    }
    if (orders) {
      const [, id, action] = orders;
      let admin = adminApi;
      // 请求体只读一次（Node 的流读两次会挂起），售后相关分支统一走 readB()
      let body = null;
      const readB = async () => (body === null ? (body = await readBody(req)) : body);
      // 售后处理动作（同意 / 拒绝 / 确认收货 / 换货发货 / 查询退款）只有商家能调；买家动作走 POST /api/orders/:id/aftersale 的 scope=customer
      const aftersaleAdmin = action === 'aftersale' && method === 'POST' && (await readB()).scope === 'admin';
      if (!admin && (/^Basic /i.test(req.headers.authorization || '') || action === 'ship' || (action === 'logistics' && method === 'POST') || aftersaleAdmin)) {
        if (!guardAdmin(req, res)) return;
        admin = true;
      }
      const customer = admin ? null : auth.customer(req);
      if (!admin && !customer) return bad(res, 401, '需要小程序登录');
      const owned = o => admin || o.owner === customer.owner;
      if (!id && method === 'GET') return ok(res, db.orders.filter(owned).map(viewOrder));
      if (!id && method === 'POST' && !admin) {
        if (mode === 'disabled' || (mode === 'real' && !realReady())) return bad(res, 503, '支付未配置');
        const b = await readBody(req);
        if (!Array.isArray(b.items) || !b.items.length || b.items.length > 50) return bad(res, 400, '商品清单无效');
        const current = storage.db;
        const active = publicGoods(current);
        const totals = new Map();
        for (const it of b.items) {
          if (!it || !safeKey(it.id) || !Number.isSafeInteger(it.count) || it.count < 1 || it.count > 999) return bad(res, 400, '商品或数量无效');
          totals.set(it.id, (totals.get(it.id) || 0) + it.count);
        }
        const items = [];
        let subtotal = 0;
        for (const [id, count] of totals) {
          const g = active.find(x => x.id === id);
          if (!g) return bad(res, 400, '商品不存在或已下架');
          if (count > nonnegativeInt(g.stock) || count > 999) return bad(res, 400, '库存不足：' + g.name);
          const price = cents(g.price);
          if (price === null) return bad(res, 409, '商品价格配置无效');
          items.push({ id, name: g.name, price: price / 100, count, em: g.em, bg: g.bg, image: canonicalImage(g.image) });
          subtotal += price * count;
        }
        const fee = subtotal >= 9900 ? 0 : 800;
        if (subtotal + fee > 100000000) return bad(res, 400, '订单金额超限');
        const address = { name: text(b.address?.name, 80), phone: text(b.address?.phone, 11), text: text(b.address?.text, 300) };
        if (!address.name || !address.text) return bad(res, 400, '收货地址不完整');
        if (typeof b.address?.phone !== 'string' || !/^1\d{10}$/.test(b.address.phone.trim())) return bad(res, 400, '收货手机号格式不正确');
        // 优惠券抵扣（可选）
        const nowStr = fmtNow();
        let couponId = '';
        let discount = 0;
        if (b.couponId !== undefined && b.couponId !== null && b.couponId !== '') {
          if (!safeKey(b.couponId)) return bad(res, 400, '优惠券无效');
          const uc = current.userCoupons.find(x => x.id === b.couponId && x.owner === customer.owner);
          if (!uc) return bad(res, 404, '优惠券不存在');
          const coupon = current.coupons.find(x => x.id === uc.couponId);
          const why = couponProblem(uc, coupon, subtotal, nowStr);
          if (why) return bad(res, 409, why);
          discount = Math.min(couponDiscountCents(coupon, subtotal), subtotal + fee - 1);
          if (discount > 0) couponId = uc.id;
        }
        const payable = subtotal + fee - discount;
        const day = fmtDay(new Date());
        const order = {
          id: 'WJ' + day.replace(/-/g, '') + randomBytes(9).toString('hex'), status: 'pending', day, createdAt: nowStr,
          items, fee: fee / 100, discount: discount / 100, total: payable / 100, address, remark: text(b.remark, 500),
          owner: customer.owner, mode: mode === 'mock' ? 'mock' : 'v3'
        };
        if (couponId) {
          order.couponId = couponId;
          const uc = current.userCoupons.find(x => x.id === couponId);
          uc.status = 'used'; uc.usedAt = nowStr; uc.orderId = order.id;
        }
        current.orders.unshift(order);
        storage.save();
        return ok(res, viewOrder(order));
      }
      const findOrder = () => storage.db.orders.find(o => o.id === id && owned(o));
      let o = findOrder();
      if (!o) return bad(res, 404, '订单不存在');
      if (!action && method === 'GET') return ok(res, viewOrder(o));
      if (action === 'logistics' && method === 'GET' && !admin) {
        if (o.status !== 'shipped' && o.status !== 'done') return bad(res, 404, '订单尚未发货');
        const s = o.shipping || {};
        return ok(res, { company: s.company || '', no: s.no || o.express || '', traces: Array.isArray(s.traces) ? s.traces : [], updatedAt: s.updatedAt || '' });
      }
      if (method !== 'POST') return bad(res, 404, '接口不存在');
      if (action === 'ship' && admin) {
        const b = await readBody(req);
        o = findOrder();
        if (o.status !== 'paid') return bad(res, 409, '仅待发货订单可发货');
        const express = text(b.express, 80);
        if (!express) return bad(res, 400, '缺少快递单号');
        o.status = 'shipped'; o.express = express; o.shippedAt = fmtNow();
        o.shipping = { company: text(b.company, 40) || '快递', no: express, traces: [], updatedAt: o.shippedAt };
        storage.save();
      } else if (action === 'logistics' && admin) {
        const b = await readBody(req);
        o = findOrder();
        if (o.status !== 'shipped' && o.status !== 'done') return bad(res, 409, '请先发货再录入物流');
        const traces = (Array.isArray(b.traces) ? b.traces.slice(0, 100) : [])
          .map(t => ({ time: fmtTime(t && t.time) || fmtNow(), text: text(t && t.text, 200) }))
          .filter(t => t.text);
        o.shipping = {
          company: text(b.company, 40) || (o.shipping && o.shipping.company) || '快递',
          no: text(b.no, 60) || o.express || '',
          traces, updatedAt: fmtNow()
        };
        if (o.shipping.no) o.express = o.shipping.no;
        storage.save();
      } else if (action === 'cancel') {
        if (o.status !== 'pending' || o.paymentStartedAt) return bad(res, 409, '仅未发起真实付款的待付款订单可关闭');
        o.status = 'closed';
        releaseCoupon(storage.db, o);
        storage.save();
      } else if (action === 'refund' && !admin) {
        // 客户申请售后（整单）：only refund 仅退款 / return 退货退款 / exchange 换货 / reship 补寄
        // 可申请时间：待发货 / 待收货 / 确认收货 7 天内
        if (o.status === 'refunding') return bad(res, 409, '退款申请正在处理中，请耐心等待');
        if (o.status === 'refunded') return bad(res, 409, '该订单已退款完成');
        if (!refundOpen(o)) return bad(res, 409, '当前订单状态不可申请退款');
        const b = await readB();
        const type = b.type === undefined || b.type === '' ? 'refund' : b.type;
        if (!AFTER_SALE_TYPES[type]) return bad(res, 400, '请选择售后类型');
        const reason = text(b.reason, 60);
        if (!reason) return bad(res, 400, '请选择退款原因');
        const images = (Array.isArray(b.images) ? b.images.slice(0, 6) : []).map(canonicalImage).filter(Boolean);
        o.refundCount = nonnegativeInt(o.refundCount) + 1;
        o.refund = {
          state: 'applied', type, outRefundNo: o.id + 'R' + o.refundCount, from: o.status,
          amount: MONEY_TYPES.includes(type) ? yuanOf(o.total) : 0,
          amountCents: MONEY_TYPES.includes(type) ? (cents(o.total) || 0) : 0,
          reason, note: text(b.note, 200), images, appliedAt: fmtNow(), appliedBy: 'customer', channel: 'wechat'
        };
        o.status = 'refunding';
        storage.save();
      } else if (action === 'refund' && admin) {
        // 商家处理退款：agree 同意并退款 / reject 拒绝 / sync 回查微信退款结果
        if (o.status === 'pending' || o.status === 'closed') return bad(res, 409, '未支付的订单无需退款');
        if (o.status === 'refunded') return bad(res, 409, '该订单已退款完成');
        const b = await readB();
        const decision = ['agree', 'reject', 'sync'].includes(b.decision) ? b.decision : '';
        if (!decision) return bad(res, 400, '缺少退款处理动作');
        const saleType = afterSaleType(o.refund && o.refund.type);
        if (decision === 'sync') {
          if (!o.refund || !o.refund.outRefundNo) return bad(res, 409, '该订单没有退款申请');
          if (mode !== 'real' || o.mode !== 'v3' || !realReady() || typeof payment.refundQuery !== 'function') {
            return bad(res, 503, '微信退款未配置，无法查询退款进度');
          }
          let query;
          try { query = await payment.refundQuery(o.refund.outRefundNo); } catch { return bad(res, 502, '微信退款查询失败'); }
          applyRefundState(o, query);
          if (o.status === 'refunded') releaseCoupon(storage.db, o);
          storage.save();
          return ok(res, viewOrder(o));
        }
        if (!o.refund || o.status !== 'refunding') {
          if (decision === 'reject') return bad(res, 409, '该订单没有待处理的退款申请');
          // 商家主动退款：没有申请单时补一张，金额为订单实付全额
          if (!refundOpen(o)) return bad(res, 409, '当前订单状态不可退款');
          o.refundCount = nonnegativeInt(o.refundCount) + 1;
          o.refund = {
            state: 'applied', outRefundNo: o.id + 'R' + o.refundCount, from: o.status,
            amount: yuanOf(o.total), amountCents: cents(o.total) || 0,
            reason: text(b.reason, 60) || '商家主动退款', note: '', appliedAt: fmtNow(), appliedBy: 'merchant', channel: 'wechat'
          };
          o.status = 'refunding';
        }
        o.refund.decidedAt = fmtNow();
        if (text(b.note, 200)) o.refund.note = text(b.note, 200);
        if (decision === 'reject') {
          o.refund.state = 'rejected';
          o.status = o.refund.from || 'paid';
          storage.save();
          return ok(res, viewOrder(o));
        }
        if (o.refund.state === 'success') return bad(res, 409, '该订单已退款完成');
        if (text(b.address, 200)) o.refund.returnAddress = text(b.address, 200);
        // 退货退款 / 换货：同意后先等买家寄回，商家确认收货后再退款或寄出换货
        // 补寄：无需寄回，同意后直接等商家寄出
        // 仅退款：走下面的退款分支
        if (saleType !== 'refund') {
          o.refund.state = saleType === 'reship' ? 'received' : 'returning';
          if (saleType === 'reship') o.refund.receivedAt = o.refund.receivedAt || fmtNow();
          storage.save();
          return ok(res, viewOrder(o));
        }
        if (b.offline === true || o.mode !== 'v3') {
          // 模拟支付订单或商家选择线下退款（微信商户平台手工操作）：直接记已完成
          o.refund.state = 'success'; o.refund.channel = 'offline'; o.refund.refundedAt = fmtNow();
          o.refund.completedAt = o.refund.refundedAt;
          o.status = 'refunded'; o.refundedAt = o.refund.refundedAt;
          releaseCoupon(storage.db, o);
        } else {
          if (!realReady() || typeof payment.refund !== 'function') return bad(res, 503, '微信退款未配置，请改用线下退款');
          let result;
          try {
            result = await payment.refund({
              out_trade_no: o.id, out_refund_no: o.refund.outRefundNo,
              totalYuan: yuanOf(o.total), refundYuan: Number(o.refund.amount) || yuanOf(o.total),
              reason: o.refund.reason
            });
          } catch { return bad(res, 502, '微信退款申请失败，请到商户平台人工退款'); }
          applyRefundState(o, result);
          if (o.status === 'refunded') releaseCoupon(storage.db, o);
        }
        storage.save();
      } else if (action === 'remind' && !admin) {
        if (o.status !== 'paid') return bad(res, 409, '仅待发货订单可提醒发货');
        const last = o.remindAt ? Date.parse(String(o.remindAt).replace(' ', 'T')) : 0;
        if (last && Date.now() - last < 10 * 60 * 1000) return bad(res, 429, '已经提醒过啦，请稍后再试');
        o.remindAt = fmtNow();
        o.remindCount = nonnegativeInt(o.remindCount) + 1;
        storage.save();
      } else if (action === 'review' && !admin) {
        if (o.status !== 'done') return bad(res, 409, '订单完成后才能评价');
        if (storage.db.reviews.some(r => r.orderId === o.id)) return bad(res, 409, '该订单已评价');
        const b = await readBody(req);
        const rating = Number(b.rating);
        if (!Number.isSafeInteger(rating) || rating < 1 || rating > 5) return bad(res, 400, '请选择 1-5 星评分');
        const content = text(b.content, 500);
        const images = (Array.isArray(b.images) ? b.images.slice(0, 6) : []).map(canonicalImage).filter(Boolean);
        const anonymous = b.anonymous === true;
        const nick = anonymous ? '匿名用户' : (text(o.address && o.address.name, 40) || '顾客');
        const created = [];
        for (const it of o.items) {
          const r = {
            id: 'RV' + randomBytes(9).toString('hex'), goodsId: it.id, orderId: o.id, owner: customer.owner,
            nick, rating, content, images, anonymous, createdAt: fmtNow(), hidden: false
          };
          storage.db.reviews.unshift(r);
          created.push(publicReview(r));
        }
        storage.save();
        return ok(res, { review: created[0] || null, reviews: created });
      } else if (action === 'confirm' && !admin) {
        if (o.status !== 'shipped') return bad(res, 409, '仅待收货订单可确认收货');
        o.status = 'done'; o.doneAt = fmtNow(); storage.save();
      } else if (action === 'pay' && !admin) {
        if (o.status !== 'pending') return bad(res, 409, '订单状态不可支付');
        if (mode === 'mock' && o.mode === 'mock') return ok(res, { mode: 'mock', order: viewOrder(o) });
        if (mode !== 'real' || o.mode !== 'v3') return bad(res, 409, '订单支付模式不匹配');
        if (!realReady()) return bad(res, 503, '微信支付未配置');
        if (!o.paymentStartedAt) { o.paymentStartedAt = fmtNow(); storage.save(); }
        if (!activePaymentRequests.has(o.id)) {
          const promise = Promise.resolve().then(() => {
            const goods = payGoods(o);
            return payment.jsapi({
              openid: customer.openid, out_trade_no: o.id, amountYuan: o.total,
              description: goods.description, detail: { goods_detail: goods.goods_detail }
            });
          });
          activePaymentRequests.set(o.id, promise);
        }
        try {
          const params = await activePaymentRequests.get(o.id);
          return ok(res, { mode: 'real', params, order: viewOrder(findOrder()) });
        } catch { return bad(res, 502, '微信支付暂不可用'); }
        finally { activePaymentRequests.delete(o.id); }
      } else if (action === 'mock-notify' && !admin) {
        if (mode !== 'mock' || o.mode !== 'mock') return bad(res, 404, '接口不存在');
        if (o.status === 'pending') { o.status = 'paid'; o.paidAt = fmtNow(); storage.save(); }
        else if (!['paid', 'shipped', 'done'].includes(o.status)) return bad(res, 409, '订单状态不可支付');
      } else if (action === 'aftersale') {
        // 售后单的后续动作：买家取消 / 填写寄回单号；商家确认收货 / 寄出换货或补寄 / 发起退款
        const b = await readB();
        const r = o.refund;
        if (!r) return bad(res, 409, '该订单没有售后申请');
        const act = String(b.action || '');
        const saleType = afterSaleType(r.type);
        if (!admin) {
          if (act === 'cancel') {
            if (!['applied', 'returning'].includes(r.state)) return bad(res, 409, '当前售后状态不可取消');
            r.state = 'cancelled'; r.cancelledAt = fmtNow();
            o.status = r.from || 'paid';
            storage.save();
          } else if (act === 'return') {
            if (!RETURN_TYPES.includes(saleType)) return bad(res, 409, '该售后类型无需寄回商品');
            if (r.state !== 'returning') return bad(res, 409, '商家同意后才能填写寄回单号');
            const no = text(b.no, 60);
            if (!no) return bad(res, 400, '请填写寄回快递单号');
            r.returnCompany = text(b.company, 40); r.returnNo = no; r.returnAt = fmtNow();
            r.state = 'received'; r.receivedAt = r.returnAt;
            storage.save();
          } else return bad(res, 400, '缺少售后处理动作');
        } else if (act === 'receive') {
          if (r.state !== 'returning') return bad(res, 409, '仅待寄回的售后单可确认收货');
          r.state = 'received'; r.receivedAt = fmtNow();
          storage.save();
        } else if (act === 'ship') {
          if (!['exchange', 'reship'].includes(saleType)) return bad(res, 409, '该售后类型无需寄出商品');
          if (saleType === 'exchange' && r.state !== 'received') return bad(res, 409, '请先确认收到退回商品');
          const no = text(b.no, 60);
          if (!no) return bad(res, 400, '请填写快递单号');
          r.exchangeCompany = text(b.company, 40); r.exchangeNo = no; r.shippedAt = fmtNow();
          completeAfterSale(o, null, r.from || 'done');
          storage.save();
        } else if (act === 'refund') {
          if (!MONEY_TYPES.includes(saleType)) return bad(res, 409, '该售后类型不涉及退款');
          if ('success' === r.state) return bad(res, 409, '该订单已退款完成');
          if (saleType === 'return' && r.state !== 'received') return bad(res, 409, '请先确认收到退回的商品');
          r.decidedAt = fmtNow();
          if (text(b.note, 200)) r.note = text(b.note, 200);
          if (b.offline === true || o.mode !== 'v3') {
            r.state = 'success'; r.channel = 'offline'; r.refundedAt = fmtNow();
            r.completedAt = r.refundedAt;
            o.status = 'refunded'; o.refundedAt = r.refundedAt;
            releaseCoupon(storage.db, o);
          } else {
            if (!realReady() || typeof payment.refund !== 'function') return bad(res, 503, '微信退款未配置，请改用线下退款');
            let result;
            try {
              result = await payment.refund({
                out_trade_no: o.id, out_refund_no: r.outRefundNo,
                totalYuan: yuanOf(o.total), refundYuan: Number(r.amount) || yuanOf(o.total),
                reason: r.reason
              });
            } catch { return bad(res, 502, '微信退款申请失败，请到商户平台人工退款'); }
            applyRefundState(o, result);
            if (o.status === 'refunded') releaseCoupon(storage.db, o);
          }
          storage.save();
        } else return bad(res, 400, '缺少售后处理动作');
      } else return bad(res, 404, '接口不存在');
      return ok(res, viewOrder(o));
    }

    /* ---------------- 收货地址簿（客户） ---------------- */
    const addresses = p.match(/^\/api\/addresses(?:\/([A-Za-z0-9_-]{1,64})(\/default)?)?$/);
    if (addresses && !adminApi) {
      const me = auth.customer(req);
      if (!me) return bad(res, 401, '需要小程序登录');
      const current = storage.db;
      const aid = addresses[1];
      const mine = () => current.addresses.filter(a => a.owner === me.owner);
      const viewAddress = a => ({
        id: a.id, name: a.name, phone: a.phone, region: Array.isArray(a.region) ? a.region : [],
        detail: a.detail || '', text: a.text || '', tag: a.tag || '', def: a.def === true
      });
      const ordered = () => mine().slice().sort((a, b) => (b.def === true) - (a.def === true) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      if (!aid && method === 'GET') return ok(res, ordered().map(viewAddress));
      if (!aid && method === 'POST') {
        if (mine().length >= 20) return bad(res, 409, '最多保存 20 个收货地址');
        const parsed = parseAddress(await readBody(req));
        if (parsed.error) return bad(res, 400, parsed.error);
        const firstAddress = mine().length === 0;
        const addr = Object.assign({ id: 'AD' + randomBytes(8).toString('hex'), owner: me.owner }, parsed.value, {
          def: parsed.value.def || firstAddress, createdAt: fmtNow(), updatedAt: fmtNow()
        });
        if (addr.def) for (const a of mine()) a.def = false;
        current.addresses.push(addr);
        storage.save();
        return ok(res, viewAddress(addr));
      }
      if (aid && method === 'POST') {
        const addr = mine().find(a => a.id === aid);
        if (!addr) return bad(res, 404, '收货地址不存在');
        if (addresses[2]) {
          for (const a of mine()) a.def = a === addr;
          addr.updatedAt = fmtNow();
          storage.save();
          return ok(res, viewAddress(addr));
        }
        const parsed = parseAddress(await readBody(req));
        if (parsed.error) return bad(res, 400, parsed.error);
        const wasDefault = addr.def === true;
        Object.assign(addr, parsed.value, { updatedAt: fmtNow() });
        if (addr.def === true) {
          if (!wasDefault) for (const a of mine()) if (a !== addr) a.def = false;
        } else if (wasDefault) addr.def = true; // 默认地址不允许通过编辑取消，需另设默认
        storage.save();
        return ok(res, viewAddress(addr));
      }
      if (aid && method === 'DELETE') {
        const addr = mine().find(a => a.id === aid);
        if (!addr) return bad(res, 404, '收货地址不存在');
        current.addresses = current.addresses.filter(a => a !== addr);
        if (addr.def) { const rest = mine(); if (rest.length) rest[0].def = true; }
        storage.save();
        return ok(res, true);
      }
      return bad(res, 404, '接口不存在');
    }

    /* ---------------- 商品收藏（客户） ---------------- */
    const favorites = p.match(/^\/api\/favorites(?:\/([A-Za-z0-9_-]{1,64}))?$/);
    if (favorites && !adminApi) {
      const me = auth.customer(req);
      if (!me) return bad(res, 401, '需要小程序登录');
      const current = storage.db;
      const fid = favorites[1];
      if (!fid && method === 'GET') {
        const list = current.favorites
          .filter(f => f.owner === me.owner)
          .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
        const onSale = publicGoods(current);
        return ok(res, list.map(f => {
          const g = onSale.find(x => x.id === f.goodsId);
          return { goodsId: f.goodsId, at: f.at || '', goods: g ? projectGoods(g) : null };
        }));
      }
      if (fid && method === 'POST') {
        const g = publicGoods(current).find(x => x.id === fid);
        if (!g) return bad(res, 404, '商品不存在或已下架');
        if (!current.favorites.some(f => f.owner === me.owner && f.goodsId === fid)) {
          current.favorites.push({ owner: me.owner, goodsId: fid, at: fmtNow() });
          storage.save();
        }
        return ok(res, { favorited: true });
      }
      if (fid && method === 'DELETE') {
        current.favorites = current.favorites.filter(f => !(f.owner === me.owner && f.goodsId === fid));
        storage.save();
        return ok(res, { favorited: false });
      }
      return bad(res, 404, '接口不存在');
    }

    /* ---------------- 商品评价（公开读取） ---------------- */
    const goodsReviews = p.match(/^\/api\/goods\/([A-Za-z0-9_-]{1,64})\/reviews$/);
    if (goodsReviews && method === 'GET') {
      const g = publicGoods(db).find(x => x.id === goodsReviews[1]);
      if (!g) return bad(res, 404, '商品不存在');
      const all = db.reviews.filter(r => r.goodsId === g.id && r.hidden !== true);
      const page = Math.max(1, Number(q.get('page')) || 1);
      const size = Math.min(50, Math.max(1, Number(q.get('size')) || 10));
      const avg = all.length ? Math.round(all.reduce((s, r) => s + (Number(r.rating) || 0), 0) / all.length * 10) / 10 : 0;
      return ok(res, { list: all.slice((page - 1) * size, page * size).map(publicReview), total: all.length, page, size, avgRating: avg });
    }

    /* ---------------- 优惠券 ---------------- */
    const coupons = p.match(/^\/api\/coupons(?:\/([A-Za-z0-9_-]{1,64})(\/claim)?)?$/);
    if (coupons) {
      const current = storage.db;
      const cid = coupons[1];
      const nowStr = fmtNow();
      if (!adminApi) {
        const me = auth.customer(req);
        if (!me) return bad(res, 401, '需要小程序登录');
        if (!cid && method === 'GET') {
          const list = current.coupons.filter(c => c.on === true && (!c.endAt || nowStr <= c.endAt));
          return ok(res, { list: list.map(c => couponView(c, current, me.owner)) });
        }
        if (cid && coupons[2] && method === 'POST') {
          const c = current.coupons.find(x => x.id === cid);
          if (!c || c.on !== true) return bad(res, 404, '优惠券不存在');
          if (c.endAt && nowStr > c.endAt) return bad(res, 409, '优惠券已过期');
          if (c.startAt && nowStr < c.startAt) return bad(res, 409, '优惠券尚未开始领取');
          if (current.userCoupons.some(uc => uc.couponId === c.id && uc.owner === me.owner)) return bad(res, 409, '您已领取过该优惠券');
          const taken = current.userCoupons.filter(uc => uc.couponId === c.id).length;
          if (taken >= nonnegativeInt(c.total)) return bad(res, 409, '优惠券已领完');
          const uc = { id: 'UC' + randomBytes(8).toString('hex'), couponId: c.id, owner: me.owner, status: 'unused', gotAt: nowStr, usedAt: '', orderId: '' };
          current.userCoupons.push(uc);
          c.claimed = taken + 1;
          storage.save();
          return ok(res, { coupon: myCouponView(uc, c, nowStr) });
        }
        return bad(res, 404, '接口不存在');
      }
      if (!cid && method === 'GET') {
        return ok(res, {
          list: current.coupons.map(c => Object.assign(couponView(c, current, ''), {
            on: c.on !== false,
            usedCount: current.userCoupons.filter(uc => uc.couponId === c.id && uc.status === 'used').length
          }))
        });
      }
      if (method === 'POST') {
        const b = await readBody(req);
        const editId = safeKey(b.id) ? b.id : cid;
        const title = text(b.title, 40);
        if (!title) return bad(res, 400, '请填写优惠券名称');
        const type = b.type === 'percent' ? 'percent' : 'amount';
        const threshold = cents(b.threshold);
        const amount = type === 'amount' ? cents(b.amount) : 0;
        const percent = type === 'percent' ? Math.round(Number(b.percent) || 0) : 0;
        if (threshold === null) return bad(res, 400, '门槛金额无效');
        if (type === 'amount' && (!amount || amount <= 0)) return bad(res, 400, '优惠金额必须大于 0');
        if (type === 'percent' && (percent < 1 || percent > 90)) return bad(res, 400, '折扣比例需在 1-90 之间');
        const startAt = fmtTime(b.startAt) || nowStr;
        const endAt = fmtTime(b.endAt);
        if (endAt && endAt <= startAt) return bad(res, 400, '结束时间必须晚于开始时间');
        let c = editId ? current.coupons.find(x => x.id === editId) : null;
        if (editId && !c) return bad(res, 404, '优惠券不存在');
        if (!c) { c = { id: 'CP' + randomBytes(8).toString('hex'), claimed: 0 }; current.coupons.unshift(c); }
        Object.assign(c, {
          title, description: text(b.description, 200), type,
          threshold: threshold / 100, amount: (amount || 0) / 100, percent,
          total: nonnegativeInt(b.total), startAt, endAt, on: b.on !== false
        });
        storage.save();
        return ok(res, Object.assign(couponView(c, current, ''), { on: c.on !== false }));
      }
      if (cid && method === 'DELETE') {
        current.coupons = current.coupons.filter(c => c.id !== cid);
        storage.save();
        return ok(res, true);
      }
      return bad(res, 404, '接口不存在');
    }

    /* ---------------- 我的售后记录 ---------------- */
    if (p === '/api/my/after-sales' && !adminApi && method === 'GET') {
      const me = auth.customer(req);
      if (!me) return bad(res, 401, '需要小程序登录');
      const current = storage.db;
      const state = q.get('state') || '';
      const type = q.get('type') || '';
      const rows = current.orders
        .filter(o => o.owner === me.owner && o.refund)
        .map(o => {
          const r = refundView(o);
          const items = Array.isArray(o.items) ? o.items : [];
          const first = items[0] || {};
          return {
            orderId: o.id,
            orderStatus: o.status,
            total: yuanOf(o.total),
            itemTitle: text(first.name, 60),
            itemThumb: first.image || '',
            itemCount: items.reduce((s, it) => s + (nonnegativeInt(it && it.count) || 0), 0),
            type: r.type,
            typeText: r.typeText,
            returnNeeded: r.returnNeeded,
            state: r.state,
            stateText: r.stateText,
            amount: r.amount,
            reason: r.reason,
            note: r.note,
            images: r.images,
            outRefundNo: r.outRefundNo,
            channel: r.channel,
            appliedAt: r.appliedAt,
            updatedAt: r.returnAt || r.receivedAt || r.refundedAt || r.completedAt || r.decidedAt || r.appliedAt
          };
        })
        .filter(r => (!state || r.state === state) && (!type || r.type === type))
        .sort((a, b) => String(b.appliedAt || '').localeCompare(String(a.appliedAt || '')));
      return ok(res, rows);
    }

    /* ---------------- 我的优惠券 ---------------- */
    if (p === '/api/my/coupons' && !adminApi && method === 'GET') {
      const me = auth.customer(req);
      if (!me) return bad(res, 401, '需要小程序登录');
      const current = storage.db;
      const nowStr = fmtNow();
      const status = q.get('status') || '';
      const rows = current.userCoupons
        .filter(uc => uc.owner === me.owner)
        .map(uc => myCouponView(uc, current.coupons.find(c => c.id === uc.couponId), nowStr))
        .sort((a, b) => String(b.gotAt || '').localeCompare(String(a.gotAt || '')));
      return ok(res, status ? rows.filter(r => r.status === status) : rows);
    }

    /* ---------------- 后台：评价管理 ---------------- */
    const adminReviews = p.match(/^\/api\/reviews(?:\/([A-Za-z0-9_-]{1,64}))?$/);
    if (adminApi && adminReviews) {
      const rid = adminReviews[1];
      if (!rid && method === 'GET') {
        const goodsId = q.get('goodsId') || '';
        const page = Math.max(1, Number(q.get('page')) || 1);
        const size = Math.min(100, Math.max(1, Number(q.get('size')) || 20));
        const list = (goodsId ? db.reviews.filter(r => r.goodsId === goodsId) : db.reviews.slice())
          .slice()
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        return ok(res, { list: list.slice((page - 1) * size, page * size).map(r => adminReview(r, db)), total: list.length, page, size });
      }
      if (rid && method === 'POST') {
        const b = await readBody(req);
        const r = storage.db.reviews.find(x => x.id === rid);
        if (!r) return bad(res, 404, '评价不存在');
        if (typeof b.hidden !== 'boolean') return bad(res, 400, '需要布尔型状态');
        r.hidden = b.hidden;
        storage.save();
        return ok(res, adminReview(r, storage.db));
      }
      if (rid && method === 'DELETE') {
        storage.db.reviews = storage.db.reviews.filter(x => x.id !== rid);
        storage.save();
        return ok(res, true);
      }
      return bad(res, 404, '接口不存在');
    }

    if (p === '/api/site') {
      // 公开读取当前文案与图片；写入仅限商家后台
      if (!adminApi && method === 'GET') return ok(res, siteCfg.sitePayload(db));
      if (!adminApi && !guardAdmin(req, res)) return;
      if (method === 'GET') return ok(res, Object.assign(siteCfg.sitePayload(db), { schema: siteCfg.siteSchema() }));
      if (method === 'POST') {
        const body = await readBody(req);
        const checked = siteCfg.validateSiteValues(body.values === undefined ? body : body.values, canonicalImage);
        if (checked.error) return bad(res, 400, checked.error);
        const current = storage.db;
        current.site = Object.assign({}, current.site, checked.values);
        current.siteUpdatedAt = fmtNow();
        storage.save();
        return ok(res, siteCfg.sitePayload(current));
      }
      if (method === 'DELETE') {
        const current = storage.db;
        current.site = {};
        current.siteUpdatedAt = fmtNow();
        storage.save();
        return ok(res, siteCfg.sitePayload(current));
      }
      return bad(res, 404, '接口不存在');
    }

    if (goods || categories || p === '/api/upload') {
      if (!adminApi && !guardAdmin(req, res)) return;
      if (categories && !categories[1] && method === 'POST') {
        const b = await readBody(req);
        const current = storage.db;
        const name = text(b.name, 80);
        if (!name || (b.id && !safeKey(b.id)) || (b.key && !safeKey(b.key))) return bad(res, 400, '分类字段无效');
        let c = current.cats.find(x => x.id === b.id);
        const key = c?.key || b.key || 'cat_' + randomBytes(5).toString('hex');
        if (!c && current.cats.some(x => x.key === key)) return bad(res, 409, '分类已存在');
        if (!c) { c = { id: b.id || 'c' + randomBytes(6).toString('hex'), key }; current.cats.push(c); }
        Object.assign(c, { name, icon: text(b.icon, 12) || '📦', bg: color(b.bg, '#FFF1E6'), on: b.on !== false });
        storage.save(); return ok(res, c);
      }
      if (categories?.[1] && method === 'DELETE') {
        storage.db.cats = db.cats.filter(x => x.id !== categories[1]);
        storage.save(); return ok(res, true);
      }
      if (goods && !goods[1] && method === 'POST') {
        const b = await readBody(req);
        const current = storage.db;
        const name = text(b.name, 200);
        const price = cents(b.price);
        const old = b.old === '' || b.old == null ? '' : cents(b.old);
        if (!name || !current.cats.some(c => c.key === b.cat) || price === null || old === null || (b.id && !safeKey(b.id))) return bad(res, 400, '商品字段无效');
        const imageList = (Array.isArray(b.imageList) ? b.imageList.slice(0, 12) : [b.image]).map(canonicalImage).filter(Boolean);
        const norm = { name, cat: b.cat, price: price / 100, old: old === '' ? '' : old / 100, stock: nonnegativeInt(b.stock), sales: nonnegativeInt(b.sales),
          tags: Array.isArray(b.tags) ? b.tags.slice(0, 20).map(t => text(t, 32)).filter(Boolean) : [], desc: text(b.desc, 8000),
          image: canonicalImage(b.image) || imageList[0] || '', imageList, on: b.on !== false, hot: b.hot === true, em: text(b.em, 12) || '📦', bg: color(b.bg, '#F2F4F7') };
        let g = current.goods.find(x => x.id === b.id);
        if (!g) {
          let id = b.id;
          if (!id) {
            current.seq = Number.isSafeInteger(current.seq) ? current.seq : 9000;
            do { current.seq++; id = 'WJ-' + current.seq; } while (current.goods.some(x => x.id === id));
          }
          g = { id }; current.goods.unshift(g);
        }
        Object.assign(g, norm); storage.save(); return ok(res, projectGoods(g));
      }
      if (goods?.[1] && !goods[2] && method === 'DELETE') {
        db.goods = db.goods.filter(x => x.id !== goods[1]); storage.save(); return ok(res, true);
      }
      if (goods?.[2] && method === 'POST') {
        const b = await readBody(req);
        const g = storage.db.goods.find(x => x.id === goods[1]);
        if (!g) return bad(res, 404, '商品不存在');
        if (typeof b.on !== 'boolean') return bad(res, 400, '需要布尔型商品状态');
        g.on = b.on; storage.save(); return ok(res, projectGoods(g));
      }
      if (p === '/api/upload' && method === 'POST') {
        const b = await readBody(req, 3 * 1024 * 1024);
        const m = typeof b.data === 'string' && /^data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(b.data);
        if (!m) return bad(res, 400, '需要 PNG/JPG/GIF/WebP 图片');
        const buf = Buffer.from(m[2], 'base64');
        const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
        if (buf.length > 2 * 1024 * 1024) return bad(res, 413, '图片超过 2 MB');
        if (buf.toString('base64') !== m[2] || rasterType(buf) !== ext) return bad(res, 400, '图片格式无效');
        const file = randomBytes(18).toString('hex') + '.' + ext;
        fs.writeFileSync(path.join(storage.uploads, file), buf, { flag: 'wx', mode: 0o600 });
        return ok(res, { url: '/uploads/' + file });
      }
    }

    if (method === 'GET') {
      if (rawPath === '/' || rawPath === '/admin') {
        if (rawPath === '/admin' && !guardAdmin(req, res)) return;
        res.writeHead(302, { ...headers, Location: '/admin/' }); return res.end();
      }
      const upload = rawPath.match(/^\/(admin\/)?uploads\/(.+)$/);
      if (upload) {
        if (upload[1] && !guardAdmin(req, res)) return;
        const canonical = imagePath('/uploads/' + upload[2]);
        if (!canonical || (!upload[1] && !publicUpload(db, canonical))) return bad(res, 404, '文件不存在');
        return serveStatic(res, storage.uploads, decodeURIComponent(canonical.slice('/uploads/'.length)));
      }
      if (rawPath.startsWith('/admin/') && !adminApi) {
        if (!guardAdmin(req, res)) return;
        const rel = rawPath.slice('/admin/'.length) || 'index.html';
        return serveStatic(res, path.join(ROOT, 'admin'), rel);
      }
      if (rawPath.startsWith('/docs/')) {
        if (!guardAdmin(req, res)) return;
        return serveStatic(res, path.join(ROOT, 'docs'), rawPath.slice('/docs/'.length));
      }
    }
    return bad(res, 404, '接口不存在');
  }
  return http.createServer({ requestTimeout: 30000, headersTimeout: 10000, maxHeaderSize: 8192 }, (req, res) => {
    routes(req, res).catch(e => {
      if (res.headersSent || res.destroyed) return res.destroy();
      if (e instanceof HttpError) return bad(res, e.status, e.message);
      // Never print user-supplied payloads, authorization headers, or WeChat secrets.
      console.error('[WuJin] Request failed:', e.code || e.name);
      return bad(res, 500, '服务器错误');
    });
  });
}

if (require.main === module) {
  loadEnv();
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 3000);
  createServer().listen(port, host, () => console.log('[WuJin Mall] Listening on ' + host + ':' + port));
}
module.exports = { createServer, payGoods, refundOpen, AFTER_SALE_TYPES, AFTER_SALE_STATES };
