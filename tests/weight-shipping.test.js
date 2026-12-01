const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');
const { SEED_CATS, SEED_GOODS } = require('../server/seed');
const siteCfg = require('../server/site');
const shipping = require('../miniprogram/utils/shipping');

// 按重量计费（顺丰式首重 + 续重）：站点配置、商品重量字段、下单金额与小程序端预估口径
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

async function fixture(t, dbSeed) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-weight-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  if (dbSeed) await fs.writeFile(path.join(dir, 'db.json'), JSON.stringify(dbSeed));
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
  const saveGoods = async (id, patch) => {
    const g = SEED_GOODS.find(x => x.id === id);
    assert.ok(g, '未知种子商品 ' + id);
    return okData('/admin/api/goods', { auth: BASIC, body: {
      id, name: g.name, cat: g.cat, price: g.price, old: g.old, stock: g.stock, sales: g.sales,
      tags: g.tags, em: g.em, bg: g.bg, on: true, ...patch
    } });
  };
  const setSite = (values, auth = BASIC) => req('/admin/api/site', { auth, body: { values } });
  const order = async (auth, items) => okData('/api/orders', { auth, body: { items, address: ADDRESS } });
  return { req, okData, login, saveGoods, setSite, order };
}

const WEIGHT = {
  'shipping.chargeMode': 'weight',
  'shipping.defaultWeight': '1', 'shipping.weightBase': '1', 'shipping.weightBaseFee': '10',
  'shipping.weightStep': '1', 'shipping.weightStepFee': '5'
};

