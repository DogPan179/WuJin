const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('./index');

const APPID = 'wx-fixture';
const ENV = { WX_APPID: APPID, WX_APP_SECRET: 'fixture-not-a-real-secret', SESSION_SECRET: 'test-only-012345678901234567890123456789',
  ADMIN_USER: 'shop', ADMIN_PASSWORD: 'test-only-1234567890', MOCK_PAY: '1', PUBLIC_ORIGIN: 'https://shop.example.test' };
const BASIC = 'Basic ' + Buffer.from(ENV.ADMIN_USER + ':' + ENV.ADMIN_PASSWORD).toString('base64');
const ADDRESS = { name: 'Buyer', phone: '13800000000', text: 'Example address' };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/q6wAAAAASUVORK5CYII=';
const orderBody = { items: [{ id: 'WJ-0005', count: 2, price: 0.01 }], address: ADDRESS, total: 0.01, customerId: 'seed' };
const fakePayment = {
  async code2session(code, appid, secret) {
    assert.equal(appid, APPID);
    assert.equal(secret, ENV.WX_APP_SECRET);
    if (!['alice', 'bob', 'alice_again'].includes(code)) {
      throw Object.assign(new Error('private upstream failure'), { code: 'WX_LOGIN_REJECTED' });
    }
    return 'openid_' + (code === 'alice_again' ? 'alice' : code);
  },
  isReady: () => true,
  cfg: () => ({ appid: APPID, mchid: 'merchant-fixture' }),
  jsapi: async () => ({ package: 'prepay_id=test' }),
  verifyNotify(headers, raw) {
    if (headers['wechatpay-signature'] !== 'fixture') throw new Error('signature missing');
    return JSON.parse(raw);
  },
  decryptResource: value => value
};

