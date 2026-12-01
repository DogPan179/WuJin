const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');
const config = require('../miniprogram/utils/config');
const site = require('../miniprogram/utils/site');

// 配送方式（快递 / 到店自提）与免运费金额：自提整单免运费、不需要快递地址与公里数、也没有发货环节
const ENV = {
  WX_APPID: 'wx-fixture', WX_APP_SECRET: 'fixture-not-a-real-secret',
  SESSION_SECRET: 'test-only-012345678901234567890123456789',
  ADMIN_USER: 'shop', ADMIN_PASSWORD: 'test-only-1234567890',
  MOCK_PAY: '1', PUBLIC_ORIGIN: 'https://shop.example.test'
};
const BASIC = 'Basic ' + Buffer.from(ENV.ADMIN_USER + ':' + ENV.ADMIN_PASSWORD).toString('base64');
const ADDRESS = { name: 'Buyer', phone: '13800000000', text: 'Example address' };
const fakePayment = {
  async code2session(code) { return 'openid_' + code; },
  isReady: () => true,
  cfg: () => ({ appid: ENV.WX_APPID, mchid: 'merchant-fixture' }),
  jsapi: async () => ({ package: 'prepay_id=test' })
};

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-pickup-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const server = createServer({ env: { ...ENV, DATA_DIR: dir }, payment: fakePayment });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  async function req(url, { auth, body, method = body === undefined ? 'GET' : 'POST' } = {}) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + url, {
      method, redirect: 'manual',
      headers: { ...(auth ? { Authorization: auth } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const type = response.headers.get('content-type');
    return { status: response.status, body: type && type.includes('application/json') ? await response.json() : await response.text() };
  }
  const okData = async (url, options) => {
    const response = await req(url, options);
    assert.equal(response.status, 200, url + ' → ' + JSON.stringify(response.body));
    return response.body.data;
  };
  const login = async code => {
    const response = await req('/api/auth/login', { body: { code } });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return 'Bearer ' + response.body.data.token;
  };
  const setSite = values => req('/admin/api/site', { auth: BASIC, body: { values } });
  const order = (auth, items, extra) => okData('/api/orders', { auth, body: { items, address: ADDRESS, ...extra } });
  return { req, okData, login, setSite, order };
}

test('配送方式默认「快递 + 自提」：不传 delivery 按快递收费，传 pickup 整单免运费', async t => {
  const { login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  assert.equal((await setSite({ 'shipping.chargeMode': 'weight' })).status, 200);

  const express = await order(alice, [{ id: 'WJ-0005', count: 2 }]); // 2kg，落在默认首重 2kg 内
  assert.equal(express.delivery, 'express');
  assert.equal(express.fee, 8, '默认首重 2kg 8 元');
  assert.equal(express.total, 47.8);

  const pickup = await order(alice, [{ id: 'WJ-0005', count: 2 }], { delivery: 'pickup' });
  assert.equal(pickup.delivery, 'pickup');
  assert.equal(pickup.fee, 0, '自提不收运费');
  assert.equal(pickup.total, 39.8);
  assert.equal(pickup.address.text, 'Example address', '买家填了地址就照原样记账');
  const noAddr = await order(alice, [{ id: 'WJ-0005', count: 2 }], { delivery: 'pickup', address: { name: 'Buyer', phone: '13800000000' } });
  assert.equal(noAddr.address.text, '到店自提', '自提不填地址时按到店自提记账');
});

test('重量续重：默认首重 2kg 8 元、每多 1kg 加 2 元', async t => {
  const { login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  await setSite({ 'shipping.chargeMode': 'weight' });

  const three = await order(alice, [{ id: 'WJ-0005', count: 3 }]); // 3kg → 8 + 1×2
  assert.equal(three.fee, 10);
  assert.equal(three.totalWeightKg, 3);

  const four = await order(alice, [{ id: 'WJ-0005', count: 4 }]); // 4kg → 8 + 2×2
  assert.equal(four.fee, 12);
});

test('后台把配送方式设为「仅快递」时，客户端传自提也不生效', async t => {
  const { login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  await setSite({ 'shipping.delivery': 'express' });

  const created = await order(alice, [{ id: 'WJ-0005', count: 1 }], { delivery: 'pickup' });
  assert.equal(created.delivery, 'express');
  assert.equal(created.fee, 8, '仅快递时必须收运费');
  assert.equal(created.address.text, 'Example address');
});

test('后台把配送方式设为「仅到店自提」时，所有订单都是自提且免运费', async t => {
  const { login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  await setSite({ 'shipping.delivery': 'pickup' });

  const created = await order(alice, [{ id: 'WJ-0005', count: 1 }]);
  assert.equal(created.delivery, 'pickup');
  assert.equal(created.fee, 0);
  assert.equal(created.total, 19.9);
});

test('按公里计费：自提不需要公里数，快递仍必须给距离', async t => {
  const { login, okData, req, setSite } = await fixture(t);
  const alice = await login('alice');
  await setSite({ 'shipping.chargeMode': 'distance', 'shipping.tiers': '3=8\n5=12' });

  const noDistance = await req('/api/orders', { auth: alice, body: { items: [{ id: 'WJ-0005', count: 1 }], address: ADDRESS } });
  assert.equal(noDistance.status, 400, '快递订单没有距离要拒绝');

  const pickup = await okData('/api/orders', {
    auth: alice, body: { items: [{ id: 'WJ-0005', count: 1 }], address: ADDRESS, delivery: 'pickup' }
  });
  assert.equal(pickup.delivery, 'pickup');
  assert.equal(pickup.fee, 0, '自提不按公里收费');
  assert.equal(pickup.feeMode, undefined);
});

test('免运费金额只对快递生效：达到门槛快递免运费，自提本来就免运费', async t => {
  const { login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  await setSite({ 'shipping.freeThreshold': '50' });

  const cheap = await order(alice, [{ id: 'WJ-0005', count: 1 }]); // 19.9 元，未达门槛
  assert.equal(cheap.fee, 8);

  const reach = await order(alice, [{ id: 'WJ-0005', count: 3 }]); // 59.7 元，达到 50 元门槛
  assert.equal(reach.fee, 0);

  const pickup = await order(alice, [{ id: 'WJ-0005', count: 1 }], { delivery: 'pickup' });
  assert.equal(pickup.fee, 0, '没到门槛也免运费');
});

test('自提订单付完款就能确认提货，快递订单仍是待收货才能确认', async t => {
  const { login, okData, req, order } = await fixture(t);
  const alice = await login('alice');

  const pickup = await order(alice, [{ id: 'WJ-0005', count: 1 }], { delivery: 'pickup' });
  await okData('/api/orders/' + pickup.id + '/pay', { auth: alice, body: {} });
  const paid = await okData('/api/orders/' + pickup.id + '/mock-notify', { auth: alice, body: {} });
  assert.equal(paid.status, 'paid');
  const done = await okData('/api/orders/' + pickup.id + '/confirm', { auth: alice, body: {} });
  assert.equal(done.status, 'done', '自提没有发货环节，付款后可直接确认提货');

  const express = await order(alice, [{ id: 'WJ-0005', count: 1 }]);
  await okData('/api/orders/' + express.id + '/pay', { auth: alice, body: {} });
  await okData('/api/orders/' + express.id + '/mock-notify', { auth: alice, body: {} });
  const early = await req('/api/orders/' + express.id + '/confirm', { auth: alice, body: {} });
  assert.equal(early.status, 409, '快递订单未发货不能确认收货');
});

/* ---------- 小程序结算页：快递 / 自提切换 ---------- */
async function bootCheckout(siteValues) {
  const store = new Map();
  global.wx = {
    getStorageSync: k => store.get(k),
    setStorageSync: (k, v) => store.set(k, v),
    removeStorageSync: k => store.delete(k),
    login({ success }) { success({ code: 'test-code' }); },
    request({ url, success, fail }) {
      if (url.endsWith('/api/site')) {
        queueMicrotask(() => success({ statusCode: 200, data: { ok: true, data: { values: siteValues, images: [], updatedAt: '' } } }));
      } else if (url.indexOf('/api/coupons') >= 0) {
        queueMicrotask(() => success({ statusCode: 200, data: { ok: true, data: [] } }));
      } else if (url.endsWith('/api/auth/login')) {
        queueMicrotask(() => success({ statusCode: 200, data: { ok: true, data: { token: 'test-token', expiresIn: 7200 } } }));
      } else {
        queueMicrotask(() => fail({ errMsg: 'no route in test' }));
      }
    },
    showToast() {}, showLoading() {}, hideLoading() {},
    navigateTo() {}, redirectTo() {}, setNavigationBarTitle() {}, chooseLocation() {}
  };
  global.getApp = () => ({ globalData: { cart: [] }, pickAddress: () => null, loadAddresses: () => Promise.resolve([]), saveCart() {} });
  config.useMock = false;
  await site.load(true);
  let pageDef = null;
  global.Page = def => { pageDef = def; };
  delete require.cache[require.resolve('../miniprogram/pages/checkout/checkout')];
  require('../miniprogram/pages/checkout/checkout');
  const page = Object.assign({}, pageDef);
  page.data = JSON.parse(JSON.stringify(pageDef.data));
  page.setData = patch => Object.assign(page.data, patch);
  page.settle = items => store.set('settle', { type: 'buyNow', items });
  return page;
}
const item = (id, price, count, weight) => ({ id, name: id, price, count, weight, ship: '', stock: 999 });
const weightValues = extra => Object.assign({ 'shipping.chargeMode': 'weight' }, extra);

test('结算页默认快递：按重量收首重运费', async () => {
  const page = await bootCheckout(weightValues({ 'shipping.delivery': 'both' }));
  page.applySite();
  assert.equal(page.data.canPickDelivery, true);
  assert.equal(page.data.pickupMode, false);
  page.settle([item('WJ-0005', 19.9, 2, '')]);
  page.resolveItems();
  assert.equal(page.data.fee, 8, '2kg 落在首重内');
  assert.equal(page.data.total, '47.80');
});

test('结算页切到自提：运费归零、提示自提免运费', async () => {
  const page = await bootCheckout(weightValues({ 'shipping.delivery': 'both' }));
  page.applySite();
  page.settle([item('WJ-0005', 19.9, 2, '')]);
  page.resolveItems();
  page.chooseDelivery({ currentTarget: { dataset: { v: 'pickup' } } });
  assert.equal(page.data.delivery, 'pickup');
  assert.equal(page.data.pickupMode, true);
  assert.equal(page.data.fee, 0);
  assert.equal(page.data.freeShip, true);
  assert.equal(page.data.feeLabel, '¥0.00（到店自提免运费）');
  assert.equal(page.data.total, '39.80');

  page.chooseDelivery({ currentTarget: { dataset: { v: 'express' } } });
  assert.equal(page.data.fee, 8, '切回快递恢复运费');
});

test('后台只开通一种配送方式时，结算页不显示切换', async () => {
  const express = await bootCheckout({ 'shipping.delivery': 'express' });
  express.applySite();
  assert.equal(express.data.canPickDelivery, false);
  assert.equal(express.data.pickupMode, false);
  assert.equal(express.data.deliveryText, site.get('checkout.delivery'));

  const pickup = await bootCheckout({ 'shipping.delivery': 'pickup' });
  pickup.applySite();
  assert.equal(pickup.data.canPickDelivery, false);
  assert.equal(pickup.data.delivery, 'pickup');
  assert.equal(pickup.data.pickupMode, true);
  pickup.settle([item('WJ-0005', 19.9, 5, '')]);
  pickup.resolveItems();
  assert.equal(pickup.data.fee, 0, '只开通自提时始终免运费');
});
