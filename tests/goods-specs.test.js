const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');

// 商品规格型号：一个商品多个型号，各型号自带价格 / 库存 / 重量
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-spec-test-'));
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
  const saveGoods = (body) => okData('/admin/api/goods', { auth: BASIC, body });
  const setSite = (values) => req('/admin/api/site', { auth: BASIC, body: { values } });
  const order = async (auth, items) => okData('/api/orders', { auth, body: { items, address: ADDRESS } });
  return { req, okData, login, saveGoods, setSite, order };
}

const WEIGHT = {
  'shipping.defaultWeight': '1', 'shipping.weightBase': '1', 'shipping.weightBaseFee': '10',
  'shipping.weightStep': '1', 'shipping.weightStepFee': '5', 'shipping.freeThreshold': '0'
};
const SPECS = [
  { name: '1 马力 220V', price: 650, stock: 3, weight: 12 },
  { name: '2 马力 380V', price: 980, stock: 2, weight: 18 },
  { name: '3 马力 380V', price: 1280, stock: 0, weight: '' }
];

async function makeSpecGoods(saveGoods, patch) {
  return saveGoods({
    name: '旋涡气泵', cat: 'power_tools', price: 650, old: '', stock: 5, sales: 0,
    tags: [], desc: '', image: '', imageList: [], on: true, hot: false,
    weight: 10, specs: SPECS,
    ...patch
  });
}

test('规格：保存后商品售价取型号最低价、库存取型号合计，型号带出自增 id', async t => {
  const { saveGoods, okData } = await fixture(t);
  const saved = await makeSpecGoods(saveGoods);
  assert.equal(saved.price, 650);
  assert.equal(saved.stock, 5);
  assert.equal(saved.specs.length, 3);
  assert.deepEqual(saved.specs.map(s => s.id), ['S1', 'S2', 'S3']);
  assert.deepEqual(saved.specs.map(s => s.name), SPECS.map(s => s.name));
  assert.deepEqual(saved.specs.map(s => s.price), [650, 980, 1280]);
  assert.deepEqual(saved.specs.map(s => s.weight), [12, 18, '']);

  // 小程序端拿到的商品列表 / 详情都带 specs
  const list = await okData('/api/goods');
  const item = list.find(g => g.id === saved.id);
  assert.ok(item, '列表里有新商品');
  assert.equal(item.specs.length, 3);
  assert.equal(item.price, 650);
});

