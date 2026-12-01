// API 层：useMock=true 走本地离线数据；false 走服务端（含微信支付 v3）
const config = require('./config');
const mock = require('./mock');

const STATUS_TEXT = {
  pending: '待付款', paid: '待发货', shipped: '待收货', done: '已完成',
  refunding: '退款中', refunded: '已退款', closed: '已取消'
};

/* 退款原因（与后台处理口径一致，提交时必选其一） */
const REFUND_REASONS = ['商品与描述不符', '少件/漏发', '商品破损', '尺寸/型号拍错', '不想要了', '其他原因'];

/* 售后类型：refund 仅退款 / return 退货退款 / exchange 换货 / reship 补寄 */
const AFTER_SALE_TYPES = [
  { key: 'refund', name: '仅退款', tip: '未收到货或不需退回商品，退款原路返回' },
  { key: 'return', name: '退货退款', tip: '需要先把商品寄回，商家收到后退款' },
  { key: 'exchange', name: '换货', tip: '需要先把商品寄回，商家收到后重新发货' },
  { key: 'reship', name: '补寄', tip: '少件或漏发，商家补发缺少的商品' }
];

/* 售后单状态文案（服务端 refundView.stateText 同口径） */
const AFTER_SALE_STATE_TEXT = {
  applied: '待商家处理', returning: '待买家寄回', received: '待商家处理',
  processing: '退款处理中', abnormal: '退款结果待核实', success: '售后完成', rejected: '商家已拒绝',
  failed: '退款失败', cancelled: '售后已取消'
};

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// 单次请求的超时时间（毫秒）。没有它时，断网或弱网下 wx.request 可能长时间不回调，
// 页面就永远停在 loading 或空白态，用户看不到任何错误提示。
const REQUEST_TIMEOUT = 15000;

function request(path, data, method, token) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: config.apiBase + path,
      data: data || {},
      method: method || 'GET',
      timeout: REQUEST_TIMEOUT,
      header: Object.assign({ 'content-type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data && res.data.ok !== false) {
          resolve(res.data.data !== undefined ? res.data.data : res.data);
        } else {
          const error = new Error((res.data && res.data.error) || ('请求失败 ' + res.statusCode));
          error.statusCode = res.statusCode;
          reject(error);
        }
      },
      fail(err) {
        // 传输层失败（断网、DNS 失败、超时、证书问题）：标记 network，便于页面区分「没网」和「服务端报错」
        const error = new Error(networkErrorText(err));
        error.network = true;
        error.errMsg = (err && err.errMsg) || '';
        reject(error);
      }
    });
  });
}

// 把 wx.request 的 errMsg 翻译成用户能看懂的一句话
function networkErrorText(err) {
  const msg = (err && err.errMsg) || '';
  if (/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION/i.test(msg)) return '网络未连接，请检查网络后重试';
  if (/timeout/i.test(msg)) return '网络较慢，请求超时了，请重试';
  return msg || '网络异常，请稍后重试';
}

let session = null;
let loginPromise = null;

function getSession() {
  if (session && session.expiresAt > Date.now()) return Promise.resolve(session.token);
  if (!loginPromise) {
    loginPromise = new Promise((resolve, reject) => {
      wx.login({
        success: res => res.code ? resolve(res.code) : reject(new Error('微信登录未返回凭证')),
        fail: () => reject(new Error('微信登录失败'))
      });
    }).then(code => request('/api/auth/login', { code }, 'POST')).then(data => {
      session = { token: data.token, expiresAt: Date.now() + (data.expiresIn - 30) * 1000 };
      return session.token;
    }).finally(() => { loginPromise = null; });
  }
  return loginPromise;
}

function customerRequest(path, data, method) {
  return getSession().then(token => request(path, data, method, token).catch(err => {
    if (err.statusCode !== 401) throw err;
    if (session && session.token === token) session = null;
    return getSession().then(nextToken => request(path, data, method, nextToken));
  }));
}

