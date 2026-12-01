const assert = require('node:assert/strict');
const { test } = require('node:test');
const config = require('../miniprogram/utils/config');
const site = require('../miniprogram/utils/site');
const api = require('../miniprogram/utils/api');

// 商品详情页的规格型号：选型号切价格 / 库存 / 重量，加购带型号快照
async function bootDetail(siteValues, goods) {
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
    navigateTo() {}, redirectTo() {}, setNavigationBarTitle() {}, previewImage() {}
  };
  const app = { globalData: { cart: [] }, saveCart() {} };
  global.getApp = () => app;
  config.useMock = false;
  await site.load(true);
  api.getGoodsById = () => Promise.resolve(JSON.parse(JSON.stringify(goods)));
  api.getCategories = () => Promise.resolve([{ key: goods.cat, name: '电动工具' }]);
  api.getGoodsReviews = () => Promise.resolve({ list: [], total: 0, avgRating: 0 });
  let pageDef = null;
  global.Page = def => { pageDef = def; };
  delete require.cache[require.resolve('../miniprogram/pages/goods-detail/goods-detail')];
  require('../miniprogram/pages/goods-detail/goods-detail');
  const page = Object.assign({}, pageDef);
  page.data = JSON.parse(JSON.stringify(pageDef.data));
  page.setData = patch => Object.assign(page.data, patch);
  page.app = app;
  return page;
}

const SPECS = [
  { id: 'S1', name: '1 马力 220V', price: 650, stock: 3, weight: 12 },
  { id: 'S2', name: '2 马力 380V', price: 980, stock: 2, weight: 18 },
  { id: 'S3', name: '3 马力 380V', price: 1280, stock: 0, weight: '' }
];
const GOODS = {
  id: 'WJ-1001', name: '旋涡气泵', cat: 'power_tools', price: 650, old: '', stock: 5,
  sales: 0, em: '⚙️', bg: '#EAF3FF', weight: 10, specs: SPECS
};

test('商品详情：有型号时默认选第一个，价格 / 库存 / 重量都跟着型号走', async () => {
  const page = await bootDetail({ 'shipping.defaultWeight': '1' }, GOODS);
  page.onLoad({ id: 'WJ-1001' });
  await new Promise(r => setTimeout(r, 0));
  assert.equal(page.data.specCount, 3);
  assert.equal(page.data.specId, 'S1');
  assert.equal(page.data.specName, '1 马力 220V');
  assert.equal(page.data.priceText, '650.00');
  assert.equal(page.data.stockText, '充足 · 3 件');
  assert.equal(page.data.weightText, '12 kg');
  assert.equal(page.data.soldOut, false);
});

test('商品详情：切型号同步切换价格、库存、重量，缺货型号不能买', async () => {
  const page = await bootDetail({ 'shipping.defaultWeight': '1' }, GOODS);
  page.onLoad({ id: 'WJ-1001' });
  await new Promise(r => setTimeout(r, 0));

  page.chooseSpec({ currentTarget: { dataset: { id: 'S2' } } });
  assert.equal(page.data.priceText, '980.00');
  assert.equal(page.data.stockText, '充足 · 2 件');
  assert.equal(page.data.weightText, '18 kg');
  assert.equal(page.data.soldOut, false);

  page.chooseSpec({ currentTarget: { dataset: { id: 'S3' } } });
  assert.equal(page.data.priceText, '1280.00');
  assert.equal(page.data.stockText, '暂时缺货');
  assert.equal(page.data.soldOut, true);
  // 型号重量留空 → 用商品单件重量 10kg
  assert.equal(page.data.weightText, '10 kg');
  page.buyNow();
  assert.equal(page.data.soldOut, true, '缺货型号买不了');
});

test('商品详情：加购按「商品 + 型号」分开成两行，价格取型号价', async () => {
  const page = await bootDetail({ 'shipping.defaultWeight': '1' }, GOODS);
  page.onLoad({ id: 'WJ-1001' });
  await new Promise(r => setTimeout(r, 0));

  page.addToCart();
  page.chooseSpec({ currentTarget: { dataset: { id: 'S2' } } });
  page.addToCart();
  const cart = page.app.globalData.cart;
  assert.equal(cart.length, 2, '两个型号是两行');
  assert.deepEqual(cart.map(i => [i.specId, i.specName, i.price]), [
    ['S1', '1 马力 220V', 650],
    ['S2', '2 马力 380V', 980]
  ]);
  assert.deepEqual(cart.map(i => i.weight), [12, 18]);

  // 再选回 S1 加购应合并到同一行，不产生第三行
  page.chooseSpec({ currentTarget: { dataset: { id: 'S1' } } });
  page.addToCart();
  assert.equal(page.app.globalData.cart.length, 2);
  assert.equal(page.app.globalData.cart[0].count, 2);
});

test('商品详情：立即购买把选中型号写进结算单', async () => {
  const page = await bootDetail({ 'shipping.defaultWeight': '1' }, GOODS);
  page.onLoad({ id: 'WJ-1001' });
  await new Promise(r => setTimeout(r, 0));
  page.chooseSpec({ currentTarget: { dataset: { id: 'S2' } } });
  page.buyNow();
  const settle = global.wx.getStorageSync('settle');
  assert.equal(settle.type, 'buyNow');
  assert.equal(settle.items.length, 1);
  assert.equal(settle.items[0].specId, 'S2');
  assert.equal(settle.items[0].specName, '2 马力 380V');
  assert.equal(settle.items[0].price, 980);
});

test('商品详情：没有型号的老商品仍按商品自身的价格与库存展示', async () => {
  const plain = { ...GOODS, specs: [], price: 88, stock: 7 };
  const page = await bootDetail({ 'shipping.defaultWeight': '1' }, plain);
  page.onLoad({ id: 'WJ-1001' });
  await new Promise(r => setTimeout(r, 0));
  assert.equal(page.data.specCount, 0);
  assert.equal(page.data.specId, '');
  assert.equal(page.data.priceText, '88.00');
  assert.equal(page.data.stockText, '充足 · 7 件');
  page.addToCart();
  assert.equal(page.app.globalData.cart[0].specId, '');
  assert.equal(page.app.globalData.cart[0].price, 88);
});
