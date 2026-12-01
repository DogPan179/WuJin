const assert = require('node:assert/strict');
const { test } = require('node:test');
const config = require('../miniprogram/utils/config');
const site = require('../miniprogram/utils/site');

// 用 Node 直接驱动 checkout 页面的运费预估逻辑，保证与后端「商品级运费」规则一致
async function bootCheckout(siteValues) {
  const store = new Map();
  global.wx = {
    getStorageSync: k => store.get(k),
    setStorageSync: (k, v) => store.set(k, v),
    removeStorageSync: k => store.delete(k),
    request({ url, success, fail }) {
      if (url.endsWith('/api/site')) {
        queueMicrotask(() => success({ statusCode: 200, data: { ok: true, data: { values: siteValues, images: [], updatedAt: '' } } }));
      } else {
        queueMicrotask(() => fail({ errMsg: 'no route in test' }));
      }
    },
    showToast() {}, showLoading() {}, hideLoading() {},
    navigateTo() {}, redirectTo() {}, setNavigationBarTitle() {}
  };
  global.getApp = () => ({ globalData: { cart: [] }, pickAddress: () => null, loadAddresses: () => Promise.resolve([]) });
  config.useMock = false;
  await site.load(true);
  let pageDef = null;
  global.Page = def => { pageDef = def; };
  delete require.cache[require.resolve('../miniprogram/pages/checkout/checkout')];
  require('../miniprogram/pages/checkout/checkout');
  const page = Object.assign({}, pageDef);
  page.data = JSON.parse(JSON.stringify(pageDef.data));
  page.setData = patch => Object.assign(page.data, patch);
  page.settle = items => wx.setStorageSync('settle', { type: 'buyNow', items });
  return page;
}

const item = (id, price, count, ship) => ({ id, name: id, price, count, ship, stock: 999 });
// 站点默认计费方式为按重量，这里显式指定按件计费来验证商品级运费
const GOODS = { 'shipping.chargeMode': 'goods' };

test('checkout 预估运费：默认 8 元/件商品，同一商品多件只收一次', async () => {
  const page = await bootCheckout(GOODS);
  page.settle([item('WJ-0005', 19.9, 2, '')]);
  page.resolveItems();
  assert.equal(page.data.fee, 8);
  assert.equal(page.data.feeText, '8.00');
  assert.equal(page.data.items[0].shipCents, 800);
  assert.equal(page.data.total, '47.80');
});

test('checkout 预估运费：商品自定义运费优先，多商品累加', async () => {
  const page = await bootCheckout(GOODS);
  page.settle([item('WJ-0005', 19.9, 3, 2.5), item('WJ-0007', 15.8, 1, '')]);
  page.resolveItems();
  assert.equal(page.data.fee, 10.5, '2.5 + 默认 8');
  assert.equal(page.data.items[0].shipCents, 250);
  assert.equal(page.data.total, '86.00', '59.7 + 15.8 + 10.5');
});

test('checkout 预估运费：达到包邮门槛整单免运费', async () => {
  const page = await bootCheckout(GOODS);
  page.settle([item('WJ-0005', 19.9, 6, 2.5)]);
  page.resolveItems();
  assert.equal(page.data.fee, 0, '119.4 ≥ 99 包邮');
  assert.equal(page.data.freeShip, true);
  assert.equal(page.data.total, '119.40');
});

test('checkout 预估运费：门槛 0 表示不包邮，默认运费跟随站点配置', async () => {
  const page = await bootCheckout({ ...GOODS, 'shipping.defaultFee': '12', 'shipping.freeThreshold': '0' });
  page.settle([item('WJ-0005', 19.9, 6, '')]);
  page.resolveItems();
  assert.equal(page.data.fee, 12, '门槛 0 不包邮，默认 12 元/件');
  assert.equal(page.data.freeShip, false);
  assert.equal(page.data.total, '131.40');
});

test('checkout 预估运费：运费为 0 的商品不收运费，freeShip 不应误标', async () => {
  const page = await bootCheckout(GOODS);
  page.settle([item('WJ-0005', 19.9, 2, 0)]);
  page.resolveItems();
  assert.equal(page.data.fee, 0);
  assert.equal(page.data.freeShip, false);
  assert.equal(page.data.total, '39.80');
});

test('checkout 预估运费：feeLabels 按当前包邮门槛生成说明', async () => {
  const page = await bootCheckout({ ...GOODS, 'shipping.freeThreshold': '150' });
  const labels = page.feeLabels('8.00');
  assert.equal(labels.feeLabel, '¥8.00（满 150.00 包邮）');
  assert.equal(labels.feeFreeLabel, '¥0.00（满 99 包邮）');
});