// 商品图补全：image 是主图、imageList 是全部图片，统一把 /uploads/ 相对路径补成可访问地址，
// 并生成 images（主图在前、去重）供详情页轮播/预览使用。无图片时保持空数组。
function withImage(item) {
  if (!item) return item;
  const out = [];
  [item.image].concat(Array.isArray(item.imageList) ? item.imageList : []).forEach(v => {
    const u = imageUrl(v);
    if (u && out.indexOf(u) < 0) out.push(u);
  });
  const patch = { images: out };
  if (out.length) {
    patch.image = out[0];
    patch.imageList = out;
  }
  return Object.assign({}, item, patch);
}

function withOrderImages(order) {
  return Object.assign({}, order, { items: (order.items || []).map(withImage) });
}

// 服务端返回 /uploads/ 相对路径，展示前统一补成可访问地址（评价图等）
function imageUrl(v) {
  if (typeof v !== 'string' || !v) return '';
  return v.indexOf('/uploads/') === 0 ? config.apiBase + v : v;
}

/* ---------- 商品与分类 ---------- */
// 判断一个错误是不是「网络没通」而非业务失败，页面据此区分「重试」和「报错」
function isNetworkError(err) { return !!(err && err.network); }

function getCategories() {
  if (config.useMock) return Promise.resolve(mock.categories);
  return request('/api/categories');
}

function getGoods(filter) {
  filter = filter || {};
  if (config.useMock) {
    let list = mock.goods.slice();
    if (filter.cat) list = list.filter(g => g.cat === filter.cat);
    if (filter.hot) list = list.filter(g => g.hot);
    if (filter.kw) {
      const kw = String(filter.kw).trim().toLowerCase();
      list = list.filter(g => g.name.toLowerCase().indexOf(kw) >= 0 || g.id.toLowerCase().indexOf(kw) >= 0);
    }
    if (filter.ids) list = filter.ids.map(id => mock.goods.find(g => g.id === id)).filter(Boolean);
    return Promise.resolve(list);
  }
  const q = [];
  q.push('on=1');
  if (filter.kw) q.push('kw=' + encodeURIComponent(filter.kw));
  if (filter.cat) q.push('cat=' + encodeURIComponent(filter.cat));
  if (filter.hot) q.push('hot=1');
  if (filter.ids) q.push('ids=' + filter.ids.join(','));
  return request('/api/goods?' + q.join('&')).then(list => list.map(withImage));
}

// opts.auth=true 时带 token 请求（才会返回 favorited）；token 不可用时退回匿名请求
function getGoodsById(id, opts) {
  if (config.useMock) {
    const g = mock.goods.find(x => x.id === id);
    return g ? Promise.resolve(g) : Promise.reject(new Error('商品不存在'));
  }
  const path = '/api/goods/' + encodeURIComponent(id);
  if (opts && opts.auth) return customerRequest(path).then(withImage).catch(() => request(path).then(withImage));
  return request(path).then(withImage);
}

/* ---------- 订单 ---------- */
function localOrders() {
  const list = wx.getStorageSync('orders');
  if (Array.isArray(list)) return list;
  wx.setStorageSync('orders', mock.seedOrders.slice());
  return mock.seedOrders.slice();
}
function saveLocalOrders(list) { wx.setStorageSync('orders', list); }

function createOrder(payload) {
  if (config.useMock) {
    const orders = localOrders();
    const id = 'WJ' + new Date().toISOString().slice(0, 10).replace(/-/g, '') +
      String(Date.now()).slice(-6);
    const order = {
      id, status: 'pending',
      createdAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      items: payload.items, fee: payload.fee, total: payload.total,
      address: payload.address, customerId: 'local',
      delivery: payload.delivery === 'pickup' ? 'pickup' : 'express'
    };
    orders.unshift(order);
    saveLocalOrders(orders);
    return Promise.resolve(order);
  }
  const body = {
    items: payload.items.map(({ id, count }) => ({ id, count })),
    address: payload.address,
    remark: payload.remark
  };
  // 配送方式：pickup=到店自提（服务端整单免运费），express=快递
  if (payload.delivery === 'pickup') body.delivery = 'pickup';
  // 可选：手填配送公里数（按公里计费且收货地址没有经纬度时使用，服务端会复核范围 0–500）
  if (payload.distanceKm > 0) body.distanceKm = payload.distanceKm;
  // 可选：使用哪张用户券（userCoupons.id），服务端校验归属/未使用/未过期/门槛
  if (payload.couponId) body.couponId = payload.couponId;
  return customerRequest('/api/orders', body, 'POST').then(withOrderImages);
}

