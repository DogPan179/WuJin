const assert = require('node:assert/strict');
const { test } = require('node:test');
const config = require('../miniprogram/utils/config');
const site = require('../miniprogram/utils/site');
const api = require('../miniprogram/utils/api');

// 商品详情页的重量展示：商品自填重量优先，未填写时跟随后台「默认单件重量」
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
  global.getApp = () => ({ globalData: { cart: [] }, saveCart() {} });
  config.useMock = false;
  await site.load(true);
  // 商品详情走接口，测试里直接替换 api 的取值函数
  api.getGoodsById = () => Promise.resolve(Object.assign({}, goods));
  api.getCategories = () => Promise.resolve([{ key: goods.cat, name: '五金配件' }]);
  api.getGoodsReviews = () => Promise.resolve({ list: [], total: 0, avgRating: 0 });
  let pageDef = null;
  global.Page = def => { pageDef = def; };
  delete require.cache[require.resolve('../miniprogram/pages/goods-detail/goods-detail')];
  require('../miniprogram/pages/goods-detail/goods-detail');
  const page = Object.assign({}, pageDef);
  page.data = JSON.parse(JSON.stringify(pageDef.data));
  page.setData = patch => Object.assign(page.data, patch);
  return page;
}

const GOODS = { id: 'WJ-0006', name: '十字沉头自攻螺丝', cat: 'fasteners', price: 16.8, stock: 2300, sales: 42100, em: '🔩', bg: '#FFF4E8', weight: 0.5 };

test('商品详情：展示商品自填的单件重量', async () => {
  const page = await bootDetail({}, { ...GOODS, weight: 0.5 });
  page.onLoad({ id: 'WJ-0006' });
  await new Promise(r => setTimeout(r, 0));
  assert.equal(page.data.weightText, '0.5 kg');
});

test('商品详情：商品未填重量时跟随后台默认单件重量', async () => {
  const page = await bootDetail({ 'shipping.defaultWeight': '1.5' }, { ...GOODS, weight: '' });
  page.onLoad({ id: 'WJ-0006' });
  await new Promise(r => setTimeout(r, 0));
  assert.equal(page.data.weightText, '1.5 kg');
  assert.equal(page.goodsWeightText({ weight: null }), '1.5 kg', '老数据没有 weight 字段');
});

test('商品详情：默认重量为 0 或非法时按 1kg 兜底', async () => {
  const page = await bootDetail({ 'shipping.defaultWeight': '0' }, { ...GOODS, weight: '' });
  assert.equal(page.goodsWeightText({ weight: '' }), '1 kg');
  assert.equal(page.goodsWeightText({ weight: 2.25 }), '2.25 kg');
});

test('商品详情：改数量时同步展示合计重量', async () => {
  const page = await bootDetail({ 'shipping.defaultWeight': '1' }, { ...GOODS, weight: 0.5 });
  assert.equal(page.goodsTotalWeightText({ weight: 0.5 }, 1), '0.5 kg');
  assert.equal(page.goodsTotalWeightText({ weight: 0.5 }, 3), '1.5 kg');
  // 未填重量时按默认单件重量累加
  assert.equal(page.goodsTotalWeightText({ weight: '' }, 2), '2 kg');
  // 数量非法时按 1 件兜底，避免出现 0 kg
  assert.equal(page.goodsTotalWeightText({ weight: 2 }, 0), '2 kg');
  assert.equal(page.goodsTotalWeightText(null, 2), '2 kg');
});
