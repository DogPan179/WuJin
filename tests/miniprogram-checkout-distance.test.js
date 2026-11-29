const assert = require('node:assert/strict');
const { test } = require('node:test');
const config = require('../miniprogram/utils/config');
const site = require('../miniprogram/utils/site');
const shipping = require('../miniprogram/utils/shipping');

// 用 Node 驱动结算页的「按公里计费」逻辑：预估运费、自动算距离、手填公里数、下单载荷
const DISTANCE_VALUES = {
  'shipping.chargeMode': 'distance',
  'shipping.originLng': '121.473700', 'shipping.originLat': '31.230400',
  'shipping.tiers': '3=8\n5=12\n10=20',
  'shipping.extraPerKm': '2', 'shipping.maxFee': '40',
  'shipping.distanceFactor': '1.2',
  'shipping.defaultFee': '8', 'shipping.freeThreshold': '99'
};

async function bootCheckout(siteValues, opts = {}) {
  const store = new Map();
  const requests = [];
  global.wx = {
    getStorageSync: k => store.get(k),
    setStorageSync: (k, v) => store.set(k, v),
    removeStorageSync: k => store.delete(k),
    login({ success }) { success({ code: 'test-code' }); },
    request({ url, method, data, success, fail }) {
      requests.push({ url, method, data });
      if (url.endsWith('/api/site')) {
        queueMicrotask(() => success({ statusCode: 200, data: { ok: true, data: { values: siteValues, images: [], updatedAt: '' } } }));
      } else if (url.endsWith('/api/orders')) {
        queueMicrotask(() => success({ statusCode: 200, data: { ok: true, data: { id: 'WJ-TEST-1', total: 0, fee: 0 } } }));
      } else if (url.endsWith('/api/auth/login')) {
        // 下单走 customerRequest → getSession → wx.login + POST /api/auth/login，必须给出登录桩
        queueMicrotask(() => success({ statusCode: 200, data: { ok: true, data: { token: 'test-token', expiresIn: 7200 } } }));
      } else {
        queueMicrotask(() => fail({ errMsg: 'no route in test' }));
      }
    },
    showToast() {}, showLoading() {}, hideLoading() {},
    navigateTo() {}, redirectTo() {}, setNavigationBarTitle() {},
    chooseLocation() {}
  };
  const addr = opts.addr || null;
  global.getApp = () => ({ globalData: { cart: [] }, pickAddress: () => addr, loadAddresses: () => Promise.resolve([]) });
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
  page.requests = requests;
  return page;
}

const item = (id, price, count, ship) => ({ id, name: id, price, count, ship, stock: 999 });
const ADDR = { name: 'Buyer', phone: '13800000000', region: ['上海市', '上海市', '黄浦区'], detail: '人民大道 1 号', lat: 31.2400, lng: 121.4800 };

test('按公里计费：商品不再收件运费，距离未定时显示待计算', async () => {
  const page = await bootCheckout(DISTANCE_VALUES);
  page.settle([item('WJ-0005', 19.9, 1, 2.5)]);
  page.resolveItems();
  assert.equal(page.isDistanceMode(), true);
  assert.equal(page.data.items[0].shipCents, 0, '按公里计费时不再累加商品运费');
  assert.equal(page.data.fee, 0);
  assert.equal(page.data.feePending, true, '还没距离时不显示成包邮');
});

test('按公里计费：收货地址带坐标时自动算距离并按阶梯收费', async () => {
  const page = await bootCheckout(DISTANCE_VALUES, { addr: ADDR });
  page.settle([item('WJ-0005', 19.9, 1, '')]);
  page.resolveItems();
  page.setData({ addr: ADDR });
  page.autoLocate();
  // 收货点距发货地约 1.5 公里，× 1.2 ≈ 1.8 公里
  assert.ok(page.data.distanceKm > 1 && page.data.distanceKm < 2, '得到 ' + page.data.distanceKm);
  assert.equal(page.data.distanceSource, 'gps');
  assert.equal(page.data.fee, 8, '落在 3 公里档');
  assert.equal(page.data.feePending, false);
  assert.equal(page.data.total, '27.90');
});