function getOrders() {
  if (config.useMock) return Promise.resolve(localOrders());
  return customerRequest('/api/orders').then(list => list.map(withOrderImages));
}

function getMyOrder(id) {
  if (config.useMock) {
    const o = localOrders().find(x => x.id === id);
    return o ? Promise.resolve(o) : Promise.reject(new Error('订单不存在'));
  }
  return customerRequest('/api/orders/' + encodeURIComponent(id)).then(withOrderImages);
}

function cancelOrder(id) {
  if (config.useMock) {
    const orders = localOrders();
    const o = orders.find(x => x.id === id);
    if (o) { o.status = 'closed'; saveLocalOrders(orders); }
    return Promise.resolve(o);
  }
  return customerRequest('/api/orders/' + encodeURIComponent(id) + '/cancel', {}, 'POST');
}

function confirmOrder(id) {
  if (config.useMock) {
    const orders = localOrders();
    const o = orders.find(x => x.id === id);
    if (o) { o.status = 'done'; saveLocalOrders(orders); }
    return Promise.resolve(o);
  }
  return customerRequest('/api/orders/' + encodeURIComponent(id) + '/confirm', {}, 'POST');
}

/**
 * 支付（完整生命周期，供 checkout/pay-result 使用）：
 * - 本地 mock：延时后直接标记已支付
 * - 服务端 mock（MOCK_PAY=1）：服务端模拟回调后标记已支付
 * - 服务端真实：服务端 v3 JSAPI 下单 → 返回 wx.requestPayment 参数 → 微信支付 → 支付回调验签后标记已支付
 * resolve({ mode: 'mock'|'real', order })；reject 表示支付失败/取消（err.cancelled=true 表示用户取消）
 * hooks.beforePay：调起微信收银台前执行，用于关闭 loading 遮罩
 */
function payOrder(order, hooks) {
  hooks = hooks || {};
  if (config.useMock) {
    return sleep(config.mockPayDelay).then(() => {
      const orders = localOrders();
      const o = orders.find(x => x.id === order.id);
      if (o) { o.status = 'paid'; o.paidAt = new Date().toLocaleString('zh-CN', { hour12: false }); saveLocalOrders(orders); }
      return { mode: 'mock', order: o || order };
    });
  }
  const path = '/api/orders/' + encodeURIComponent(order.id);
  return customerRequest(path + '/pay', {}, 'POST')
    .then(res => {
      if (res.mode === 'mock') {
        return sleep(config.mockPayDelay).then(() => customerRequest(path + '/mock-notify', {}, 'POST'))
          .then(() => getMyOrder(order.id)).then(updated => ({ mode: 'mock', order: updated }));
      }
      const params = res.params || {};
      if (!params.paySign || !params.package) return Promise.reject(new Error('微信支付参数缺失'));
      return new Promise((resolve, reject) => {
        if (typeof hooks.beforePay === 'function') hooks.beforePay();
        wx.requestPayment({
          timeStamp: String(params.timeStamp || ''),
          nonceStr: params.nonceStr,
          package: params.package,
          signType: params.signType || 'RSA',
          paySign: params.paySign,
          success: () => resolve({ mode: 'real', order: res.order || order }),
          fail: err => {
            const msg = (err && err.errMsg) || '';
            const error = new Error(/cancel/i.test(msg) ? '已取消支付' : '支付未完成');
            error.cancelled = /cancel/i.test(msg);
            reject(error);
          }
        });
      });
    });
}

