const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');
const siteCfg = require('../server/site');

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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-km-test-'));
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
  const setSite = (values, auth = BASIC) => req('/admin/api/site', { auth, body: { values } });
  // 按公里计费的公共配置：发货地在上海人民广场，阶梯 3 公里 8 元 / 5 公里 12 元 / 10 公里 20 元
  const DISTANCE = {
    'shipping.chargeMode': 'distance',
    'shipping.originLng': '121.473700', 'shipping.originLat': '31.230400',
    'shipping.tiers': '3=8\n5=12\n10=20',
    'shipping.extraPerKm': '2',
    'shipping.maxFee': '40',
    'shipping.distanceFactor': '1.2'
  };
  const order = async (auth, items, extra = {}) => okData('/api/orders', { auth, body: { items, address: ADDRESS, ...extra } });
  return { req, okData, login, setSite, order, DISTANCE };
}

test('公里阶梯解析：按公里数升序，支持小数与中文分隔符', () => {
  const tiers = siteCfg.parseTiers('10=20\n3.5=9\n5：12');
  assert.deepEqual(tiers, [{ km: 3.5, fee: 900 }, { km: 5, fee: 1200 }, { km: 10, fee: 2000 }]);
  assert.deepEqual(siteCfg.parseTiers(''), []);
  assert.deepEqual(siteCfg.parseTiers('乱七八糟'), []);
});

test('公里阶梯校验：升序、运费不递减、格式必须认得出', () => {
  assert.equal(siteCfg.tiersProblem('3=8\n5=12'), '');
  assert.match(siteCfg.tiersProblem('5=12\n3=8'), /从小到大/);
  assert.match(siteCfg.tiersProblem('3=9\n5=8'), /不能比上一档更便宜/);
  assert.match(siteCfg.tiersProblem('abc'), /公里数=运费/);
});

test('公里计费：阶梯内取该档运费，超出最后一档按每公里加价并封顶', () => {
  const values = { 'shipping.tiers': '3=8\n5=12\n10=20', 'shipping.extraPerKm': '2', 'shipping.maxFee': '40' };
  assert.equal(siteCfg.distanceFee(1, values), 800);
  assert.equal(siteCfg.distanceFee(3, values), 800, '正好等于档位按该档');
  assert.equal(siteCfg.distanceFee(4.2, values), 1200);
  assert.equal(siteCfg.distanceFee(9.9, values), 2000);
  assert.equal(siteCfg.distanceFee(12.1, values), 2000 + 3 * 200, '超出 2.1 公里按 3 公里加价');
  assert.equal(siteCfg.distanceFee(30, values), 4000, '封顶 40 元');
  assert.equal(siteCfg.distanceFee(4.2, { 'shipping.tiers': '' }), 800, '没配阶梯时回落默认运费');
});

test('直线距离与里程系数：人民广场到虹桥机场约 13 公里', () => {
  const km = siteCfg.haversineKm(31.2304, 121.4737, 31.1979, 121.3363);
  assert.ok(km > 12 && km < 15, '实际换算约 13 公里，得到 ' + km);
  assert.ok(siteCfg.billableKm(10, { 'shipping.distanceFactor': '1.2' }) === 12);
  assert.equal(siteCfg.billableKm(10, {}), 12, '缺省系数 1.2');
});

test('后台可保存公里计费配置，并按 schema 校验', async t => {
  const { req, setSite, DISTANCE } = await fixture(t);
  const saved = await setSite(DISTANCE);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data.values['shipping.chargeMode'], 'distance');
  const bad = await setSite({ 'shipping.tiers': '5=12\n3=8' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /从小到大/);
  assert.equal((await setSite({ 'shipping.chargeMode': 'unknown' })).status, 400, '计费方式只能是预设值');
  assert.equal((await setSite({ 'shipping.distanceFactor': '0' })).status, 400, '系数至少 1');
  assert.equal((await setSite({ 'shipping.originLng': '200' })).status, 400, '经度超范围');
});

test('按公里下单：手填公里数按阶梯计运费，订单记下距离', async t => {
  const { login, order, setSite, DISTANCE } = await fixture(t);
  await setSite(DISTANCE);
  const alice = await login('alice');
  const near = await order(alice, [{ id: 'WJ-0005', count: 1 }], { distanceKm: 2 });
  assert.equal(near.fee, 8, '2 公里 × 1.2 系数 = 2.4 公里，落在 3 公里档');
  assert.equal(near.distanceKm, 2.4);
  assert.equal(near.feeMode, 'distance');
  assert.equal(near.distanceSource, 'manual');

  const far = await order(alice, [{ id: 'WJ-0005', count: 1 }], { distanceKm: 8 });
  assert.equal(far.fee, 20, '8 × 1.2 = 9.6 公里，落在 10 公里档');
  assert.equal(far.total, 39.9, '19.9 + 20');
});