async function fixture(t, secretEnv = {}, payment = fakePayment) {
  const dir = secretEnv.DATA_DIR || await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-server-test-'));
  if (!secretEnv.DATA_DIR) t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const server = createServer({ env: { ...ENV, ...secretEnv, DATA_DIR: dir }, payment });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const close = () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  t.after(close);
  async function req(url, { auth, body, method = body === undefined ? 'GET' : 'POST', headers } = {}) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + url, { method, redirect: 'manual',
      headers: { ...(auth ? { Authorization: auth } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const type = response.headers.get('content-type');
    return { status: response.status, headers: response.headers, body: type?.includes('application/json') ? await response.json() : await response.text() };
  }
  const login = async code => {
    const response = await req('/api/auth/login', { body: { code } });
    assert.equal(response.status, 200);
    assert.equal(response.body.data.expiresIn, 86400);
    return 'Bearer ' + response.body.data.token;
  };
  const order = async (auth, body = orderBody) => {
    const response = await req('/api/orders', { auth, body });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data;
  };
  return { req, login, order, dir, close };
}

test('public routes expose active catalog and health without admin data', async t => {
  const { req } = await fixture(t);
  const health = await req('/api/ping');
  assert.deepEqual(health.body.data, { mode: 'mock', mock: true });
  assert.equal(health.headers.has('access-control-allow-origin'), false);
  const list = (await req('/api/goods?ids=WJ-0001,WJ-0015')).body.data;
  assert.deepEqual(list.map(g => g.id), ['WJ-0001']);
  assert.equal((await req('/api/goods/WJ-0015')).status, 404);
  const cats = (await req('/api/categories')).body.data;
  const cat = cats.find(c => c.key === 'power_tools');
  assert.equal((await req('/admin/api/categories', { auth: BASIC, body: { ...cat, on: false } })).status, 200);
  assert.equal((await req('/api/goods/WJ-0001')).status, 404);
  assert.equal((await req('/api/categories')).body.data.some(c => c.key === 'power_tools'), false);
  assert.equal((await req('/admin/api/goods/WJ-0001', { auth: BASIC })).status, 200);
  assert.equal((await req('/admin/api/goods/WJ-0015', { auth: BASIC })).status, 200);
  assert.equal((await req('/data/db.json')).status, 404);
  assert.equal((await req('/server/.env')).status, 404);
});

test('admin Basic is required and cross-origin writes are rejected', async t => {
  const { req, login } = await fixture(t);
  for (const url of ['/admin', '/admin/', '/admin/assets/admin.js', '/admin/api/orders', '/docs/design/']) {
    const response = await req(url);
    assert.equal(response.status, 401, url);
    assert.match(response.headers.get('www-authenticate'), /^Basic /);
  }
  for (const url of ['/api/categories', '/api/goods', '/api/upload', '/api/orders/example/ship']) {
    assert.equal((await req(url, { body: {} })).status, 401);
  }
  const token = await login('alice');
  assert.equal((await req('/admin/api/orders', { auth: token })).status, 401);
  assert.equal((await req('/admin/', { auth: BASIC })).status, 200);
  assert.equal((await req('/admin/api/orders', { auth: BASIC })).body.data.length > 0, true);
  assert.equal((await req('/admin/api/goods/WJ-0001/status', { auth: BASIC, body: { on: false }, headers: { Origin: 'https://unrelated.example.test' } })).status, 403);
  assert.equal((await req('/admin/api/goods/WJ-0001/status', { auth: BASIC, body: { on: false }, headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await req('/admin/api/goods/WJ-0001/status', { auth: BASIC, body: { on: false }, headers: { Origin: ENV.PUBLIC_ORIGIN, 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
  assert.equal((await req('/admin/api/goods/WJ-0001/status', { auth: BASIC, body: { on: true }, headers: { 'Content-Type': 'text/plain' } })).status, 415);
});

test('WeChat bearer orders use server pricing, ownership and state transitions', async t => {
  const { req, login, order } = await fixture(t);
  const rejected = await req('/api/auth/login', { body: { code: 'invalid' } });
  assert.equal(rejected.status, 401);
  assert.doesNotMatch(rejected.body.error, /private upstream/);
  const alice = await login('alice');
  const bob = await login('bob');
  assert.equal((await req('/api/orders')).status, 401);
  const tampered = alice.slice(0, 8) + (alice[8] === 'A' ? 'B' : 'A') + alice.slice(9);
  assert.equal((await req('/api/orders', { auth: tampered })).status, 401);
  assert.deepEqual((await req('/api/orders?customerId=seed', { auth: alice })).body.data, []);
  const created = await order(alice);
  assert.equal(created.items[0].price, 19.9);
  assert.equal(created.total, 47.8);
  assert.equal(created.fee, 8);
  assert.equal(created.mode, 'mock');
  assert.equal(created.customerId, undefined);
  assert.equal(created.owner, undefined);
  const url = '/api/orders/' + created.id;
  assert.equal((await req(url, { auth: bob })).status, 404);
  for (const action of ['pay', 'mock-notify', 'cancel', 'confirm']) {
    assert.equal((await req(url + '/' + action, { auth: bob, body: {} })).status, 404);
  }
  assert.equal((await req(url + '/ship', { auth: alice, body: { express: '1234' } })).status, 401);
  assert.deepEqual((await req('/api/orders?customerId=' + created.id, { auth: bob })).body.data, []);
  assert.equal((await req(url, { auth: await login('alice_again') })).body.data.id, created.id);
  const duplicate = { ...orderBody, items: Array.from({ length: 2 }, () => ({ id: 'WJ-0007', count: 4 })) };
  assert.equal((await req('/api/orders', { auth: alice, body: duplicate })).status, 400);
  assert.equal((await req('/api/orders', { auth: alice, body: { ...orderBody, items: [{ id: 'WJ-0005', count: '2' }] } })).status, 400);
  assert.equal((await req(url + '/pay', { auth: alice, body: { code: 'bob' } })).body.data.mode, 'mock');
  assert.equal((await req(url + '/mock-notify', { auth: alice, body: {} })).body.data.status, 'paid');
  assert.equal((await req(url + '/mock-notify', { auth: alice, body: {} })).body.data.status, 'paid');
  assert.equal((await req(url + '/cancel', { auth: alice, body: {} })).status, 409);
  assert.equal((await req('/admin' + url + '/ship', { auth: BASIC, body: { express: '1234' } })).body.data.status, 'shipped');
  assert.equal((await req(url + '/confirm', { auth: alice, body: {} })).body.data.status, 'done');
  const next = await order(alice);
  assert.equal((await req('/api/orders/' + next.id + '/cancel', { auth: alice, body: {} })).body.data.status, 'closed');
  assert.equal((await req('/api/orders/' + next.id + '/mock-notify', { auth: alice, body: {} })).status, 409);
});

test('upload permits raster images only and public access requires active listing', async t => {
  const { req } = await fixture(t);
  const forged = { name: 'x.html', data: 'data:image/png;base64,' + Buffer.from('<script></script>').toString('base64') };
  assert.equal((await req('/admin/api/upload', { auth: BASIC, body: forged })).status, 400);
  const response = await req('/admin/api/upload', { auth: BASIC, body: { name: '../x.html', data: 'data:image/png;base64,' + PNG } });
  assert.equal(response.status, 200);
  const url = response.body.data.url;
  assert.match(url, /^\/uploads\/[0-9a-f]+\.png$/);
  assert.equal((await req(url)).status, 404);
  assert.equal((await req('/admin' + url)).status, 401);
  assert.equal((await req('/admin' + url, { auth: BASIC })).headers.get('content-type'), 'image/png');
  assert.equal((await req('/admin/api/goods', { auth: BASIC, body: { id: 'image-fixture', name: 'Image fixture', cat: 'power_tools', price: 2, image: url } })).status, 200);
  assert.equal((await req(url)).status, 200);
  await req('/admin/api/goods/image-fixture/status', { auth: BASIC, body: { on: false } });
  assert.equal((await req(url)).status, 404);
});

test('payment modes cannot convert persisted orders and real callbacks match the original payer', async t => {
  let jsapi;
  const mock = await fixture(t);
  const alice = await mock.login('alice');
  const mockId = (await mock.order(alice)).id;
  assert.equal((await mock.req('/api/pay/notify', { body: {} })).status, 404);
  await mock.close();
  const real = await fixture(t, { MOCK_PAY: '0', DATA_DIR: mock.dir }, { ...fakePayment,
    jsapi: async input => { jsapi = input; return fakePayment.jsapi(input); }
  });
  assert.equal((await real.req('/api/orders/' + mockId + '/pay', { auth: alice, body: {} })).status, 409);
  assert.equal((await real.req('/api/orders/' + mockId + '/mock-notify', { auth: alice, body: {} })).status, 404);
  const created = await real.order(alice);
  const url = '/api/orders/' + created.id;
  const body = { event_type: 'TRANSACTION.SUCCESS', resource: {
    appid: APPID, mchid: 'merchant-fixture', out_trade_no: created.id, trade_state: 'SUCCESS', trade_type: 'JSAPI',
    payer: { openid: 'openid_alice' }, amount: { currency: 'CNY', total: 4780 }, transaction_id: 'transaction-fixture'
  } };
  const notify = (payload, signature = 'fixture') => real.req('/api/pay/notify', { body: payload, headers: { 'Wechatpay-Signature': signature } });
  assert.equal((await notify(body)).status, 400);
  assert.equal((await real.req(url + '/mock-notify', { auth: alice, body: {} })).status, 404);
  assert.equal((await real.req(url + '/pay', { auth: alice, body: { code: 'bob', amount: 0.01 } })).body.data.mode, 'real');
  assert.equal(jsapi.openid, 'openid_alice');
  assert.equal(jsapi.amountYuan, 47.8);
  assert.equal((await notify(body, 'wrong')).status, 400);
  assert.equal((await notify({ ...body, resource: { ...body.resource, payer: { openid: 'openid_bob' } } })).status, 400);
  assert.equal((await notify({ ...body, resource: { ...body.resource, amount: { currency: 'CNY', total: 1 } } })).status, 400);
  assert.equal((await real.req(url + '/cancel', { auth: alice, body: {} })).status, 409);
  assert.equal((await notify(body)).status, 200);
  assert.equal((await notify(body)).status, 200);
  assert.equal((await real.req(url, { auth: alice })).body.data.status, 'paid');
  await real.close();
  const next = await fixture(t, { DATA_DIR: mock.dir });
  assert.equal((await next.req(url + '/mock-notify', { auth: alice, body: {} })).status, 404);
  assert.equal((await next.req(url, { auth: alice })).body.data.status, 'paid');
});

test('missing configuration fails closed and damaged data is not overwritten', async t => {
  const { req, dir } = await fixture(t, { WX_APP_SECRET: '', SESSION_SECRET: '', ADMIN_USER: '', ADMIN_PASSWORD: '', MOCK_PAY: '' });
  assert.equal((await req('/api/auth/login', { body: { code: 'alice' } })).status, 503);
  assert.equal((await req('/admin/')).status, 503);
  assert.equal((await req('/api/ping')).body.data.mode, 'disabled');
  const file = path.join(dir, 'db.json');
  await fs.writeFile(file, '{ damaged');
  assert.throws(() => createServer({ env: { ...ENV, DATA_DIR: dir } }));
  assert.equal(await fs.readFile(file, 'utf8'), '{ damaged');
  assert.throws(() => createServer({ env: { ...ENV, DATA_DIR: './data' } }), /absolute/);
});

test('site copy is publicly readable but only editable by the shop admin', async t => {
  const { req, dir, close } = await fixture(t);
  const open = (await req('/api/site')).body.data;
  assert.equal(open.values['brand.name'], '五金商城');
  assert.equal(open.values['home.bannerTitle'], '满 99 包邮 · 新客立减 10');
  assert.equal(open.updatedAt, '');
  assert.deepEqual(open.images, ['brand.logoImage', 'home.bannerImage', 'category.bannerImage']);
  assert.equal(open.schema, undefined);

  assert.equal((await req('/admin/api/site')).status, 401);
  assert.equal((await req('/admin/api/site', { body: { values: { 'brand.name': 'x' } } })).status, 401);
  const admin = (await req('/admin/api/site', { auth: BASIC })).body.data;
  const groups = admin.schema.groups;
  assert.ok(groups.length >= 8);
  groups.forEach(group => {
    assert.equal(typeof group.key, 'string');
    assert.equal(typeof group.label, 'string');
    group.fields.forEach(field => {
      assert.equal(typeof field.key, 'string');
      assert.equal(typeof field.label, 'string');
      assert.ok(Number.isInteger(field.max));
      assert.ok(field.type === 'text' || field.type === 'image');
      assert.equal(Object.prototype.hasOwnProperty.call(admin.values, field.key), true);
    });
  });
  assert.equal(admin.values['brand.name'], open.values['brand.name']);

  const save = (values, headers) => req('/admin/api/site', { auth: BASIC, body: { values }, headers });
  assert.equal((await save({ 'brand.missing': 'x' })).status, 400);
  assert.equal((await save({ 'brand.name': 42 })).body.error, '商城名称 必须为文本');
  assert.equal((await save({ 'brand.name': '' })).body.error, '商城名称 不能留空');
  assert.equal((await save({ 'brand.name': '商'.repeat(21) })).body.error, '商城名称 最多 20 个字符');
  assert.equal((await save({ 'brand.name': 'a\u0007b' })).status, 400);
  assert.equal((await save({ 'brand.logoImage': 'http://plain.example.test/a.png' })).body.error, 'Logo 图片 需要本站上传的图片或 HTTPS 图片地址');
  assert.equal((await save({ 'brand.logoImage': 'javascript:alert(1)' })).status, 400);
  assert.equal((await req('/admin/api/site', { body: {} })).status, 401);
  assert.equal((await save({ 'brand.name': '五金优选商城' }, { Origin: 'https://unrelated.example.test' })).status, 403);
  assert.equal((await save({ 'brand.name': '五金优选商城' }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);

  const upload = await req('/admin/api/upload', { auth: BASIC, body: { name: 'logo.png', data: 'data:image/png;base64,' + PNG } });
  const logo = upload.body.data.url;
  assert.equal((await req(logo)).status, 404);
  const saved = await save({ 'brand.name': '五金优选商城', 'brand.logoImage': logo, 'home.bannerTitle': '国庆特惠 · 满 199 减 30' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data.values['brand.logoImage'], logo);
  assert.match(saved.body.data.updatedAt, /^\d{4}-\d{2}-\d{2} /);

  const after = (await req('/api/site')).body.data;
  assert.equal(after.values['brand.name'], '五金优选商城');
  assert.equal(after.values['home.bannerTitle'], '国庆特惠 · 满 199 减 30');
  assert.equal((await req(logo)).status, 200);
  assert.equal((await req(logo)).headers.get('content-type'), 'image/png');
  assert.equal((await save({ 'brand.logoImage': '' })).body.data.values['brand.logoImage'], '');
  assert.equal((await req(logo)).status, 404);

  // 客服电话可改；提示前缀可留空（optional），普通文案仍不允许留空
  assert.equal(admin.schema.groups.find(g => g.key === 'shop').fields.find(f => f.key === 'shop.servicePhone').max, 20);
  assert.equal((await save({ 'shop.servicePhone': '400-888-6666' })).status, 200);
  assert.equal((await req('/api/site')).body.data.values['shop.servicePhone'], '400-888-6666');
  assert.equal((await save({ 'shop.serviceTipPrefix': '客服电话：' })).body.data.values['shop.serviceTipPrefix'], '客服电话：');
  assert.equal((await save({ 'shop.serviceTipPrefix': '' })).body.data.values['shop.serviceTipPrefix'], '');
  assert.equal((await save({ 'shop.servicePhone': '' })).body.error, '客服电话 不能留空');
  assert.equal((await save({ 'shop.servicePhone': 'abc' })).body.error, '客服电话 只能由 5–20 位数字与空格 + - ( ) 组成');
  assert.equal((await save({ 'shop.servicePhone': '1234' })).body.error, '客服电话 只能由 5–20 位数字与空格 + - ( ) 组成');
  const phoneField = admin.schema.groups.find(g => g.key === 'shop').fields.find(f => f.key === 'shop.servicePhone');
  assert.equal(typeof phoneField.pattern, 'string');
  assert.ok(phoneField.pattern.length > 0);
  assert.equal((await save({ 'shop.servicePhone': '  123 456 7890  ' })).body.data.values['shop.servicePhone'], '123 456 7890');

  await close();
  const reopened = await fixture(t, { DATA_DIR: dir });
  const persisted = (await reopened.req('/api/site')).body.data;
  assert.equal(persisted.values['brand.name'], '五金优选商城');
  assert.equal(persisted.values['brand.logoImage'], '');
  assert.equal(persisted.values['brand.logo'], '🔧');

  const reset = await reopened.req('/admin/api/site', { auth: BASIC, method: 'DELETE' });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.data.values['brand.name'], '五金商城');
  assert.equal(reset.body.data.values['home.bannerTitle'], '满 99 包邮 · 新客立减 10');
  assert.equal((await reopened.req('/api/site')).body.data.values['brand.name'], '五金商城');
});

test('site stays readable while the admin panel is not configured', async t => {
  const { req } = await fixture(t, { ADMIN_USER: '', ADMIN_PASSWORD: '' });
  assert.equal((await req('/api/site')).status, 200);
  assert.equal((await req('/admin/api/site')).status, 503);
  assert.equal((await req('/admin/api/site', { body: { values: { 'brand.name': 'x' } } })).status, 503);
});