/* 微信支付回调为异步通知：支付完成后轮询订单，直到服务端确认已支付 */
function waitForPaid(id, tries, interval) {
  let left = typeof tries === 'number' && tries > 0 ? tries : 6;
  const step = typeof interval === 'number' && interval > 0 ? interval : 1500;
  const tick = () => getMyOrder(id).then(order => {
    if (['paid', 'shipped', 'done'].includes(order.status) || left <= 1) return order;
    left -= 1;
    return sleep(step).then(tick);
  });
  return tick();
}

function getPayMode() {
  if (config.useMock) return Promise.resolve('mock');
  return request('/api/ping').then(data => data.mode, () => 'unknown');
}

/* 提醒发货（仅待发货订单；10 分钟内重复提醒服务端返回 429） */
function remindShip(id) {
  if (config.useMock) {
    const orders = localOrders();
    const o = orders.find(x => x.id === id);
    const now = new Date();
    if (o) {
      o.remindAt = now.toISOString().slice(0, 19).replace('T', ' ');
      o.remindCount = (o.remindCount || 0) + 1;
      saveLocalOrders(orders);
    }
    return Promise.resolve({ remindAt: o ? o.remindAt : '', remindCount: o ? o.remindCount : 1 });
  }
  return customerRequest('/api/orders/' + encodeURIComponent(id) + '/remind', {}, 'POST');
}

/* 物流轨迹（未发货时服务端 404） */
function getLogistics(id) {
  if (config.useMock) return Promise.resolve({ company: '', no: '', traces: [], updatedAt: '' });
  return customerRequest('/api/orders/' + encodeURIComponent(id) + '/logistics')
    .then(data => Object.assign({ company: '', no: '', traces: [], updatedAt: '' }, data || {}));
}

/* 相对路径化：上传拿到的是绝对地址，回传时还原成 /uploads/ 相对路径（服务端两种都认） */
function toRelativeImage(v) {
  const s = typeof v === 'string' ? v : '';
  const base = config.apiBase + '/uploads/';
  return s.indexOf(base) === 0 ? s.slice(config.apiBase.length) : s;
}

const afterSaleTypeName = key => {
  const hit = AFTER_SALE_TYPES.find(t => t.key === key);
  return hit ? hit.name : '仅退款';
};

/* 申请售后（整单全额）：待发货 / 待收货 / 确认收货 7 天内可提交
 * payload = { type, reason, note, images }，type 缺省 refund（仅退款）
 */
function applyAfterSale(id, payload) {
  const body = payload || {};
  const type = body.type || 'refund';
  const reason = String(body.reason || '').trim().slice(0, 60);
  const note = String(body.note || '').trim().slice(0, 200);
  const images = (Array.isArray(body.images) ? body.images : []).slice(0, 6).map(toRelativeImage).filter(Boolean);
  if (!AFTER_SALE_TYPES.some(t => t.key === type)) return Promise.reject(new Error('请选择售后类型'));
  if (!reason) return Promise.reject(new Error('请选择退款原因'));
  const moneyType = type === 'refund' || type === 'return';
  if (config.useMock) {
    const orders = localOrders();
    const o = orders.find(x => x.id === id);
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    if (!o) return Promise.reject(new Error('订单不存在'));
    if (o.status === 'refunding') return Promise.reject(new Error('退款申请正在处理中'));
    if (o.status === 'refunded') return Promise.reject(new Error('该订单已退款完成'));
    o.refundCount = (o.refundCount || 0) + 1;
    o.refund = {
      type, typeText: afterSaleTypeName(type), returnNeeded: type === 'return' || type === 'exchange',
      state: 'applied', stateText: AFTER_SALE_STATE_TEXT.applied,
      outRefundNo: o.id + 'R' + o.refundCount, from: o.status,
      amount: moneyType ? o.total : 0, reason, note, images, appliedAt: now, channel: 'wechat'
    };
    o.status = 'refunding';
    saveLocalOrders(orders);
    return Promise.resolve(o);
  }
  return customerRequest('/api/orders/' + encodeURIComponent(id) + '/refund', { type, reason, note, images }, 'POST');
}

