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
  for (const key of ['addresses', 'favorites', 'reviews', 'coupons', 'userCoupons', 'refundFlows', 'customers']) {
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
// 重量（kg）：0–999，最多三位小数；非法返回 null
const weightKg = n => {
  if ((typeof n !== 'number' && typeof n !== 'string') || !/^\d{1,3}(?:\.\d{1,3})?$/.test(String(n))) return null;
  const v = Math.round(Number(n) * 1000) / 1000;
  return Number.isFinite(v) ? v : null;
};
// 商品规格（型号）：一组可选的型号，每个型号单独定价、单独库存与重量。
// 空数组表示该商品不分规格（老数据），此时价格 / 库存 / 重量全部沿用商品本身。
const SPEC_MAX = 60;
function specList(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const used = new Set();
  raw.slice(0, SPEC_MAX).forEach((s, i) => {
    if (!s || typeof s !== 'object') return;
    const name = text(s.name, 40);
    if (!name) return;
    let id = safeKey(s.id) ? s.id : 'S' + (i + 1);
    while (used.has(id)) id += 'x';
    if (id.length > 64) return;
    const price = cents(s.price);
    if (price === null) return;
    used.add(id);
    const w = weightKg(s.weight);
    out.push({ id, name, price: price / 100, stock: nonnegativeInt(s.stock), weight: w === null ? '' : w });
  });
  return out;
}
// 单件商品的重量（kg）：规格自填 > 商品自填 > 默认单件重量
const specWeight = (spec, g) => {
  if (spec && spec.weight !== '' && spec.weight != null) {
    const w = weightKg(spec.weight);
    if (w !== null) return w;
  }
  const own = g && g.weight !== '' && g.weight != null ? weightKg(g.weight) : null;
  return own === null ? null : own;
};
// 运费配置：后台「运费设置」可改；运费固定按重量（首重+续重）计算，缺省回落到 99 元免运费
function shippingCfg(db) {
  const values = siteCfg.siteValues(db);
  const freeLine = cents(values['shipping.freeThreshold']);
  const defWeight = weightKg(values['shipping.defaultWeight']);
  const deliveryRaw = values['shipping.delivery'];
  return {
    freeLine: freeLine === null ? 9900 : freeLine,
    // 自提订单不收运费；both 表示买家在结算页自选快递或自提
    delivery: deliveryRaw === 'express' || deliveryRaw === 'pickup' ? deliveryRaw : 'both',
    defWeight: defWeight === null ? 1 : defWeight,
    values
  };
}
// 单个商品的重量（kg）：商品自填优先，留空（或非法）时用「默认单件重量」
const goodsWeight = (cfg, g) => {
  const own = g && g.weight !== '' && g.weight != null ? weightKg(g.weight) : null;
  return own === null ? cfg.defWeight : own;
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
const AFTER_SALE_STATES = ['applied', 'returning', 'received', 'processing', 'abnormal', 'success', 'rejected', 'failed', 'cancelled'];
// 兼容旧代码里的常量名
const REFUND_STATES = AFTER_SALE_STATES;
const AFTER_SALE_STATE_TEXT = {
  applied: '待商家处理',
  returning: '待买家寄回',
  received: '待商家处理',
  processing: '退款处理中',
  abnormal: '退款结果待核实',
  success: '售后完成',
  rejected: '商家已拒绝',
  failed: '退款失败',
  cancelled: '售后已取消'
};
// 线下退款可选的到账渠道（商家在商户平台/银行手工退款后登记）
const OFFLINE_CHANNELS = { wechat: '微信商户平台', bank: '银行转账', cash: '现金/其他' };
// 这些售后状态允许重新发起售后（退款失败/被拒/已取消/结果待核实都还能再来一次）
const RETRY_STATES = ['rejected', 'failed', 'cancelled', 'abnormal'];
const afterSaleType = value => (AFTER_SALE_TYPES[value] ? value : 'refund');
function refundOpen(order) {
  if (!order) return false;
  const retryable = !!(order.refund && RETRY_STATES.includes(order.refund.state));
  if (order.status === 'paid' || order.status === 'shipped') return true;
  // 上一次售后被拒/失败/取消/结果待核实：允许重新发起，避免订单被锁死在不可售后状态
  if (order.status === 'refunding') return retryable;
  if (order.status !== 'done') return false;
  if (retryable) return true;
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
    completedAt: r.completedAt || '',
    // 线下登记（两段式）：只回传已确认的到账渠道与凭证号，不回传内部标记
    offlineChannel: r.offline && OFFLINE_CHANNELS[r.offline.channel] ? r.offline.channel : '',
    offlineChannelText: r.offline && OFFLINE_CHANNELS[r.offline.channel] ? OFFLINE_CHANNELS[r.offline.channel] : '',
    offlineVoucher: r.offline && r.offline.voucher ? r.offline.voucher : '',
    offlineConfirmedAt: r.offline && r.offline.confirmedAt ? r.offline.confirmedAt : '',
    needsCheck: r.needsCheck === true,
    updatedAt: r.updatedAt || ''
  };
}
// 微信退款结果（回调 / 主动查询共用）：
//   SUCCESS  → 已退款（订单置 refunded，释放优惠券由调用方完成）
//   CLOSED   → 退款关闭（钱没退出去），标记 failed 并回退订单，允许重新发起
//   ABNORMAL → 退款异常（钱可能已出/部分出），标记 abnormal 并置 needsCheck，**不回退订单**，等人工核实
//   其它     → 处理中（PROCESSING）
// 返回变化的事件名（success/failed/abnormal/processing）供上层记流水
function applyRefundState(order, result) {
  const r = order && order.refund;
  if (!r) return '';
  const state = String((result && result.status) || '').toUpperCase();
  if (result && result.refund_id) r.refundId = String(result.refund_id);
  r.updatedAt = fmtNow();
  if (state === 'SUCCESS') {
    r.state = 'success';
    r.needsCheck = false;
    r.lastError = '';
    r.refundedAt = r.refundedAt || fmtNow();
    r.completedAt = r.completedAt || r.refundedAt;
    order.status = 'refunded';
    order.refundedAt = r.refundedAt;
    return 'success';
  }
  if (state === 'ABNORMAL') {
    // 钱可能已经退出去了：绝不能回退订单状态，否则商家看到「待发货」会再退一次
    r.state = 'abnormal';
    r.needsCheck = true;
    r.abnormalReason = text(result && result.abnormal_reason, 200) || r.abnormalReason || '';
    return 'abnormal';
  }
  if (state === 'CLOSED') {
    r.state = 'failed';
    r.needsCheck = true;
    order.status = r.from || 'paid';
    return 'failed';
  }
  r.state = 'processing';
  return 'processing';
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
/* ---------- 资金流水（退款对账用，只追加不修改） ---------- */
const FLOW_EVENT_TEXT = {
  apply: '买家申请售后',
  agree: '商家同意售后',
  reject: '商家拒绝售后',
  cancel: '买家取消售后',
  return: '买家寄回商品',
  receive: '商家确认收货',
  ship: '商家寄出换货/补寄',
  offline_apply: '线下退款登记',
  offline_confirm: '线下退款确认到账',
  refund_request: '提交微信退款',
  refund_query: '查询微信退款',
  uncertain: '退款接口异常待对账',
  processing: '退款处理中',
  success: '退款成功',
  failed: '退款关闭（未退出资金）',
  abnormal: '退款异常（需人工核实）',
  paid: '支付补单（回调丢失）'
};
const OFFLINE_VOUCHER_RE = /^[A-Za-z0-9_-]{4,64}$/;
// 一条资金流水：记录「哪一单、哪个退款单号、多少钱、什么事件、谁操作」
function flowRecord(order, data) {
  const r = (order && order.refund) || {};
  const type = afterSaleType(r.type);
  return Object.assign({
    id: 'RF' + randomBytes(8).toString('hex'),
    at: fmtNow(),
    orderId: order.id,
    outRefundNo: r.outRefundNo || '',
    refundId: r.refundId || '',
    type,
    typeText: AFTER_SALE_TYPES[type],
    channel: r.channel === 'offline' ? 'offline' : 'wechat',
    amount: MONEY_TYPES.includes(type) ? yuanOf(r.amount) : 0,
    state: r.state || '',
    orderStatus: order.status || '',
    operator: 'system'
  }, data);
}
function pushFlow(db, order, data) {
  if (!db || !Array.isArray(db.refundFlows)) return null;
  const rec = flowRecord(order, data);
  db.refundFlows.unshift(rec);
  // 只保留最近 20000 条，避免 db.json 无限增长；导出对账前请先导出 CSV 归档
  if (db.refundFlows.length > 20000) db.refundFlows.length = 20000;
  return rec;
}
/* 退款结果收口：写状态 + 成功时释放优惠券 + 落一条资金流水
 * info = { operator, event, note }；仅当状态真的变化时才记流水（重复回调不刷流水） */
function refundSettle(db, order, result, info) {
  const r = order && order.refund;
  if (!r) return '';
  const from = r.state;
  const event = applyRefundState(order, result);
  if (event === 'success') releaseCoupon(db, order);
  if (event && event !== from) {
    pushFlow(db, order, {
      event,
      operator: (info && info.operator) || 'system',
      note: (info && info.note) || (event === 'abnormal' ? (r.abnormalReason || '') : '')
    });
  }
  return event;
}
const offlineVoucherOf = b => {
  const v = text(b && b.offlineVoucher, 64);
  return OFFLINE_VOUCHER_RE.test(v) ? v : '';
};
const offlineChannelOf = b => (b && OFFLINE_CHANNELS[b.offlineChannel] ? b.offlineChannel : '');
/* 线下退款两段式（微信商户平台/银行/现金手工退款）：
 *   第一次：登记凭证号 → 售后单置「退款处理中」，订单仍为退款中，等商家真正转完钱；
 *   第二次：带 confirmOffline + 相同凭证号确认到账 → 售后完成、订单已退款。
 * 目的：避免「点一下就标已退款」造成账面已退、实际未退的资金混乱。 */
function offlineRefund(db, order, b, operator) {
  const r = order.refund;
  const voucher = offlineVoucherOf(b);
  const channel = offlineChannelOf(b) || (r.offline && r.offline.channel) || 'wechat';
  const confirm = b && b.confirmOffline === true;
  if (confirm) {
    if (!r.offline || !r.offline.voucher) return { status: 409, error: '请先登记线下退款凭证号，再确认到账' };
    if (!voucher) return { status: 400, error: '确认到账需填写登记时的退款凭证号' };
    if (voucher !== r.offline.voucher) return { status: 409, error: '凭证号与登记时不一致，请核对后重试' };
    // 幂等：重复确认不再刷流水，避免对账里同一笔钱被统计两次
    if (r.state === 'success' && r.channel === 'offline') return { confirmed: true, already: true };
    r.state = 'success';
    r.channel = 'offline';
    r.needsCheck = false;
    r.refundedAt = fmtNow();
    r.completedAt = r.completedAt || r.refundedAt;
    r.updatedAt = r.refundedAt;
    r.offline = Object.assign({}, r.offline, {
      stage: 'confirmed', channel: r.offline.channel || channel, confirmedAt: r.refundedAt, confirmedBy: operator || 'admin'
    });
    order.status = 'refunded';
    order.refundedAt = r.refundedAt;
    releaseCoupon(db, order);
    pushFlow(db, order, { event: 'offline_confirm', operator: operator || 'admin', note: '凭证号 ' + voucher });
    return { confirmed: true };
  }
  if (r.state === 'success') return { status: 409, error: '该售后单已完成退款' };
  if (!voucher) return { status: 400, error: '线下退款必须填写 4-64 位退款凭证号（转账流水号/商户平台退款单号）' };
  if (r.offline && r.offline.voucher && r.offline.voucher !== voucher) {
    return { status: 409, error: '与已登记的凭证号不一致，如需换凭证请先核实原凭证' };
  }
  r.channel = 'offline';
  r.state = 'processing';
  r.needsCheck = true;
  r.updatedAt = fmtNow();
  r.offline = Object.assign({}, r.offline, {
    voucher, channel, stage: 'pending', at: fmtNow(), operator: operator || 'admin'
  });
  pushFlow(db, order, { event: 'offline_apply', operator: operator || 'admin', note: '凭证号 ' + voucher });
  return { pending: true };
}
const rasterFilename = /^[\w.\-\u4e00-\u9fa5]{1,120}\.(?:png|jpe?g|gif|webp)$/i;
function imagePath(v) {
  if (typeof v !== 'string' || !v.startsWith('/uploads/')) return '';
  try {
    const name = decodeURIComponent(v.slice('/uploads/'.length));
    return rasterFilename.test(name) ? '/uploads/' + encodeURIComponent(name) : '';
  } catch { return ''; }
}
// 头像允许传带域名的完整地址：小程序上传后拿到的是 apiBase + /uploads/xxx 的绝对地址，
// 这里只取路径部分做校验并统一存成 /uploads/xxx，避免「必须是已上传的图片」误判。
function avatarPath(v) {
  if (typeof v !== 'string') return '';
  const local = imagePath(v);
  if (local) return local;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? imagePath(u.pathname) : '';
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
// 商品实物图：image 是主图，imageList 是全部图片。统一为「主图在前、去重」的有序列表，图片可以是
// 本站 /uploads/ 相对路径或 https 外链（canonicalImage 负责校验）。
function goodsPhotos(g) {
  const out = [];
  [g.image].concat(Array.isArray(g.imageList) ? g.imageList : []).forEach(v => {
    const u = canonicalImage(v);
    if (u && out.indexOf(u) < 0) out.push(u);
  });
  return out;
}
function projectGoods(g) {
  const { id, name, cat, old, sales, tags, desc, on, hot, em, bg, weight } = g;
  // weight 为空串表示「未单独设置，跟随默认单件重量」；数字表示该商品单件重量（kg）
  const weightOut = weight === '' || weight == null ? '' : (weightKg(weight) === null ? '' : weightKg(weight));
  const photos = goodsPhotos(g);
  // 规格（型号）：有规格时商品的价格 / 库存是「各规格里最便宜的价格」与「库存合计」，详情页由买家选型号
  const specs = (Array.isArray(g.specs) ? g.specs : []).map(s => ({ id: s.id, name: s.name, price: s.price, stock: s.stock, weight: s.weight }));
  let price = g.price;
  let stock = g.stock;
  if (specs.length) {
    price = Math.min(...specs.map(s => s.price));
    stock = specs.reduce((sum, s) => sum + (Number(s.stock) || 0), 0);
  }
  return { id, name, cat, price, old, stock, sales, tags, desc, image: photos[0] || '', imageList: photos, on, hot, em, bg, weight: weightOut, specs };
}
const publicCategories = db => db.cats.filter(c => c.on === true);
function publicGoods(db) {
  const cats = new Set(publicCategories(db).map(c => c.key));
  return db.goods.filter(g => g.on === true && cats.has(g.cat));
}
// 未登录也能取到的上传图片：被上架商品或站点图片配置引用
function publicUpload(db, canonical) {
  if (publicGoods(db).some(g => [g.image, ...(Array.isArray(g.imageList) ? g.imageList : [])].some(i => imagePath(i) === canonical))) return true;
  // 用户自选头像：文件名是 18 字节随机 hex，不可枚举；后台可见、小程序端需要能直接加载
  if ((Array.isArray(db.customers) ? db.customers : []).some(c => avatarPath(c.avatar) === canonical)) return true;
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
  // 收货点坐标（小程序地图选点得到）：按公里计费时用来算配送距离，可缺省
  const lat = Number(src.lat);
  const lng = Number(src.lng);
  const hasPoint = Number.isFinite(lat) && Number.isFinite(lng)
    && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
  const point = hasPoint ? { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 } : {};
  return {
    value: {
      name, phone, region, detail,
      text: text(region.join('') + ' ' + detail, 300),
      tag: text(src.tag, 8) || '家',
      def: src.def === true,
      ...point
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

/* ---------- 用户资料（昵称 / 头像：仅由用户在小程序内主动填写，不做微信授权读取） ---------- */
const NICKNAME_MAX = 20;
// 昵称清洗：去掉控制字符与零宽字符，合并空白，按字符（而非字节）截断
function cleanNickname(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\u200b-\u200f\u2028\u2029\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NICKNAME_MAX);
}
function customerRecord(db, owner) {
  if (!Array.isArray(db.customers)) db.customers = [];
  return db.customers.find(c => c && c.owner === owner) || null;
}
// 对外资料视图：只给昵称、头像与更新时间；不含 openid、owner 等身份字段
function profileView(db, owner) {
  const c = customerRecord(db, owner);
  return {
    nickname: c && typeof c.nickname === 'string' ? c.nickname : '',
    avatar: c && c.avatar ? avatarPath(c.avatar) : '',
    updatedAt: c && typeof c.updatedAt === 'string' ? c.updatedAt : ''
  };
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
  // 主动查询退款结果并收口。查询接口本身失败时不抛错，改为「标记待核实 + 记流水」，
  // 让后台能看出这单需要人工对账，而不是误以为退款失败可以再退一次。
  async function queryRefundResult(order, operator, note) {
    const r = order && order.refund;
    if (!r || !r.outRefundNo) return { error: '该订单没有退款申请' };
    if (mode !== 'real' || order.mode !== 'v3' || !realReady() || typeof payment.refundQuery !== 'function') {
      return { error: '微信退款未配置，无法查询退款进度' };
    }
    let query;
    try {
      query = await payment.refundQuery(r.outRefundNo);
    } catch (e) {
      r.needsCheck = true;
      r.lastError = '退款查询失败：' + (e && e.message ? e.message : '网络异常');
      r.updatedAt = fmtNow();
      pushFlow(storage.db, order, { event: 'uncertain', operator: operator || 'system', note: r.lastError });
      storage.save();
      return { error: '微信退款查询失败，已标记待核实' };
    }
    const event = refundSettle(storage.db, order, query, { operator: operator || 'system', note: note || '查询微信退款结果' });
    storage.save();
    return { event, status: String((query && query.status) || '').toUpperCase() };
  }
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
        // 登录时一并下发已保存的昵称 / 头像，避免小程序多打一次接口
        return ok(res, Object.assign({}, auth.issue(openid), { profile: profileView(storage.db, ownerFor(auth.appid, openid)) }));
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
        // 幂等：只有「已成功」才跳过；failed/abnormal 之后收到 REFUND.SUCCESS 必须能收口
        if (refund.state !== 'success') {
          // 退款单号一致性：同一售后单换了 refund_id 说明有另一笔退款在跑，拒绝自动收口，交人工核对
          if (refund.refundId && event.refund_id && refund.refundId !== String(event.refund_id)) {
            refund.needsCheck = true;
            refund.lastError = '回调 refund_id 与本地记录不一致';
            pushFlow(storage.db, order, { event: 'uncertain', operator: 'system', note: '回调 refund_id=' + event.refund_id + ' 本地=' + refund.refundId });
            storage.save();
            return send(res, 200, { code: 'SUCCESS', message: '成功' });
          }
          refundSettle(storage.db, order, {
            status: parsed.event_type === 'REFUND.SUCCESS' ? 'SUCCESS' : (event.refund_status || parsed.event_type.replace('REFUND.', '')),
            refund_id: event.refund_id
          }, { operator: 'system', note: '微信退款回调' });
          storage.save();
        }
        return send(res, 200, { code: 'SUCCESS', message: '成功' });
      } catch { return send(res, 400, { code: 'FAIL', message: '回调验证失败' }); }
    }

    const goods = p.match(/^\/api\/goods(?:\/([A-Za-z0-9_-]{1,64})(\/status)?)?$/);
    const categories = p.match(/^\/api\/categories(?:\/([A-Za-z0-9_-]{1,64}))?$/);
    const orders = p.match(/^\/api\/orders(?:\/([A-Za-z0-9_-]{1,64})(?:\/(pay|mock-notify|cancel|confirm|ship|review|remind|logistics|refund|aftersale|payquery))?)?$/);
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
      if (!admin && (/^Basic /i.test(req.headers.authorization || '') || action === 'ship' || action === 'payquery' || (action === 'logistics' && method === 'POST') || aftersaleAdmin)) {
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
        // 同一商品的不同规格要分别成行，所以聚合键是「商品 id + 规格 id」
        const totals = new Map();
        for (const it of b.items) {
          if (!it || !safeKey(it.id) || (it.specId != null && it.specId !== '' && !safeKey(it.specId))
            || !Number.isSafeInteger(it.count) || it.count < 1 || it.count > 999) return bad(res, 400, '商品或数量无效');
          const key = String(it.id) + '|' + String(it.specId || '');
          const hit = totals.get(key);
          if (hit) hit.count += it.count;
          else totals.set(key, { id: it.id, specId: it.specId || '', count: it.count });
        }
        const cfg = shippingCfg(current);
        // 配送方式：快递 express / 到店自提 pickup。商家只开通一种时强制该种；自提整单不收运费
        const pickup = cfg.delivery === 'pickup' || (cfg.delivery !== 'express' && b.delivery === 'pickup');
        const delivery = pickup ? 'pickup' : 'express';
        const items = [];
        let subtotal = 0;
        let totalWeightKg = 0; // 整单总重量（商品重量 × 数量）累加，运费固定按重量计算
        for (const { id, specId, count } of totals.values()) {
          const g = active.find(x => x.id === id);
          if (!g) return bad(res, 400, '商品不存在或已下架');
          // 有规格的商品必须选型号：价格、库存、重量都以型号为准
          const specs = Array.isArray(g.specs) ? g.specs : [];
          const spec = specId ? specs.find(s => s.id === specId) : null;
          if (specs.length && !spec) return bad(res, 400, '请选择商品型号：' + g.name);
          const stock = spec ? spec.stock : g.stock;
          if (count > nonnegativeInt(stock) || count > 999) return bad(res, 400, '库存不足：' + g.name + (spec ? ' ' + spec.name : ''));
          const price = cents(spec ? spec.price : g.price);
          if (price === null) return bad(res, 409, '商品价格配置无效');
          items.push({ id, name: g.name, price: price / 100, count, em: g.em, bg: g.bg, image: canonicalImage(g.image),
            specId: spec ? spec.id : '', specName: spec ? spec.name : '' });
          subtotal += price * count;
          const w = spec ? specWeight(spec, g) : goodsWeight(cfg, g);
          totalWeightKg += (w === null ? cfg.defWeight : w) * count;
        }
        // 运费固定按重量：整单总重量套「首重 + 续重」；商品未填重量时用默认单件重量
        totalWeightKg = Math.round(totalWeightKg * 1000) / 1000;
        const shipFee = siteCfg.weightFee(totalWeightKg, cfg.values);
        // 自提不收运费；快递在商品合计达到免运费金额时整单免运费，0 表示不设免运费
        const fee = pickup ? 0 : (cfg.freeLine > 0 && subtotal >= cfg.freeLine ? 0 : shipFee);
        if (subtotal + fee > 100000000) return bad(res, 400, '订单金额超限');
        const address = { name: text(b.address?.name, 80), phone: text(b.address?.phone, 11), text: text(b.address?.text, 300) };
        // 自提只要联系人与手机号，不需要快递地址
        if (pickup && !address.text) address.text = '到店自提';
        if (!address.name || !address.text) return bad(res, 400, '收货地址不完整');
        const addrLat = Number(b.address?.lat);
        const addrLng = Number(b.address?.lng);
        if (Number.isFinite(addrLat) && Number.isFinite(addrLng)
          && Math.abs(addrLat) <= 90 && Math.abs(addrLng) <= 180 && !(addrLat === 0 && addrLng === 0)) {
          address.lat = Math.round(addrLat * 1e6) / 1e6;
          address.lng = Math.round(addrLng * 1e6) / 1e6;
        }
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
          owner: customer.owner, mode: mode === 'mock' ? 'mock' : 'v3', delivery
        };
        order.feeMode = 'weight';
        order.totalWeightKg = totalWeightKg;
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
        // 处理中的申请不能重复提交；但「已关闭/已拒绝/结果待核实」允许重新发起（refundOpen 已放宽）
        if (o.status === 'refunding' && !(o.refund && RETRY_STATES.includes(o.refund.state))) {
          return bad(res, 409, '退款申请正在处理中，请耐心等待');
        }
        if (o.status === 'refunded' || (o.refund && o.refund.state === 'success')) return bad(res, 409, '该订单已退款完成');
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
        pushFlow(storage.db, o, { event: 'apply', operator: 'customer', note: reason });
        storage.save();
      } else if (action === 'refund' && admin) {
        // 商家处理退款：agree 同意并退款 / reject 拒绝 / sync 回查微信退款结果
        if (o.status === 'pending' || o.status === 'closed') return bad(res, 409, '未支付的订单无需退款');
        const b = await readB();
        // 线下退款「确认到账」允许重放（幂等，不重复记流水）；其它动作在已退款后一律拒绝
        const replayOffline = b.offline === true && b.confirmOffline === true;
        if (o.status === 'refunded' && !replayOffline) return bad(res, 409, '该订单已退款完成');
        const decision = ['agree', 'reject', 'sync'].includes(b.decision) ? b.decision : '';
        if (!decision) return bad(res, 400, '缺少退款处理动作');
        const saleType = afterSaleType(o.refund && o.refund.type);
        if (decision === 'sync') {
          if (!o.refund || !o.refund.outRefundNo) return bad(res, 409, '该订单没有退款申请');
          const q = await queryRefundResult(o, 'admin');
          if (q.error) return bad(res, q.error.includes('未配置') ? 503 : 502, q.error);
          return ok(res, viewOrder(o));
        }
        if (!replayOffline && (!o.refund || o.status !== 'refunding')) {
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
          o.refund.needsCheck = false;
          o.refund.updatedAt = fmtNow();
          o.status = o.refund.from || 'paid';
          pushFlow(storage.db, o, { event: 'reject', operator: 'admin', note: text(b.note, 200) || '' });
          storage.save();
          return ok(res, viewOrder(o));
        }
        if (o.refund.state === 'success' && !replayOffline) return bad(res, 409, '该订单已退款完成');
        if (text(b.address, 200)) o.refund.returnAddress = text(b.address, 200);
        // 退货退款 / 换货：同意后先等买家寄回，商家确认收货后再退款或寄出换货
        // 补寄：无需寄回，同意后直接等商家寄出
        // 仅退款：走下面的退款分支
        if (saleType !== 'refund') {
          o.refund.state = saleType === 'reship' ? 'received' : 'returning';
          o.refund.needsCheck = false;
          o.refund.updatedAt = fmtNow();
          if (saleType === 'reship') o.refund.receivedAt = o.refund.receivedAt || fmtNow();
          pushFlow(storage.db, o, { event: saleType === 'reship' ? 'agree' : 'agree', operator: 'admin', note: saleType === 'reship' ? '补寄已同意' : '等待买家寄回' });
          storage.save();
          return ok(res, viewOrder(o));
        }
        if (b.offline === true || o.mode !== 'v3') {
          // 线下退款走两段式：先登记凭证 → 真正转完钱后二次确认到账，避免「点一下就标已退款」
          const off = offlineRefund(storage.db, o, b, 'admin');
          storage.save();
          if (off.error) return bad(res, off.status || 400, off.error);
          const ov = viewOrder(o);
          if (off.pending) ov.warning = '已登记线下退款凭证，请在真正转出资金后再次点「确认到账」收口';
          return ok(res, ov);
        }
        if (!realReady() || typeof payment.refund !== 'function') return bad(res, 503, '微信退款未配置，请改用线下退款');
        let result;
        try {
          result = await payment.refund({
            out_trade_no: o.id, out_refund_no: o.refund.outRefundNo,
            totalYuan: yuanOf(o.total), refundYuan: Number(o.refund.amount) || yuanOf(o.total),
            reason: o.refund.reason
          });
        } catch (e) {
          // 调用异常不代表退款没发起（可能是超时/网关 5xx）：不 502、不置失败，
          // 而是落到「处理中 + 待核实」，随后立刻主动查单，避免商家重复退款。
          o.refund.state = 'processing';
          o.refund.needsCheck = true;
          o.refund.channel = 'wechat';
          o.refund.lastError = '退款接口异常：' + (e && e.message ? e.message : '网络异常');
          o.refund.updatedAt = fmtNow();
          pushFlow(storage.db, o, { event: 'uncertain', operator: 'admin', note: o.refund.lastError });
          storage.save();
          const q = await queryRefundResult(o, 'admin', '退款接口异常后自动查单');
          const ov = viewOrder(o);
          ov.warning = q.event === 'success'
            ? '退款接口异常，但查单确认退款已成功'
            : '微信退款接口异常（' + o.refund.lastError + '）。已标记待核实并自动查单，请稍后刷新或点「查询微信退款进度」，切勿直接到商户平台重复退款。';
          return ok(res, ov);
        }
        pushFlow(storage.db, o, { event: 'refund_request', operator: 'admin', note: '提交微信退款 ' + o.refund.outRefundNo });
        refundSettle(storage.db, o, result, { operator: 'admin', note: '提交微信退款' });
        storage.save();
        const ov1 = viewOrder(o);
        if (ov1.refund && ov1.refund.state === 'processing') {
          ov1.warning = '微信已受理退款，正在处理中（到账后会由回调或定时对账自动收口，也可点「查询微信退款进度」）';
        }
        return ok(res, ov1);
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
      } else if (action === 'confirm') {
        // 自提订单没有发货环节：已付款即可确认提货（买家或商家都能点）；快递订单仍只允许买家确认收货
        const pickupDone = o.delivery === 'pickup' && o.status === 'paid';
        const buyerDone = o.status === 'shipped' && !admin;
        if (!pickupDone && !buyerDone) return bad(res, 409, '仅待收货订单可确认收货');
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
      } else if (action === 'payquery') {
        // 后台主动查单补单：支付回调丢失时，订单会永远停在待付款，必须能手工具微信对账补回来
        if (!admin) return bad(res, 401, '需要商家登录');
        if (o.status === 'refunded') return bad(res, 409, '该订单已退款，不能再补单');
        if (o.status !== 'pending') return ok(res, viewOrder(o));
        if (mode !== 'real' || o.mode !== 'v3') return bad(res, 409, '该订单不是微信支付订单');
        if (!realReady() || typeof payment.transactionQuery !== 'function') return bad(res, 503, '微信支付未配置，无法查单');
        let tx;
        try { tx = await payment.transactionQuery(o.id); } catch { return bad(res, 502, '微信支付查单失败'); }
        const tradeState = String((tx && tx.trade_state) || '').toUpperCase();
        if (tradeState !== 'SUCCESS') {
          return ok(res, Object.assign(viewOrder(o), { tradeState: tradeState || 'UNKNOWN', warning: '微信侧未支付成功（' + (tradeState || '未知') + '），订单保持待付款' }));
        }
        if (Number(tx.amount && tx.amount.total) !== Math.round(o.total * 100) || (tx.amount && tx.amount.currency && tx.amount.currency !== 'CNY')) {
          return bad(res, 409, '查单金额与订单不一致，请人工核对');
        }
        if (!safeKey(tx.transaction_id)) return bad(res, 409, '查单结果缺少交易号，请人工核对');
        o.status = 'paid'; o.paidAt = fmtNow(); o.transactionId = String(tx.transaction_id);
        if (!o.paymentStartedAt) o.paymentStartedAt = o.paidAt;
        pushFlow(storage.db, o, { event: 'paid', operator: 'admin', note: '查单补单 ' + o.transactionId });
        storage.save();
        return ok(res, viewOrder(o));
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
            r.state = 'cancelled'; r.cancelledAt = fmtNow(); r.updatedAt = r.cancelledAt;
            o.status = r.from || 'paid';
            pushFlow(storage.db, o, { event: 'cancel', operator: 'customer', note: '买家取消售后' });
            storage.save();
          } else if (act === 'return') {
            if (!RETURN_TYPES.includes(saleType)) return bad(res, 409, '该售后类型无需寄回商品');
            if (r.state !== 'returning') return bad(res, 409, '商家同意后才能填写寄回单号');
            const no = text(b.no, 60);
            if (!no) return bad(res, 400, '请填写寄回快递单号');
            r.returnCompany = text(b.company, 40); r.returnNo = no; r.returnAt = fmtNow();
            r.state = 'received'; r.receivedAt = r.returnAt; r.updatedAt = r.returnAt;
            pushFlow(storage.db, o, { event: 'return', operator: 'customer', note: '寄回单号 ' + no });
            storage.save();
          } else return bad(res, 400, '缺少售后处理动作');
        } else if (act === 'receive') {
          if (r.state !== 'returning') return bad(res, 409, '仅待寄回的售后单可确认收货');
          r.state = 'received'; r.receivedAt = fmtNow(); r.updatedAt = r.receivedAt;
          pushFlow(storage.db, o, { event: 'receive', operator: 'admin', note: '确认收到退回商品' });
          storage.save();
        } else if (act === 'ship') {
          if (!['exchange', 'reship'].includes(saleType)) return bad(res, 409, '该售后类型无需寄出商品');
          if (saleType === 'exchange' && r.state !== 'received') return bad(res, 409, '请先确认收到退回商品');
          const no = text(b.no, 60);
          if (!no) return bad(res, 400, '请填写快递单号');
          r.exchangeCompany = text(b.company, 40); r.exchangeNo = no; r.shippedAt = fmtNow();
          completeAfterSale(o, null, r.from || 'done');
          pushFlow(storage.db, o, { event: 'ship', operator: 'admin', note: '寄出单号 ' + no });
          storage.save();
        } else if (act === 'refund') {
          if (!MONEY_TYPES.includes(saleType)) return bad(res, 409, '该售后类型不涉及退款');
          // 已完成退款时只允许「线下确认到账」重放（幂等，不重复记流水），其它一律拒绝
          const replayOffline = b.offline === true && b.confirmOffline === true;
          if ('success' === r.state && !replayOffline) return bad(res, 409, '该订单已退款完成');
          // 退货退款必须先收到货；但「二次确认线下到账」时状态已是 processing，放行
          const confirming = b && b.confirmOffline === true && r.offline && r.offline.voucher;
          if (saleType === 'return' && r.state !== 'received' && !confirming) return bad(res, 409, '请先确认收到退回的商品');
          r.decidedAt = fmtNow();
          if (text(b.note, 200)) r.note = text(b.note, 200);
          if (b.offline === true || o.mode !== 'v3') {
            const off = offlineRefund(storage.db, o, b, 'admin');
            storage.save();
            if (off.error) return bad(res, off.status || 400, off.error);
            if (off.pending) return ok(res, Object.assign(viewOrder(o), { warning: '已登记线下退款凭证，请在真正转出资金后再次点「确认到账」收口' }));
          } else {
            if (!realReady() || typeof payment.refund !== 'function') return bad(res, 503, '微信退款未配置，请改用线下退款');
            let result;
            try {
              result = await payment.refund({
                out_trade_no: o.id, out_refund_no: r.outRefundNo,
                totalYuan: yuanOf(o.total), refundYuan: Number(r.amount) || yuanOf(o.total),
                reason: r.reason
              });
            } catch (e) {
              r.state = 'processing';
              r.needsCheck = true;
              r.channel = 'wechat';
              r.lastError = '退款接口异常：' + (e && e.message ? e.message : '网络异常');
              r.updatedAt = fmtNow();
              pushFlow(storage.db, o, { event: 'uncertain', operator: 'admin', note: r.lastError });
              storage.save();
              const q = await queryRefundResult(o, 'admin', '退款接口异常后自动查单');
              const ov = viewOrder(o);
              ov.warning = q.event === 'success'
                ? '退款接口异常，但查单确认退款已成功'
                : '微信退款接口异常（' + r.lastError + '）。已标记待核实并自动查单，请稍后刷新或点「查询微信退款进度」，切勿直接到商户平台重复退款。';
              return ok(res, ov);
            }
            pushFlow(storage.db, o, { event: 'refund_request', operator: 'admin', note: '提交微信退款 ' + r.outRefundNo });
            refundSettle(storage.db, o, result, { operator: 'admin', note: '提交微信退款' });
            storage.save();
            const ov = viewOrder(o);
            if (ov.refund && ov.refund.state === 'processing') {
              ov.warning = '微信已受理退款，正在处理中（到账后会由回调或定时对账自动收口，也可点「查询微信退款进度」）';
            }
            return ok(res, ov);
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
        detail: a.detail || '', text: a.text || '', tag: a.tag || '', def: a.def === true,
        lat: Number(a.lat) || 0, lng: Number(a.lng) || 0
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

    /* ---------------- 我的资料（昵称 / 头像） ---------------- */
    // 只接受用户自己主动填写的昵称与自选头像，不读取微信头像昵称
    if (p === '/api/my/profile' && !adminApi) {
      const me = auth.customer(req);
      if (!me) return bad(res, 401, '需要小程序登录');
      const current = storage.db;
      if (method === 'GET') return ok(res, profileView(current, me.owner));
      if (method === 'POST') {
        const b = await readBody(req);
        const hasNickname = Object.prototype.hasOwnProperty.call(b, 'nickname');
        const hasAvatar = Object.prototype.hasOwnProperty.call(b, 'avatar');
        if (!hasNickname && !hasAvatar) return bad(res, 400, '没有需要更新的资料');
        const patch = {};
        if (hasNickname) {
          if (typeof b.nickname !== 'string') return bad(res, 400, '昵称格式不正确');
          const nickname = cleanNickname(b.nickname);
          if (b.nickname.trim() && !nickname) return bad(res, 400, '昵称不能只包含特殊字符');
          if (nickname.length < 1 && b.nickname.trim()) return bad(res, 400, '昵称不能只包含特殊字符');
          patch.nickname = nickname;
        }
        if (hasAvatar) {
          if (typeof b.avatar !== 'string') return bad(res, 400, '头像格式不正确');
          if (b.avatar === '') patch.avatar = '';
          else {
            const avatar = avatarPath(b.avatar);
            if (!avatar) return bad(res, 400, '头像必须是已上传的图片');
            patch.avatar = avatar;
          }
        }
        let c = customerRecord(current, me.owner);
        if (!c) {
          c = { owner: me.owner, nickname: '', avatar: '', createdAt: fmtNow(), updatedAt: '' };
          current.customers.push(c);
        }
        if (patch.nickname !== undefined) c.nickname = patch.nickname;
        if (patch.avatar !== undefined) c.avatar = patch.avatar;
        c.updatedAt = fmtNow();
        storage.save();
        return ok(res, profileView(current, me.owner));
      }
      return bad(res, 404, '接口不存在');
    }

    /* ---------------- 后台：资金对账（退款流水） ---------------- */
    if (p === '/api/refund-flows' && method === 'GET') {
      const current = storage.db;
      const state = q.get('state') || '';
      const channel = q.get('channel') || '';
      const from = fmtTime(q.get('from'));
      const to = fmtTime(q.get('to'));
      const keyword = text(q.get('kw'), 40);
      const page = Math.max(1, Number(q.get('page')) || 1);
      const size = Math.min(500, Math.max(1, Number(q.get('size')) || 100));
      const all = (Array.isArray(current.refundFlows) ? current.refundFlows : []).filter(f =>
        (!state || f.event === state || f.state === state) &&
        (!channel || f.channel === channel) &&
        (!from || String(f.at || '') >= from) &&
        (!to || String(f.at || '') <= to + ' 23:59:59') &&
        (!keyword || String(f.orderId || '').includes(keyword) || String(f.outRefundNo || '').includes(keyword) || String(f.note || '').includes(keyword))
      );
      const sum = { total: 0, success: 0, pending: 0, abnormal: 0, offline: 0 };
      for (const f of all) {
        const amt = Number(f.amount) || 0;
        sum.total += amt;
        if (f.event === 'success' || f.event === 'offline_confirm') { sum.success += amt; if (f.channel === 'offline') sum.offline += amt; }
        else if (f.event === 'abnormal' || f.event === 'uncertain') sum.abnormal += amt;
        else if (f.event === 'processing' || f.event === 'offline_apply' || f.event === 'refund_request') sum.pending += amt;
      }
      return ok(res, {
        list: all.slice((page - 1) * size, page * size).map(f => Object.assign({}, f, { eventText: FLOW_EVENT_TEXT[f.event] || f.event })),
        total: all.length, page, size, sum,
        needsCheck: current.orders.filter(o => o.refund && o.refund.needsCheck === true).length
      });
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
      // 上传：商家后台上传商品/站点图片；小程序登录用户可上传自己的头像（同一接口，同样限 2MB 图片）
      const uploadByCustomer = p === '/api/upload' && !adminApi && method === 'POST' && !!auth.customer(req);
      if (!adminApi && !uploadByCustomer && !guardAdmin(req, res)) return;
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
        // 重量留空 = 跟随「默认单件重量」；填写时按 kg 校验，最多三位小数
        const weightIn = b.weight === '' || b.weight == null ? '' : weightKg(b.weight);
        // 规格（型号）：传了 specs 就以它为准（每个型号自带价格/库存/重量），一项都没填等于不分规格
        const specsIn = Array.isArray(b.specs) ? b.specs.filter(s => s && text(s.name, 40)).slice(0, SPEC_MAX) : [];
        const specs = specsIn.length ? specList(specsIn) : [];
        if (specsIn.length && specs.length !== specsIn.length) return bad(res, 400, '规格字段无效');
        if (!name || !current.cats.some(c => c.key === b.cat) || old === null || weightIn === null || (b.id && !safeKey(b.id))) return bad(res, 400, '商品字段无效');
        // 不分规格时必须填商品价格；有规格时价格取最低规格价，商品级价格只作为兜底
        if (!specs.length && price === null) return bad(res, 400, '商品字段无效');
        const specPriceMin = specs.length ? specs.reduce((min, s) => Math.min(min, Math.round(s.price * 100)), Infinity) : null;
        // 商品实物图：image 是主图，imageList 是全部图片（主图在前、去重、最多 12 张）
        const imageList = [];
        [canonicalImage(b.image)].concat(Array.isArray(b.imageList) ? b.imageList.slice(0, 12) : []).forEach(v => {
          const u = canonicalImage(v);
          if (u && imageList.indexOf(u) < 0 && imageList.length < 12) imageList.push(u);
        });
        const norm = { name, cat: b.cat, price: specs.length ? specPriceMin / 100 : price / 100,
          stock: specs.length ? specs.reduce((s, x) => s + (Number(x.stock) || 0), 0) : nonnegativeInt(b.stock),
          specs, old: old === '' ? '' : old / 100, sales: nonnegativeInt(b.sales),
          tags: Array.isArray(b.tags) ? b.tags.slice(0, 20).map(t => text(t, 32)).filter(Boolean) : [], desc: text(b.desc, 8000),
          image: imageList[0] || '', imageList, on: b.on !== false, hot: b.hot === true, em: text(b.em, 12) || '📦', bg: color(b.bg, '#F2F4F7'),
          weight: weightIn === '' ? '' : weightIn };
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
  /* 定时对账：微信回调可能丢失，靠回调兜底一定会漏单。这里周期性做两件事：
   *   1) 退款单处于 processing/abnormal 且超过 30 秒未更新 → 主动 refundQuery 收口；
   *   2) 订单 pending 且已发起支付超过 2 分钟 → transactionQuery 补单（钱已到、单没转）。
   * 用 unref() 让定时器不阻止进程退出；定时器里的异常绝不能让服务崩。 */
  const RECONCILE_MS = Math.max(10000, Number(env.RECONCILE_MS) || 60000);
  let reconciling = false;
  async function reconcileOnce() {
    if (reconciling) return;
    reconciling = true;
    try {
      const now = Date.now();
      const stale = ms => { const t = Date.parse(String(ms || '').replace(' ', 'T')); return !t || now - t > 30000; };
      for (const o of storage.db.orders.slice()) {
        const r = o.refund;
        if (!r || !r.outRefundNo) continue;
        if (!['processing', 'abnormal'].includes(r.state)) continue;
        if (!stale(r.updatedAt || r.appliedAt)) continue;
        if (mode !== 'real' || o.mode !== 'v3' || !realReady() || typeof payment.refundQuery !== 'function') continue;
        await queryRefundResult(o, 'system', '定时对账');
      }
      for (const o of storage.db.orders.slice()) {
        if (o.status !== 'pending' || o.mode !== 'v3' || !o.paymentStartedAt) continue;
        const started = Date.parse(String(o.paymentStartedAt).replace(' ', 'T'));
        if (!started || now - started < 120000) continue;
        if (mode !== 'real' || !realReady() || typeof payment.transactionQuery !== 'function') continue;
        let tx;
        try { tx = await payment.transactionQuery(o.id); } catch { continue; }
        if (String((tx && tx.trade_state) || '').toUpperCase() !== 'SUCCESS') continue;
        if (!safeKey(tx.transaction_id) || Number(tx.amount && tx.amount.total) !== Math.round(o.total * 100)) continue;
        o.status = 'paid'; o.paidAt = fmtNow(); o.transactionId = String(tx.transaction_id);
        pushFlow(storage.db, o, { event: 'paid', operator: 'system', note: '定时查单补单' });
        storage.save();
      }
    } catch (e) {
      console.error('[WuJin] Reconcile failed:', e.code || e.name);
    } finally {
      reconciling = false;
    }
  }
  if (env.RECONCILE !== '0') {
    const timer = setInterval(() => { reconcileOnce().catch(() => {}); }, RECONCILE_MS);
    if (timer.unref) timer.unref();
    const kick = setTimeout(() => { reconcileOnce().catch(() => {}); }, 15000);
    if (kick.unref) kick.unref();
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
