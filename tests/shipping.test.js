const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');
const { SEED_CATS, SEED_GOODS } = require('../server/seed');
const siteCfg = require('../server/site');

// 运费只有一种口径：按重量（首重 + 续重）整单收一次，另加免运费金额与自提免运费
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-ship-test-'));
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
  // 按种子商品整体回存，只覆盖个别字段（后台保存接口要求完整字段）
  const saveGoods = async (id, patch) => {
    const g = SEED_GOODS.find(x => x.id === id);
    assert.ok(g, '未知种子商品 ' + id);
    return okData('/admin/api/goods', { auth: BASIC, body: {
      id, name: g.name, cat: g.cat, price: g.price, old: g.old, stock: g.stock, sales: g.sales,
      tags: g.tags, em: g.em, bg: g.bg, on: true, ...patch
    } });
  };
  const setSite = (values, auth = BASIC) => req('/admin/api/site', { auth, body: { values } });
  const order = (auth, items, extra) => okData('/api/orders', { auth, body: { items, address: ADDRESS, ...extra } });
  return { req, okData, login, saveGoods, setSite, order };
}

test('默认运费：未做任何设置时按重量，首重 2kg 8 元、每续重 1kg 2 元', async t => {
  const { login, order } = await fixture(t);
  const alice = await login('alice');

  const small = await order(alice, [{ id: 'WJ-0005', count: 2 }]); // 默认单件 1kg → 2kg，落在首重内
  assert.equal(small.fee, 8);
  assert.equal(small.total, 47.8);
  assert.equal(small.feeMode, 'weight');
  assert.equal(small.totalWeightKg, 2);

  const bigger = await order(alice, [{ id: 'WJ-0005', count: 3 }]); // 3kg → 8 + 1×2
  assert.equal(bigger.fee, 10);
  assert.equal(bigger.total, 69.7);

  const over = await order(alice, [{ id: 'WJ-0005', count: 6 }]); // 119.4 元 ≥ 99 → 整单免运费
  assert.equal(over.fee, 0);
  assert.equal(over.total, 119.4);
});

test('运费按整单总重收取：多商品重量累加、只看总重不看件数', async t => {
  const { login, order, saveGoods } = await fixture(t);
  const alice = await login('alice');
  await saveGoods('WJ-0005', { weight: 1.5 });
  await saveGoods('WJ-0007', { weight: 0.4 });

  const single = await order(alice, [{ id: 'WJ-0005', count: 1 }]); // 1.5kg，首重内
  assert.equal(single.fee, 8);
  assert.equal(single.totalWeightKg, 1.5);

  // 1.5 + 0.4 × 4 = 3.1kg → 8 + ceil(1.1) × 2
  const mixed = await order(alice, [{ id: 'WJ-0005', count: 1 }, { id: 'WJ-0007', count: 4 }]);
  assert.equal(mixed.fee, 12);
  assert.equal(mixed.totalWeightKg, 3.1);
  assert.equal(mixed.total, 95.1);
});