/* 兼容旧调用：applyRefund(id, { reason, note, images }) === 申请「仅退款」 */
function applyRefund(id, payload) {
  return applyAfterSale(id, Object.assign({ type: 'refund' }, payload || {}));
}

/* 售后单后续动作：买家 cancel 取消 / return 填写寄回单号 */
function afterSaleAction(id, action, data) {
  const body = Object.assign({ action }, data || {});
  if (config.useMock) {
    const orders = localOrders();
    const o = orders.find(x => x.id === id);
    if (!o || !o.refund) return Promise.reject(new Error('该订单没有售后申请'));
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    if (action === 'cancel') {
      o.refund.state = 'cancelled';
      o.refund.stateText = AFTER_SALE_STATE_TEXT.cancelled;
      o.status = o.refund.from || 'paid';
    } else if (action === 'return') {
      o.refund.returnCompany = String(body.company || '');
      o.refund.returnNo = String(body.no || '');
      o.refund.returnAt = now;
      o.refund.state = 'received';
      o.refund.stateText = AFTER_SALE_STATE_TEXT.received;
    }
    saveLocalOrders(orders);
    return Promise.resolve(o);
  }
  return customerRequest('/api/orders/' + encodeURIComponent(id) + '/aftersale', body, 'POST');
}

/* 我的售后记录（按申请时间倒序，最多 100 条） */
function listAfterSales(state) {
  if (config.useMock) {
    const rows = localOrders().filter(o => o.refund).map(o => Object.assign({
      orderId: o.id, orderStatus: o.status, total: o.total,
      itemTitle: (o.items && o.items[0] && o.items[0].name) || '',
      itemThumb: (o.items && o.items[0] && o.items[0].image) || '',
      itemCount: (o.items || []).reduce((s, it) => s + (Number(it.count) || 0), 0)
    }, o.refund));
    return Promise.resolve(rows);
  }
  const q = state ? '?state=' + encodeURIComponent(state) : '';
  return customerRequest('/api/my/after-sales' + q).then(list => (list || []).map(r => Object.assign({}, r, {
    itemThumb: imageUrl(r.itemThumb),
    images: (r.images || []).map(imageUrl).filter(Boolean)
  })));
}

/* ---------- 收货地址（服务端地址簿，默认地址排最前） ---------- */
function addressPayload(addr) {
  addr = addr || {};
  const region = Array.isArray(addr.region) ? addr.region.filter(x => typeof x === 'string' && x) : [];
  return {
    name: String(addr.name || '').trim().slice(0, 40),
    phone: String(addr.phone || '').trim(),
    region,
    detail: String(addr.detail || '').trim().slice(0, 200),
    tag: String(addr.tag || '').trim().slice(0, 8),
    def: addr.def === true
  };
}

function sortByDef(list) {
  return (list || []).slice().sort((a, b) => (b && b.def ? 1 : 0) - (a && a.def ? 1 : 0));
}

function listAddresses() {
  if (config.useMock) {
    const list = wx.getStorageSync('addresses');
    return Promise.resolve(sortByDef(Array.isArray(list) ? list : []));
  }
  return customerRequest('/api/addresses').then(list => sortByDef(list || []));
}

function saveAddress(addr) {
  const body = addressPayload(addr);
  if (config.useMock) {
    const list = wx.getStorageSync('addresses');
    const arr = Array.isArray(list) ? list : [];
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    let target = addr && addr.id ? arr.find(a => a.id === addr.id) : null;
    if (body.def) arr.forEach(a => { a.def = false; });
    if (target) {
      Object.assign(target, body, { updatedAt: now });
    } else {
      target = Object.assign({ id: 'addr' + Date.now(), createdAt: now, updatedAt: now }, body);
      arr.unshift(target);
    }
    if (arr.length && !arr.some(a => a.def)) arr[0].def = true;
    wx.setStorageSync('addresses', arr);
    return Promise.resolve(target);
  }
  if (addr && addr.id) return customerRequest('/api/addresses/' + encodeURIComponent(addr.id), body, 'POST');
  return customerRequest('/api/addresses', body, 'POST');
}

