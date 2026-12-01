// 站点文案与图片：默认值 + 后台下发的覆盖值 + 本地缓存
// 商家后台「文案与图片」保存后，小程序下次进入页面（约 5 分钟内）自动生效。
const config = require('./config');

const DEFAULTS = {
  'brand.name': '五金商城',
  'brand.badge': '正品自营',
  'brand.logo': '🔧',
  'brand.logoImage': '',
  'brand.searchPlaceholder': '搜索：冲击钻 / 膨胀螺丝…',
  'home.bannerTitle': '满 99 包邮 · 新客立减 10',
  'home.bannerSubtitle': '工具以旧换新 · 当日 17 点前下单当日发',
  'home.bannerCta': '立即抢购',
  'home.bannerImage': '',
  'home.hotTitle': '热销推荐',
  'home.moreText': '查看全部 ›',
  'home.promoTag': '限时',
  'home.footer': '— 已经到底啦 —',
  'home.shareTitle': '五金商城 · 满99包邮',
  'category.bannerSubtitle': '官方质保 · 极速发货',
  'category.allChip': '全部',
  'category.emptyText': '该分类暂无商品',
  'category.bannerImage': '',
  'goods.caption': '正 品 行 货 · 官 方 质 保',
  'goods.tag1': '正品保障',
  'goods.tag2': '顺丰包邮',
  'goods.tag3': '48h 发货',
  'goods.tag4': '7 天退换',
  'goods.shipNote': '满 99 包邮 · 预计 48h 内发出',
  'goods.svc1': '✓ 品牌授权',
  'goods.svc2': '✓ 急速退款',
  'goods.svc3': '✓ 全国联保',
  'goods.afterSale': '7 天无理由退换',
  'goods.descTitle': '— 商品详情与参数 —',
  'goods.descPlaceholder': '商品详情图',
  'goods.emptyText': '商品不存在或已下架',
  'cart.store': '五金优选自营店',
  'cart.notice': '满 99 元包邮 · 预计 48 小时内发货',
  'cart.emptyText': '购物车还是空的',
  'cart.emptyBtn': '去逛逛',
  'cart.allText': '全选',
  'cart.checkTip': '请勾选商品',
  'cart.settleText': '去结算',
  'cart.removeConfirm': '确定删除该商品吗？',
  'checkout.addrEmpty': '请添加收货地址',
  'checkout.addrEmptySub': '下单前需填写快递收货信息',
  'checkout.delivery': '普通快递 · 48h 内发货',
  'checkout.freeShippingNote': '满 99 包邮',
  'checkout.remarkPlaceholder': '选填，建议与卖家协商一致',
  'checkout.payNote': '微信支付 · 支持零钱与银行卡',
  'checkout.privacyLead': '提交订单前请阅读并同意',
  'checkout.privacyTail': '。我们将仅为订单履约与快递配送使用收货人姓名、手机号与收货地址，不会用于营销或提供给无关第三方。',
  'shipping.chargeMode': 'weight',
  'shipping.delivery': 'both',
  'shipping.defaultWeight': '1',
  'shipping.weightBase': '2',
  'shipping.weightBaseFee': '8',
  'shipping.weightStep': '1',
  'shipping.weightStepFee': '2',
  'shipping.originLng': '',
  'shipping.originLat': '',
  'shipping.tiers': '',
  'shipping.extraPerKm': '0',
  'shipping.maxFee': '0',
  'shipping.distanceFactor': '1.2',
  'shipping.defaultFee': '8',
  'shipping.freeThreshold': '99',
  'orders.store': '五金优选自营店',
  'orders.tabAll': '全部',
  'orders.emptyText': '暂无{tab}订单',
  'orders.remindTip': '已催单，商家会尽快发货',
  'orders.logisticsTip': '查看物流',
  'orders.reviewTip': '评价订单',
  'status.pending': '待付款',
  'status.paid': '待发货',
  'status.shipped': '待收货',
  'status.done': '已完成',
  'status.refunding': '退款中',
  'status.refunded': '已退款',
  'status.closed': '已取消',
  'mine.userName': '五金商城用户',
  'mine.couponBadge': '2 张可用',
  'mine.couponTip': '暂无可用优惠券',
  'mine.aboutTitle': '关于五金商城',
  'mine.aboutText': '五金商城 · 品牌工具与五金配件直供',
  'mine.version': 'v1.0.0',
  'pay.successTitle': '支付成功',
  'pay.failTitle': '支付未完成',
  'pay.shipTip': '商家将在 48 小时内发货，请保持电话畅通',
  'pay.mockNote': '模拟支付，未发生扣款',
  'pay.realNote': '微信支付',
  'pay.disabledNote': '暂未启用支付',
  'search.placeholder': '搜索商品名称，如：电锤',
  'search.btn': '搜索',
  'search.historyTitle': '搜索历史',
  'search.clearText': '🗑 清空',
  'search.hotTitle': '热门搜索（按销量）',
  'search.countText': '“{kw}” 共找到 {n} 件相关商品',
  'search.emptyText': '没有找到相关商品，换个词试试',
  'shop.servicePhone': '400-000-0000',
  'shop.serviceTipPrefix': ''
};