test('重量计费：默认首重 1kg 10 元、续重 1kg 5 元，商品未填重量按默认单件重量', async t => {
  const { login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  assert.equal((await setSite(WEIGHT)).status, 200);

  const one = await order(alice, [{ id: 'WJ-0005', count: 1 }]); // 1kg，首重内
  assert.equal(one.fee, 10);
  assert.equal(one.total, 29.9);
  assert.equal(one.feeMode, 'weight');
  assert.equal(one.totalWeightKg, 1);

  const three = await order(alice, [{ id: 'WJ-0005', count: 3 }]); // 3kg → 10 + 2×5
  assert.equal(three.fee, 20);
  assert.equal(three.total, 79.7);
  assert.equal(three.totalWeightKg, 3);
});

test('重量计费：商品自带重量时按重量 × 数量累加整单总重', async t => {
  const { login, order, saveGoods, setSite } = await fixture(t);
  const alice = await login('alice');
  await setSite(WEIGHT);
  const saved = await saveGoods('WJ-0005', { weight: 2.5 });
  assert.equal(saved.weight, 2.5, '商品投影带出重量');
  assert.equal((await saveGoods('WJ-0007', { weight: 0.4 })).weight, 0.4);

  const single = await order(alice, [{ id: 'WJ-0005', count: 1 }]); // 2.5kg → 10 + 2×5 = 20
  assert.equal(single.fee, 20);
  assert.equal(single.totalWeightKg, 2.5);

  // 2.5 + 0.4 × 2 = 3.3kg → 10 + ceil(2.3) × 5 = 25
  const mixed = await order(alice, [{ id: 'WJ-0005', count: 1 }, { id: 'WJ-0007', count: 2 }]);
  assert.equal(mixed.fee, 25);
  assert.equal(mixed.totalWeightKg, 3.3);
});

test('重量计费：续重单位与首重可调（首重 0.5kg 12 元、每 0.5kg 加 2 元）', async t => {
  const { login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  assert.equal((await setSite({
    ...WEIGHT, 'shipping.weightBase': '0.5', 'shipping.weightBaseFee': '12',
    'shipping.weightStep': '0.5', 'shipping.weightStepFee': '2'
  })).status, 200);

  assert.equal((await order(alice, [{ id: 'WJ-0005', count: 1 }])).fee, 14, '1kg = 0.5 首重 + 1 个续重单位');
  assert.equal((await order(alice, [{ id: 'WJ-0005', count: 2 }])).fee, 18, '2kg = 0.5 首重 + 3 个续重单位');
});

test('重量计费：满额包邮仍然整单免运费，门槛 0 表示不包邮', async t => {
  const { login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  await setSite(WEIGHT);
  const free = await order(alice, [{ id: 'WJ-0005', count: 6 }]); // 119.4 ≥ 99
  assert.equal(free.fee, 0);
  assert.equal(free.total, 119.4);

  assert.equal((await setSite({ 'shipping.freeThreshold': '0' })).status, 200);
  const paid = await order(alice, [{ id: 'WJ-0005', count: 6 }]);
  assert.equal(paid.fee, 35, '6kg → 10 + ceil(5/1)×5');
  assert.equal(paid.total, 154.4);
});

test('重量计费：切回按件计费后重量不再影响金额', async t => {
  const { login, order, saveGoods, setSite } = await fixture(t);
  const alice = await login('alice');
  await saveGoods('WJ-0005', { weight: 3, ship: 2.5 });
  assert.equal((await setSite({ 'shipping.chargeMode': 'goods' })).status, 200);
  const byGoods = await order(alice, [{ id: 'WJ-0005', count: 4 }]);
  assert.equal(byGoods.fee, 2.5, '按件计费时同一商品多件只收一次');
  assert.equal(byGoods.feeMode, undefined);
  assert.equal((await setSite(WEIGHT)).status, 200);
  const byWeight = await order(alice, [{ id: 'WJ-0005', count: 4 }]); // 12kg
  assert.equal(byWeight.fee, 65);
});

test('重量配置校验：商品重量与站点重量参数都必须是合法的 kg 数', async t => {
  const { req, saveGoods, setSite } = await fixture(t);
  assert.equal((await setSite({ 'shipping.weightBase': 'abc' })).status, 400);
  assert.equal((await setSite({ 'shipping.weightBaseFee': '-1' })).status, 400);
  assert.equal((await setSite({ 'shipping.weightStepFee': '1.234' })).status, 400);
  assert.equal((await setSite({ 'shipping.defaultWeight': '1.2345' })).status, 400);
  assert.equal((await setSite({ 'shipping.weightBase': '0' })).status, 200, '0 是合法值（函数内按 1kg 兜底）');
  assert.equal((await req('/admin/api/goods', { auth: BASIC, body: {
    name: 'x', cat: 'fasteners', price: 1, stock: 1, weight: 'abc' } })).status, 400);
  assert.equal((await req('/admin/api/goods', { auth: BASIC, body: {
    name: 'x', cat: 'fasteners', price: 1, stock: 1, weight: -1 } })).status, 400);
  assert.equal((await req('/admin/api/goods', { auth: BASIC, body: {
    name: 'x', cat: 'fasteners', price: 1, stock: 1, weight: '1.2345' } })).status, 400);
  assert.equal((await saveGoods('WJ-0006', { weight: 0.125 })).weight, 0.125);
});

test('老库商品没有重量字段：按重量计费时跟随默认单件重量', async t => {
  const legacyGoods = SEED_GOODS.filter(g => g.id === 'WJ-0005').map(g => {
    const copy = { ...g };
    delete copy.weight;
    return copy;
  });
  const { login, order, okData, setSite } = await fixture(t, { cats: SEED_CATS, goods: legacyGoods, orders: [], site: {}, seq: 9000 });
  const alice = await login('alice');
  await setSite(WEIGHT);
  const legacy = await okData('/api/goods/WJ-0005');
  assert.equal(legacy.weight, '', '老数据对外表现为「跟随默认重量」');
  const created = await order(alice, [{ id: 'WJ-0005', count: 2 }]);
  assert.equal(created.fee, 15, '2kg → 10 + 1×5');
  assert.equal(created.total, 54.8);
});

test('小程序端重量计费与服务端 weightFee 完全一致', () => {
  const cases = [
    ['1', '1', '10', '1', '5'], ['0.5', '0.5', '12', '0.5', '2'],
    ['1', '1', '8', '0.5', '3'], ['2', '1', '9', '1', '4'], ['0', '1', '10', '1', '5']
  ];
  cases.forEach(([base, baseFee, step, stepFee, maxFee]) => {
    const values = {
      'shipping.weightBase': base, 'shipping.weightBaseFee': baseFee,
      'shipping.weightStep': step, 'shipping.weightStepFee': stepFee, 'shipping.maxFee': maxFee
    };
    const cfg = { weightBase: base, weightBaseFee: baseFee, weightStep: step, weightStepFee: stepFee, maxFee };
    [0, 0.3, 1, 1.2, 2.5, 7, 12.75].forEach(kg => {
      assert.equal(shipping.weightFeeCents(kg, cfg), siteCfg.weightFee(kg, values), 'kg=' + kg + ' cfg=' + JSON.stringify(cfg));
    });
  });
  // 首重以内只收首重运费，超出部分向上取整
  assert.equal(shipping.weightFeeCents(0.8, { weightBase: 1, weightBaseFee: 10, weightStep: 1, weightStepFee: 5, maxFee: 0 }), 1000);
  assert.equal(shipping.weightFeeCents(1.01, { weightBase: 1, weightBaseFee: 10, weightStep: 1, weightStepFee: 5, maxFee: 0 }), 1500, '超出 0.01kg 也按一个续重单位');
});
test('默认计费方式为按重量：站点没有 chargeMode 时按整单总重收费', async t => {
  const { login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  // 没有写 chargeMode：默认就是 weight，首重 2kg 8 元、每续重 1kg 2 元
  const two = await order(alice, [{ id: 'WJ-0005', count: 2 }]); // 2kg，首重内
  assert.equal(two.feeMode, 'weight');
  assert.equal(two.fee, 8);
  assert.equal(two.total, 47.8);
  const three = await order(alice, [{ id: 'WJ-0005', count: 3 }]); // 3kg → 8 + 1×2
  assert.equal(three.fee, 10, '2kg 首重 8 元，超出 1kg 加 2 元');
  assert.equal(three.totalWeightKg, 3);

  // 后台显式切回按件计费后，仍按商品运费收取
  assert.equal((await setSite({ 'shipping.chargeMode': 'goods' })).status, 200);
  const byGoods = await order(alice, [{ id: 'WJ-0005', count: 2 }]);
  assert.equal(byGoods.fee, 8);
  assert.equal(byGoods.feeMode, undefined, '按件计费不带 feeMode');
});