function removeAddress(id) {
  if (config.useMock) {
    const list = wx.getStorageSync('addresses');
    const arr = (Array.isArray(list) ? list : []).filter(a => a.id !== id);
    if (arr.length && !arr.some(a => a.def)) arr[0].def = true;
    wx.setStorageSync('addresses', arr);
    return Promise.resolve({ ok: true });
  }
  return customerRequest('/api/addresses/' + encodeURIComponent(id), {}, 'DELETE');
}

function setDefaultAddress(id) {
  if (config.useMock) {
    const list = wx.getStorageSync('addresses');
    const arr = (Array.isArray(list) ? list : []).map(a => Object.assign({}, a, { def: a.id === id }));
    wx.setStorageSync('addresses', arr);
    return Promise.resolve({ ok: true });
  }
  return customerRequest('/api/addresses/' + encodeURIComponent(id) + '/default', {}, 'POST');
}

/* ---------- 收藏 ---------- */
function listFavorites() {
  if (config.useMock) return Promise.resolve([]);
  return customerRequest('/api/favorites').then(list => (list || []).map(f => Object.assign({}, f, {
    goods: f.goods ? withImage(f.goods) : null
  })));
}

function addFavorite(goodsId) {
  if (config.useMock) return Promise.resolve({ favorited: true });
  return customerRequest('/api/favorites/' + encodeURIComponent(goodsId), {}, 'POST');
}

function removeFavorite(goodsId) {
  if (config.useMock) return Promise.resolve({ favorited: false });
  return customerRequest('/api/favorites/' + encodeURIComponent(goodsId), {}, 'DELETE');
}

/* ---------- 商品评价 ---------- */
function getGoodsReviews(goodsId, page, size) {
  const p = page || 1;
  const s = size || 10;
  if (config.useMock) return Promise.resolve({ list: [], total: 0, page: p, size: s, avgRating: 0 });
  const q = '/api/goods/' + encodeURIComponent(goodsId) + '/reviews?page=' + p + '&size=' + s;
  return customerRequest(q).then(data => {
    const d = data || {};
    return {
      list: (d.list || []).map(r => Object.assign({}, r, {
        images: (r.images || []).map(imageUrl).filter(Boolean)
      })),
      total: d.total || 0,
      page: d.page || p,
      size: d.size || s,
      avgRating: d.avgRating || 0
    };
  });
}

function submitReview(orderId, review) {
  review = review || {};
  // 上传后拿到的是绝对地址，回传时还原成 /uploads/ 相对路径（服务端 canonicalImage 兼容两者）
  const images = (Array.isArray(review.images) ? review.images : []).slice(0, 6).map(v => {
    const s = typeof v === 'string' ? v : '';
    const base = config.apiBase + '/uploads/';
    return s.indexOf(base) === 0 ? s.slice(config.apiBase.length) : s;
  }).filter(Boolean);
  const body = {
    rating: Math.max(0, Math.min(5, Number(review.rating) || 0)),
    content: String(review.content || '').slice(0, 500),
    images,
    anonymous: review.anonymous === true
  };
  if (config.useMock) return Promise.resolve({ review: body });
  return customerRequest('/api/orders/' + encodeURIComponent(orderId) + '/review', body, 'POST');
}

/* ---------- 优惠券 ---------- */
function listCoupons() {
  if (config.useMock) return Promise.resolve([]);
  return customerRequest('/api/coupons').then(data => (data && data.list) || []);
}

function claimCoupon(id) {
  if (config.useMock) return Promise.reject(new Error('离线模式下暂不能领取优惠券'));
  return customerRequest('/api/coupons/' + encodeURIComponent(id) + '/claim', {}, 'POST');
}

function listMyCoupons(status) {
  if (config.useMock) return Promise.resolve([]);
  const q = status ? '?status=' + encodeURIComponent(status) : '';
  return customerRequest('/api/my/coupons' + q).then(list => list || []);
}

