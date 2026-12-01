const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');
const { SEED_CATS, SEED_GOODS } = require('../server/seed');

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
  const order = async (auth, items) => okData('/api/orders', { auth, body: { items, address: ADDRESS } });
  return { req, okData, login, saveGoods, setSite, order };
}

test('默认运费：未单独设置运费的订单仍是满 99 包邮、否则 8 元', async t => {
  const { login, order, setSite } = await fixture(t);
  const alice = await login('alice');
  // 站点默认计费方式已改为按重量，这里显式切回按件计费验证商品级运费
  assert.equal((await setSite({ 'shipping.chargeMode': 'goods' })).status, 200);
  const small = await order(alice, [{ id: 'WJ-0005', count: 2 }]); // 19.9 × 2 = 39.8
  assert.equal(small.fee, 8);
  assert.equal(small.total, 47.8);
  const big = await order(alice, [{ id: 'WJ-0005', count: 6 }]); // 119.4 ≥ 99
  assert.equal(big.fee, 0);
  assert.equal(big.total, 119.4);
});

test('后台给单个商品设运费：按商品收费、多件只收一次、多商品累加', async t => {
  const { login, order, saveGoods, okData, setSite } = await fixture(t);
  const alice = await login('alice');
  assert.equal((await setSite({ 'shipping.chargeMode': 'goods' })).status, 200);

  const saved = await saveGoods('WJ-0005', { ship: 2.5 });
  assert.equal(saved.ship, 2.5, '保存后返回该商品运费');
  assert.equal((await okData('/api/goods/WJ-0005')).ship, 2.5, '商品投影带出运费');

  const single = await order(alice, [{ id: 'WJ-0005', count: 1 }]);
  assert.equal(single.fee, 2.5);
  assert.equal(single.total, 22.4);

  const multi = await order(alice, [{ id: 'WJ-0005', count: 3 }]);
  assert.equal(multi.fee, 2.5, '同一商品多件只收一次该商品运费');
  assert.equal(multi.total, 62.2);

  // 两种商品：WJ-0005 运费 2.5，WJ-0007 未设置 → 跟随默认 8
  const two = await order(alice, [{ id: 'WJ-0005', count: 1 }, { id: 'WJ-0007', count: 1 }]);
  assert.equal(two.fee, 10.5);
  assert.equal(two.total, 46.2);
});

test('商品运费可以设为 0（该商品免运费），留空则跟随默认', async t => {
  const { login, order, saveGoods, setSite } = await fixture(t);
  const alice = await login('alice');
  assert.equal((await setSite({ 'shipping.chargeMode': 'goods' })).status, 200);
  await saveGoods('WJ-0005', { ship: 0 });
  const free = await order(alice, [{ id: 'WJ-0005', count: 2 }]);
  assert.equal(free.fee, 0, '运费 0 的商品不收运费');
  assert.equal(free.total, 39.8);

  const cleared = await saveGoods('WJ-0005', { ship: '' });
  assert.equal(cleared.ship, '', '留空表示跟随默认');
  const follow = await order(alice, [{ id: 'WJ-0005', count: 2 }]);
  assert.equal(follow.fee, 8);
});

test('站点默认运费与包邮门槛可改：默认运费改为 12 元、门槛改为 0 表示不包邮', async t => {
  const { login, order, saveGoods, setSite } = await fixture(t);
  const alice = await login('alice');

  assert.equal((await setSite({ 'shipping.chargeMode': 'goods' })).status, 200);
  assert.equal((await setSite({ 'shipping.defaultFee': '12' })).status, 200);
  const raised = await order(alice, [{ id: 'WJ-0007', count: 1 }]); // 15.8
  assert.equal(raised.fee, 12);
  assert.equal(raised.total, 27.8);

  assert.equal((await setSite({ 'shipping.freeThreshold': '0' })).status, 200);
  await saveGoods('WJ-0005', { ship: 2.5 });
  const noFree = await order(alice, [{ id: 'WJ-0005', count: 6 }]); // 119.4
  assert.equal(noFree.fee, 2.5, '门槛为 0 时不再整单包邮');
  assert.equal(noFree.total, 121.9);

  assert.equal((await setSite({ 'shipping.freeThreshold': '999' })).status, 200);
  const highLine = await order(alice, [{ id: 'WJ-0005', count: 6 }]);
  assert.equal(highLine.fee, 2.5, '未达新的包邮门槛照常收运费');
});

test('运费配置校验：站点值与商品运费都必须是合法的元金额', async t => {
  const { req, saveGoods, setSite } = await fixture(t);
  assert.equal((await setSite({ 'shipping.defaultFee': '-1' })).status, 400);
  assert.equal((await setSite({ 'shipping.defaultFee': 'abc' })).status, 400);
  assert.equal((await setSite({ 'shipping.freeThreshold': '9.999' })).status, 400);
  assert.equal((await setSite({ 'shipping.defaultFee': '0' })).status, 200, '0 是合法值');
  assert.equal((await req('/admin/api/goods', { auth: BASIC, body: {
    name: 'x', cat: 'fasteners', price: 1, stock: 1, ship: 'abc' } })).status, 400);
  assert.equal((await req('/admin/api/goods', { auth: BASIC, body: {
    name: 'x', cat: 'fasteners', price: 1, stock: 1, ship: -1 } })).status, 400);
  const saved = await saveGoods('WJ-0006', { ship: 1.5 });
  assert.equal(saved.ship, 1.5);
});

test('老库商品没有运费字段时照常下单，按站点默认运费收取', async t => {
  const legacyGoods = SEED_GOODS.filter(g => g.id === 'WJ-0005').map(g => {
    const copy = { ...g };
    delete copy.ship;
    return copy;
  });
  const { login, order, okData, setSite } = await fixture(t, { cats: SEED_CATS, goods: legacyGoods, orders: [], site: {}, seq: 9000 });
  const alice = await login('alice');
  assert.equal((await setSite({ 'shipping.chargeMode': 'goods' })).status, 200);
  const legacy = await okData('/api/goods/WJ-0005');
  assert.equal(legacy.ship, '', '老数据对外表现为「跟随默认」');
  const created = await order(alice, [{ id: 'WJ-0005', count: 2 }]);
  assert.equal(created.fee, 8);
  assert.equal(created.total, 47.8);
});