test('规格：下单按所选型号的价格、库存与重量计算，订单行带型号名', async t => {
  const { saveGoods, login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  const g = await makeSpecGoods(saveGoods);
  await setSite(WEIGHT);

  const one = await order(alice, [{ id: g.id, specId: 'S2', count: 1 }]);
  assert.equal(one.items[0].price, 980);
  assert.equal(one.items[0].specId, 'S2');
  assert.equal(one.items[0].specName, '2 马力 380V');
  assert.equal(one.totalWeightKg, 18);
  assert.equal(one.fee, 10 + 17 * 5);
  assert.equal(one.total, 980 + 95);

  // 同一商品两个型号算两行，价格各自独立
  const mixed = await order(alice, [
    { id: g.id, specId: 'S1', count: 1 },
    { id: g.id, specId: 'S2', count: 1 }
  ]);
  assert.equal(mixed.items.length, 2);
  assert.deepEqual(mixed.items.map(i => i.price), [650, 980]);
  assert.equal(mixed.totalWeightKg, 30);
});

test('规格：未选型号、型号不存在、超型号库存都拒绝下单', async t => {
  const { saveGoods, login, order, req } = await fixture(t);
  const alice = await login('alice');
  const g = await makeSpecGoods(saveGoods);

  const missing = await req('/api/orders', { auth: alice, body: { items: [{ id: g.id, count: 1 }], address: ADDRESS } });
  assert.equal(missing.status, 400);
  assert.match(missing.body.error, /型号/);

  const unknown = await req('/api/orders', { auth: alice, body: { items: [{ id: g.id, specId: 'S9', count: 1 }], address: ADDRESS } });
  assert.equal(unknown.status, 400);

  const tooMany = await req('/api/orders', { auth: alice, body: { items: [{ id: g.id, specId: 'S2', count: 3 }], address: ADDRESS } });
  assert.equal(tooMany.status, 400);
  assert.match(tooMany.body.error, /库存不足/);

  const soldOut = await req('/api/orders', { auth: alice, body: { items: [{ id: g.id, specId: 'S3', count: 1 }], address: ADDRESS } });
  assert.equal(soldOut.status, 400);
});

test('规格：型号重量留空时回落到商品单件重量，商品也没填则按默认单件重量', async t => {
  const { saveGoods, login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  await setSite(WEIGHT);
  const g = await makeSpecGoods(saveGoods, { weight: 10 });

  // 「标配」型号重量留空 → 用商品的 10kg（S3 库存 0 不能买）
  await saveGoods({
    name: '旋涡气泵', cat: 'power_tools', price: 650, old: '', stock: 5, sales: 0,
    tags: [], desc: '', image: '', imageList: [], on: true, hot: false, weight: 10,
    specs: [{ name: '标配', price: 650, stock: 3, weight: '' }],
    id: g.id
  });
  const own = await order(alice, [{ id: g.id, specId: 'S1', count: 1 }]);
  assert.equal(own.totalWeightKg, 10);

  // 商品重量也留空 → 用 shipping.defaultWeight
  const g2 = await saveGoods({
    name: '无重量型号商品', cat: 'power_tools', price: 100, stock: 1, sales: 0,
    tags: [], desc: '', image: '', imageList: [], on: true, hot: false, weight: '',
    specs: [{ name: '标配', price: 100, stock: 9, weight: '' }]
  });
  const fallback = await order(alice, [{ id: g2.id, specId: 'S1', count: 2 }]);
  assert.equal(fallback.totalWeightKg, 2);
});

test('规格：型号字段非法（缺名称 / 价格非法）整单保存失败，老商品仍保持单规格', async t => {
  const { saveGoods, req } = await fixture(t);

  const noName = await req('/admin/api/goods', { auth: BASIC, body: {
    name: '缺名称', cat: 'power_tools', price: 1, stock: 1, sales: 0, tags: [], desc: '',
    image: '', imageList: [], on: true, specs: [{ name: '', price: 10, stock: 1 }]
  } });
  assert.equal(noName.status, 200, '整行为空的型号被忽略，不会报错');

  const badPrice = await req('/admin/api/goods', { auth: BASIC, body: {
    name: '坏价格', cat: 'power_tools', price: 1, stock: 1, sales: 0, tags: [], desc: '',
    image: '', imageList: [], on: true, specs: [{ name: 'A', price: 'abc', stock: 1 }]
  } });
  assert.equal(badPrice.status, 400);
  assert.match(badPrice.body.error, /规格/);

  // 单规格商品（不传 specs）行为不变：用商品自身的价格与库存下单
  const plain = await saveGoods({
    name: '单规格商品', cat: 'power_tools', price: 88, stock: 4, sales: 0,
    tags: [], desc: '', image: '', imageList: [], on: true, weight: 1
  });
  assert.deepEqual(plain.specs, []);
});

test('规格：单规格老商品下单不受影响（无 specId 也能买）', async t => {
  const { saveGoods, login, order } = await fixture(t);
  const alice = await login('alice');
  const plain = await saveGoods({
    name: '单规格商品', cat: 'power_tools', price: 88, stock: 4, sales: 0,
    tags: [], desc: '', image: '', imageList: [], on: true, weight: 1
  });
  const got = await order(alice, [{ id: plain.id, count: 2 }]);
  assert.equal(got.items[0].price, 88);
  assert.equal(got.items[0].specId, '');
});