/* ---------- 图片上传（评价图等） ---------- */
const MAX_UPLOAD = 2 * 1024 * 1024;

function compressIfNeeded(filePath, size) {
  if (!size || size <= MAX_UPLOAD) return Promise.resolve(filePath);
  return new Promise(resolve => {
    wx.compressImage({
      src: filePath,
      quality: 60,
      success: res => resolve(res.tempFilePath || filePath),
      fail: () => resolve(filePath)
    });
  });
}

function readBase64(filePath) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      encoding: 'base64',
      success: res => resolve(res.data),
      fail: err => reject(new Error((err && err.errMsg) || '读取图片失败'))
    });
  });
}

// 按文件头判断真实图片类型（服务端会校验字节与扩展名一致，不能只看后缀）
function sniffType(base64, filePath) {
  if (base64.indexOf('iVBORw0KGgo') === 0) return { type: 'png', ext: 'png' };
  if (base64.indexOf('/9j/') === 0) return { type: 'jpeg', ext: 'jpg' };
  if (base64.indexOf('R0lGOD') === 0) return { type: 'gif', ext: 'gif' };
  if (base64.indexOf('UklGR') === 0) return { type: 'webp', ext: 'webp' };
  const m = /\.(\w+)(?:$|\?)/.exec(filePath || '');
  const ext = String((m && m[1]) || 'jpg').toLowerCase();
  if (ext === 'png' || ext === 'gif' || ext === 'webp') return { type: ext, ext };
  return { type: 'jpeg', ext: 'jpg' };
}

// 服务端 /api/upload 接受 dataURL（png/jpg/gif/webp ≤2 MB），返回 { url: '/uploads/xxxx.png' }
function uploadImage(filePath, size) {
  if (config.useMock) return Promise.reject(new Error('离线模式下暂不能上传图片'));
  return compressIfNeeded(filePath, size).then(path => readBase64(path).then(base64 => {
    const kind = sniffType(base64, path);
    const name = 'review-' + Date.now() + '-' + Math.floor(Math.random() * 1000000) + '.' + kind.ext;
    return customerRequest('/api/upload', { name, data: 'data:image/' + kind.type + ';base64,' + base64 }, 'POST');
  })).then(res => {
    const url = (res && res.url) || '';
    if (!url) throw new Error('图片上传失败');
    return imageUrl(url);
  });
}

/* ---------- 我的资料（昵称 / 头像：用户主动填写，不读取微信授权信息） ---------- */
function getProfile() {
  return customerRequest('/api/my/profile', null, 'GET');
}

// 只传要改的字段：{ nickname } 或 { avatar }（avatar 传空串表示恢复默认）
function saveProfile(patch) {
  const body = {};
  if (patch && typeof patch.nickname === 'string') body.nickname = patch.nickname;
  if (patch && typeof patch.avatar === 'string') body.avatar = patch.avatar;
  if (!Object.keys(body).length) return getProfile(); // 没有要改的字段：直接回读，避免空提交 400
  return customerRequest('/api/my/profile', body, 'POST');
}

/* 退出登录：丢弃本地会话，下次请求重新用 wx.login 换取 token */
function logout() {
  session = null;
  return Promise.resolve();
}

module.exports = {
  getPayMode,
  STATUS_TEXT, REFUND_REASONS, AFTER_SALE_TYPES, AFTER_SALE_STATE_TEXT, getCategories, getGoods, getGoodsById,
  createOrder, getOrders, getMyOrder, payOrder, waitForPaid, cancelOrder, confirmOrder,
  remindShip, getLogistics, applyRefund, applyAfterSale, afterSaleAction, listAfterSales,
  listAddresses, saveAddress, removeAddress, setDefaultAddress,
  listFavorites, addFavorite, removeFavorite,
  getGoodsReviews, submitReview,
  listCoupons, claimCoupon, listMyCoupons,
  imageUrl, uploadImage, logout, withImage, withOrderImages,
  getProfile, saveProfile,
  isNetworkError, networkErrorText
};
