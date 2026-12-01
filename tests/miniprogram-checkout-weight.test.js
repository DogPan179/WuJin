const assert = require('node:assert/strict');
const { test } = require('node:test');
const config = require('../miniprogram/utils/config');
const site = require('../miniprogram/utils/site');
const shipping = require('../miniprogram/utils/shipping');

// 用 Node 驱动结算页的「按重量计费」与数量增减：总重展示、首重续重预估、改数量后重算、写回数据源
const WEIGHT_VALUES = {
  'shipping.chargeMode': 'weight',
  'shipping.defaultWeight': '1',
  'shipping.weightBase': '1', 'shipping.weightBaseFee': '10',
  'shipping.weightStep': '1', 'shipping.weightStepFee': '5',
  'shipping.maxFee': '0',
  'shipping.defaultFee': '8', 'shipping.freeThreshold': '99'
};

async function bootCheckout(siteValues, opts = {}) {
  const store = new Map();
  const cart = opts.cart || [];
  const toasts = [];
  global.wx = {
    getStorageSync: k => store.get(k),
    setStorageSync: (k, v) => store.set(k, v),
    removeStorageSync: k => store.delete(k),
    login({ success }) { success({ code: 'test-code' }); },
    request({ url, success, fail }) {
      if (url.endsWith('/api/site')) {
        queueMicrotask(() => success({ statusCode: 200, data: { ok: true, data: { values: siteValues, images: [], updatedAt: '' } } }));
      } else if (url.endsWith('/api/coupons/mine') || url.indexOf('/api/coupons') >= 0) {
        queueMicrotask(() => success({ statusCode: 200, data: { ok: true, data: [] } }));
      } else if (url.endsWith('/api/auth/login')) {
        queueMicrotask(() => success({ statusCode: 200, data: { ok: true, data: { token: 'test-token', expiresIn: 7200 } } }));
      } else {
        queueMicrotask(() => fail({ errMsg: 'no route in test' }));
      }
    },
    showToast(o) { toasts.push(o && o.title); }, showLoading() {}, hideLoading() {},
    navigateTo() {}, redirectTo() {}, setNavigationBarTitle() {}, chooseLocation() {}
  };
  const app = { globalData: { cart }, pickAddress: () => null, loadAddresses: () => Promise.resolve([]), saveCart() {} };
  global.getApp = () => app;
  config.useMock = false;
  await site.load(true);
  let pageDef = null;
  global.Page = def => { pageDef = def; };
  delete require.cache[require.resolve('../miniprogram/pages/checkout/checkout')];
  require('../miniprogram/pages/checkout/checkout');
  const page = Object.assign({}, pageDef);
  page.data = JSON.parse(JSON.stringify(pageDef.data));
  page.setData = patch => Object.assign(page.data, patch);
  page.toasts = toasts;
  page.cart = cart;
  page.settle = items => wx.setStorageSync('settle', { type: 'buyNow', items });
  return page;
}

const item = (id, price, count, weight) => ({ id, name: id, price, count, weight, ship: '', stock: 999 });
const tap = (idx, step) => ({ currentTarget: { dataset: { idx, step } } });

test('按重量计费：整单套首重 + 续重，展示总重量', async () => {
  const page = await bootCheckout(WEIGHT_VALUES);
  page.settle([item('WJ-0005', 19.9, 1, '')]);
  page.resolveItems();
  assert.equal(page.isWeightMode(), true);
  assert.equal(page.data.items[0].shipCents, 0, '按重量计费时不再累加商品运费');
  assert.equal(page.data.weightText, '1');
  assert.equal(page.data.fee, 10, '1kg 落在首重内');
  assert.equal(page.data.total, '29.90');
});

test('按重量计费：总重 = 商品重量 × 数量，多件跨过续重单位就加价', async () => {
  const page = await bootCheckout(WEIGHT_VALUES);
  page.settle([item('WJ-0005', 19.9, 3, '1')]);
  page.resolveItems();
  assert.equal(page.data.weightText, '3');
  assert.equal(page.data.fee, 20, '3kg → 10 + 2 个续重单位');
  assert.equal(page.data.total, '79.70');
});

test('结算页可直接改数量：金额、总重、件数与运费实时重算', async () => {
  const page = await bootCheckout(WEIGHT_VALUES);
  page.settle([item('WJ-0005', 19.9, 1, '1')]);
  page.resolveItems();
  page.stepCount(tap(0, 1));
  assert.equal(page.data.items[0].count, 2);
  assert.equal(page.data.count, 2);
  assert.equal(page.data.subText, '39.80');
  assert.equal(page.data.weightText, '2');
  assert.equal(page.data.fee, 15);
  assert.equal(page.data.total, '54.80');

  page.stepCount(tap(0, -1));
  assert.equal(page.data.items[0].count, 1, '可以减回 1 件');
  assert.equal(page.data.fee, 10);
  page.stepCount(tap(0, -1));
  assert.equal(page.data.items[0].count, 1, '最少 1 件，不会减到 0');
});

test('结算页改数量会写回立即购买清单与购物车', async () => {
  const page = await bootCheckout(WEIGHT_VALUES);
  page.settle([item('WJ-0005', 19.9, 1, '1')]);
  page.resolveItems();
  page.stepCount(tap(0, 2));
  const settle = wx.getStorageSync('settle');
  assert.equal(settle.items[0].count, 3, '立即购买改的数量要带回结算数据');

  const cartPage = await bootCheckout(WEIGHT_VALUES, { cart: [Object.assign(item('WJ-0007', 15.8, 1, ''), { checked: true })] });
  cartPage.resolveItems();
  cartPage.stepCount(tap(0, 1));
  assert.equal(cartPage.cart[0].count, 2, '购物车商品的件数要同步回购物车');
});

test('数量不能超过库存，到上限给出提示', async () => {
  const page = await bootCheckout(WEIGHT_VALUES);
  page.settle([Object.assign(item('WJ-0005', 19.9, 2, '1'), { stock: 3 })]);
  page.resolveItems();
  page.stepCount(tap(0, 1));
  assert.equal(page.data.items[0].count, 3);
  page.stepCount(tap(0, 1));
  assert.equal(page.data.items[0].count, 3, '超出库存时保持不变');
  assert.ok(page.toasts.includes('已达库存上限'));
});

test('按重量计费：满额包邮仍然整单免运费', async () => {
  const page = await bootCheckout(WEIGHT_VALUES);
  page.settle([item('WJ-0005', 19.9, 6, '')]);
  page.resolveItems();
  assert.equal(page.data.fee, 0, '119.4 元超过 99 元门槛');
  assert.equal(page.data.freeShip, true);
});

test('按重量计费的文案与阈值下拉：门槛为 0 时提示「按重量计费」', async () => {
  const page = await bootCheckout(Object.assign({}, WEIGHT_VALUES, { 'shipping.freeThreshold': '0' }));
  const labels = page.feeLabels('15.00');
  assert.equal(labels.feeLabel, '¥15.00（按重量计费）');
});

test('小程序端重量计费与服务端 weightFee 同口径', () => {
  const cfg = { weightBase: '1', weightBaseFee: '10', weightStep: '1', weightStepFee: '5', maxFee: '0' };
  assert.equal(shipping.weightFeeCents(1, cfg), 1000);
  assert.equal(shipping.weightFeeCents(3, cfg), 2000);
  assert.equal(shipping.weightFeeCents(1.2, cfg), 1500, '超出 0.2kg 按一个续重单位');
  assert.equal(shipping.weightFeeCents(0, cfg), 1000, '重量为 0 时仍按首重兜底');
});