const IMAGE_KEYS = ['brand.logoImage', 'home.bannerImage', 'category.bannerImage'];
const CACHE_KEY = 'siteContent';
const TTL = 5 * 60 * 1000;

let values = Object.assign({}, DEFAULTS);
let updatedAt = '';
let loadedAt = 0;
let pending = null;

function store(key, value) {
  try { wx.setStorageSync(key, value); } catch (e) { /* 忽略存储失败 */ }
}
function read(key) {
  try { return wx.getStorageSync(key); } catch (e) { return null; }
}

// 'brand.name' → 'brandName'
function camel(key) {
  return key.split('.').map((part, i) => i ? part[0].toUpperCase() + part.slice(1) : part).join('');
}

function pick(raw) {
  const next = Object.assign({}, DEFAULTS);
  if (raw && typeof raw === 'object') {
    Object.keys(DEFAULTS).forEach(key => {
      if (typeof raw[key] === 'string') next[key] = raw[key];
    });
  }
  return next;
}

// 模块加载时先用缓存，避免页面出现默认文案闪动
(function hydrate() {
  if (typeof wx === 'undefined' || !wx.getStorageSync) return;
  const cached = read(CACHE_KEY);
  if (cached && cached.values) {
    values = pick(cached.values);
    updatedAt = cached.updatedAt || '';
    loadedAt = Number(cached.at) || 0;
  }
})();

function get(key) {
  const v = values[key];
  if (typeof v === 'string' && v) return v;
  return DEFAULTS[key] || '';
}

function image(key) {
  const v = get(key);
  if (!v) return '';
  return v.charAt(0) === '/' ? config.apiBase + v : v;
}

// 给页面 setData 用：文本按键名驼峰化，图片自动补 apiBase
function snapshot() {
  const out = {};
  Object.keys(DEFAULTS).forEach(key => {
    out[camel(key)] = IMAGE_KEYS.indexOf(key) >= 0 ? image(key) : get(key);
  });
  return out;
}

// 拉取服务端配置；失败或离线模式时静默沿用当前值
function load(force) {
  if (config.useMock || typeof wx === 'undefined') return Promise.resolve(values);
  if (!force && loadedAt && Date.now() - loadedAt < TTL) return Promise.resolve(values);
  if (pending) return pending;
  pending = new Promise(resolve => {
    wx.request({
      url: config.apiBase + '/api/site',
      method: 'GET',
      success(res) {
        const data = res && res.data && res.data.ok !== false ? (res.data.data || res.data) : null;
        if (data && data.values) {
          values = pick(data.values);
          updatedAt = data.updatedAt || '';
          loadedAt = Date.now();
          store(CACHE_KEY, { values: data.values, updatedAt, at: loadedAt });
        }
        resolve(values);
      },
      fail() { resolve(values); }
    });
  }).then(v => { pending = null; return v; }, () => { pending = null; return values; });
  return pending;
}

module.exports = {
  DEFAULTS, IMAGE_KEYS, camel, get, image, snapshot, load,
  refresh: () => load(true)
};