test('按公里计费：手填公里数后按阶梯重算，超远按每公里加价并封顶', async () => {
  const page = await bootCheckout(DISTANCE_VALUES);
  page.settle([item('WJ-0005', 19.9, 1, '')]);
  page.resolveItems();
  page.onManualKm({ detail: { value: '8' } });
  assert.equal(page.data.distanceSource, 'manual');
  assert.equal(page.data.fee, 20, '8 × 1.2 = 9.6 公里，落在 10 公里档');
  page.onManualKm({ detail: { value: '30' } });
  assert.equal(page.data.fee, 40, '封顶 40 元');
  page.onManualKm({ detail: { value: 'abc' } });
  assert.equal(page.data.distanceKm, 0, '非数字按未填处理');
  assert.equal(page.data.feePending, true);
});

test('按公里计费：达到包邮门槛仍然免运费', async () => {
  const page = await bootCheckout(DISTANCE_VALUES);
  page.settle([item('WJ-0005', 19.9, 6, '')]);
  page.resolveItems();
  page.onManualKm({ detail: { value: '8' } });
  assert.equal(page.data.fee, 0);
  assert.equal(page.data.freeShip, true);
  assert.equal(page.data.total, '119.40');
});

test('按公里计费：没有距离就不能提交订单', async () => {
  const page = await bootCheckout(DISTANCE_VALUES, { addr: ADDR });
  page.settle([item('WJ-0005', 19.9, 1, '')]);
  page.resolveItems();
  page.setData({ addr: ADDR, distanceKm: 0, distanceSource: '', fee: 8, total: '27.90' });
  page.submit();
  assert.equal(page.requests.filter(r => r.url.endsWith('/api/orders')).length, 0, '缺少距离时不下单');
});

test('按公里计费：下单时带收货点坐标，服务端据此算距离', async () => {
  const page = await bootCheckout(DISTANCE_VALUES, { addr: ADDR });
  require('../miniprogram/utils/privacy').agree();
  page.settle([item('WJ-0005', 19.9, 1, '')]);
  page.resolveItems();
  page.setData({ addr: ADDR, distanceKm: 1.8, distanceSource: 'gps', fee: 8, total: '27.90' });
  page.submit();
  await new Promise(r => setTimeout(r, 30));
  const payload = page.requests.find(r => r.url.endsWith('/api/orders')).data;
  // 运费由服务端按距离重算，客户端不上送 fee
  assert.equal(payload.fee, undefined);
  assert.deepEqual(payload.items, [{ id: 'WJ-0005', count: 1 }]);
  assert.equal(payload.address.lat, ADDR.lat);
  assert.equal(payload.address.lng, ADDR.lng);
  assert.equal(payload.distanceKm, undefined, '有坐标时不必再传公里数');
});

test('按公里计费：收货地址没有坐标时改为上送手填公里数', async () => {
  const bare = { name: 'Buyer', phone: '13800000000', region: ['上海市', '上海市', '黄浦区'], detail: '人民大道 1 号' };
  const page = await bootCheckout(DISTANCE_VALUES, { addr: bare });
  wx.setStorageSync('privacyConsentVersion', require('../miniprogram/utils/privacy').VERSION);
  page.settle([item('WJ-0005', 19.9, 1, '')]);
  page.resolveItems();
  page.onManualKm({ detail: { value: '4' } });
  page.setData({ addr: bare, fee: 12, total: '31.90' });
  page.submit();
  await new Promise(r => setTimeout(r, 30));
  const payload = page.requests.find(r => r.url.endsWith('/api/orders')).data;
  assert.equal(payload.distanceKm, 4);
  assert.equal(payload.address.lat, undefined);
});

test('按公里计费：包邮门槛为 0 时运费说明写「按公里计费」', async () => {
  const page = await bootCheckout(Object.assign({}, DISTANCE_VALUES, { 'shipping.freeThreshold': '0' }));
  const labels = page.feeLabels('12.00');
  assert.equal(labels.feeLabel, '¥12.00（按公里计费）');
});

test('小程序端阶梯解析与运费预估跟服务端口径一致', () => {
  const cfg = {
    tiers: '3=8\n5=12\n10=20', extraPerKm: '2', maxFee: '40', defaultFee: '8'
  };
  assert.equal(shipping.distanceFeeCents(2, cfg), 800);
  assert.equal(shipping.distanceFeeCents(9.9, cfg), 2000);
  assert.equal(shipping.distanceFeeCents(12.1, cfg), 2600, '超出 2.1 公里按 3 公里加价');
  assert.equal(shipping.distanceFeeCents(30, cfg), 4000);
  assert.equal(shipping.origin({ lng: '', lat: '' }), null);
  assert.deepEqual(shipping.origin({ lng: '121.4', lat: '31.2' }), { lng: 121.4, lat: 31.2 });
});