test('按公里下单：收货点坐标由服务端自己算距离，客户端传的运费不作数', async t => {
  const { login, order, setSite, DISTANCE } = await fixture(t);
  await setSite(DISTANCE);
  const alice = await login('alice');
  // 收货点距发货地约 1.5 公里（直线），× 1.2 后仍在 3 公里档
  const created = await order(alice, [{ id: 'WJ-0005', count: 1 }], {
    fee: 0.01,
    address: { ...ADDRESS, lat: 31.2400, lng: 121.4800 }
  });
  assert.equal(created.fee, 8);
  assert.equal(created.distanceSource, 'gps');
  assert.ok(created.distanceKm > 1 && created.distanceKm < 2, '得到 ' + created.distanceKm);
  assert.equal(created.address.lat, 31.24, '订单保留收货点坐标');
});

test('按公里下单：既没有坐标也没有公里数时拒绝下单', async t => {
  const { req, login, setSite, DISTANCE } = await fixture(t);
  await setSite(DISTANCE);
  const alice = await login('alice');
  const response = await req('/api/orders', { auth: alice, body: { items: [{ id: 'WJ-0005', count: 1 }], address: ADDRESS } });
  assert.equal(response.status, 400);
  assert.match(response.body.error, /配送距离/);
  const tooFar = await req('/api/orders', { auth: alice, body: { items: [{ id: 'WJ-0005', count: 1 }], address: ADDRESS, distanceKm: 999 } });
  assert.equal(tooFar.status, 400, '超过 500 公里视为无效');
});

test('按公里下单：达到满额包邮仍然整单免运费', async t => {
  const { login, order, setSite, DISTANCE } = await fixture(t);
  await setSite(DISTANCE);
  const alice = await login('alice');
  const big = await order(alice, [{ id: 'WJ-0005', count: 6 }], { distanceKm: 8 }); // 119.4 ≥ 99
  assert.equal(big.fee, 0);
  assert.equal(big.total, 119.4);
});

test('按公里下单：商家没设发货地时可以用手填公里数', async t => {
  const { login, order, setSite, DISTANCE } = await fixture(t);
  const { 'shipping.originLng': lng, 'shipping.originLat': lat, ...noOrigin } = DISTANCE;
  await setSite(noOrigin);
  const alice = await login('alice');
  const created = await order(alice, [{ id: 'WJ-0005', count: 1 }], { distanceKm: 4 });
  assert.equal(created.fee, 12, '4 × 1.2 = 4.8 公里，落在 5 公里档');
});

test('切回按件计费：仍按商品运费累加，距离不再影响金额', async t => {
  const { login, order, setSite, DISTANCE } = await fixture(t);
  await setSite({ ...DISTANCE, 'shipping.chargeMode': 'goods' });
  const alice = await login('alice');
  const created = await order(alice, [{ id: 'WJ-0005', count: 2 }], { distanceKm: 50 });
  assert.equal(created.fee, 8, '按件计费时用默认运费 8 元');
  assert.equal(created.distanceKm, undefined, '按件计费不记录距离');
});

test('收货地址可保存经纬度，并在地址簿中原样返回', async t => {
  const { okData, login } = await fixture(t);
  const alice = await login('alice');
  const saved = await okData('/api/addresses', {
    auth: alice,
    body: { name: 'Buyer', phone: '13800000000', region: ['上海市', '上海市', '黄浦区'], detail: '人民大道 1 号', lat: 31.2304, lng: 121.4737 }
  });
  assert.equal(saved.lat, 31.2304);
  assert.equal(saved.lng, 121.4737);
  const list = await okData('/api/addresses', { auth: alice });
  assert.equal(list[0].lat, 31.2304, '地址簿带出坐标，结算时可自动算距离');
  const clean = await okData('/api/addresses', {
    auth: alice,
    body: { name: 'B', phone: '13900000000', region: ['上海市', '上海市', '黄浦区'], detail: '南京路 2 号', lat: 0, lng: 0 }
  });
  assert.equal(clean.lat, 0, '0,0 视为未标点');
});