test('后台可改首重与续重：首重 1kg 10 元、每续重 0.5kg 3 元', async t => {
  const { login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  assert.equal((await setSite({
    'shipping.weightBase': '1', 'shipping.weightBaseFee': '10',
    'shipping.weightStep': '0.5', 'shipping.weightStepFee': '3'
  })).status, 200);

  const one = await order(alice, [{ id: 'WJ-0005', count: 1 }]); // 1kg，首重内
  assert.equal(one.fee, 10);
  const two = await order(alice, [{ id: 'WJ-0005', count: 2 }]); // 2kg → 10 + 2 个续重单位
  assert.equal(two.fee, 16);
  const three = await order(alice, [{ id: 'WJ-0005', count: 3 }]); // 3kg → 10 + 4 个续重单位
  assert.equal(three.fee, 22);
});

test('运费封顶：设了上限就按上限收，填 0 表示不封顶', async t => {
  const { login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  assert.equal((await setSite({ 'shipping.maxFee': '30', 'shipping.freeThreshold': '0' })).status, 200);

  const light = await order(alice, [{ id: 'WJ-0005', count: 3 }]); // 3kg → 10 元，未到封顶
  assert.equal(light.fee, 10);

  const heavy = await order(alice, [{ id: 'WJ-0005', count: 90 }]); // 90kg → 远超上限
  assert.equal(heavy.fee, 30, '超过封顶后只收封顶金额');

  assert.equal((await setSite({ 'shipping.maxFee': '0' })).status, 200);
  const uncapped = await order(alice, [{ id: 'WJ-0005', count: 90 }]); // 90kg → 8 + 88×2
  assert.ok(uncapped.fee > 30, '填 0 表示不封顶');
});

test('免运费金额可改：门槛 0 表示快递也不包邮，调高后未达门槛照常收运费', async t => {
  const { login, order, setSite } = await fixture(t);
  const alice = await login('alice');

  assert.equal((await setSite({ 'shipping.freeThreshold': '0' })).status, 200);
  const noFree = await order(alice, [{ id: 'WJ-0005', count: 6 }]); // 119.4 元
  assert.equal(noFree.fee, 16, '门槛为 0 时按重量照常收费（6kg → 8 + 4×2）');
  assert.equal(noFree.total, 135.4);

  assert.equal((await setSite({ 'shipping.freeThreshold': '999' })).status, 200);
  const highLine = await order(alice, [{ id: 'WJ-0005', count: 6 }]);
  assert.equal(highLine.fee, 16, '未达新的免运费金额照常收运费');
});

test('运费配置校验：站点重量参数必须是合法的 kg / 元金额，已下线的计费方式字段被拒绝', async t => {
  const { req, setSite } = await fixture(t);
  assert.equal((await setSite({ 'shipping.weightBase': '-1' })).status, 400);
  assert.equal((await setSite({ 'shipping.weightStepFee': 'abc' })).status, 400);
  assert.equal((await setSite({ 'shipping.freeThreshold': '9.999' })).status, 400);
  assert.equal((await setSite({ 'shipping.maxFee': '0' })).status, 200, '0 是合法值');
  assert.equal((await setSite({ 'shipping.weightBase': '0' })).status, 200, '0 是合法值（函数内按 1kg 兜底）');
  // 按件 / 按公里计费的字段已整体下线
  for (const key of ['shipping.chargeMode', 'shipping.defaultFee', 'shipping.tiers', 'shipping.originLng', 'shipping.extraPerKm', 'shipping.distanceFactor']) {
    assert.equal((await setSite({ [key]: '1' })).status, 400, key + ' 应已下线');
  }
  assert.equal((await req('/admin/api/goods', { auth: BASIC, body: {
    name: 'x', cat: 'fasteners', price: 1, stock: 1, weight: 'abc' } })).status, 400);
});

test('老库商品没有重量字段时照常下单，按默认单件重量计算', async t => {
  const legacyGoods = SEED_GOODS.filter(g => g.id === 'WJ-0005').map(g => {
    const copy = { ...g };
    delete copy.weight;
    return copy;
  });
  const { login, order, okData } = await fixture(t, { cats: SEED_CATS, goods: legacyGoods, orders: [], site: {}, seq: 9000 });
  const alice = await login('alice');
  const legacy = await okData('/api/goods/WJ-0005');
  assert.equal(legacy.weight, '', '老数据对外表现为「跟随默认单件重量」');
  const created = await order(alice, [{ id: 'WJ-0005', count: 3 }]);
  assert.equal(created.fee, 10, '3 × 默认 1kg → 8 + 2');
  assert.equal(created.total, 69.7);
});

test('站点配置不再对外暴露按件 / 按公里参数，只留按重量相关项', () => {
  const keys = Object.keys(siteCfg.SITE_DEFAULTS).filter(k => k.startsWith('shipping.')).sort();
  assert.deepEqual(keys, [
    'shipping.defaultWeight', 'shipping.delivery', 'shipping.freeThreshold', 'shipping.maxFee',
    'shipping.weightBase', 'shipping.weightBaseFee', 'shipping.weightStep', 'shipping.weightStepFee'
  ]);
  assert.equal(typeof siteCfg.parseTiers, 'undefined');
  assert.equal(typeof siteCfg.distanceFee, 'undefined');
  assert.equal(typeof siteCfg.haversineKm, 'undefined');
});
