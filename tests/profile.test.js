/* 个人资料：昵称 / 头像（用户主动填写，不读取微信授权信息） */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');

const APPID = 'wx-profile-fixture';
const ENV = {
  WX_APPID: APPID, WX_APP_SECRET: 'fixture-not-a-real-secret',
  SESSION_SECRET: 'test-only-012345678901234567890123456789',
  ADMIN_USER: 'shop', ADMIN_PASSWORD: 'test-only-1234567890',
  MOCK_PAY: '1', PUBLIC_ORIGIN: 'https://shop.example.test'
};
const BASIC = 'Basic ' + Buffer.from(ENV.ADMIN_USER + ':' + ENV.ADMIN_PASSWORD).toString('base64');

// 1×1 PNG：服务端会校验文件头与扩展名一致
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function fixture(t) {
  const payment = {
    async code2session(code) { return 'openid_' + code; },
    isReady: () => true,
    cfg: () => ({ appid: APPID, mchid: 'merchant-fixture' }),
    jsapi: async () => ({ package: 'prepay_id=fixture' }),
    verifyNotify: (headers, raw) => JSON.parse(raw),
    decryptResource: value => value
  };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-profile-'));
  const server = createServer({ env: { ...ENV, DATA_DIR: dir }, payment });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await fs.rm(dir, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const req = async (url, { auth, body, method = body === undefined ? 'GET' : 'POST', headers } = {}) => {
    const response = await fetch(base + url, {
      method,
      headers: { ...(auth ? { Authorization: auth } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const type = response.headers.get('content-type');
    return { status: response.status, headers: response.headers, body: type && type.includes('application/json') ? await response.json() : await response.text() };
  };
  const login = async code => {
    const res = await req('/api/auth/login', { body: { code } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return { auth: 'Bearer ' + res.body.data.token, profile: res.body.data.profile };
  };
  const okData = async (url, options) => {
    const res = await req(url, options);
    assert.equal(res.status, 200, url + ' → ' + JSON.stringify(res.body));
    return res.body.data;
  };
  return { req, login, okData };
}

test('资料：登录返回空资料，未保存时昵称头像为空', async t => {
  const { login, okData } = await fixture(t);
  const alice = await login('alice');
  assert.deepEqual(alice.profile, { nickname: '', avatar: '', updatedAt: '' });
  const mine = await okData('/api/my/profile', { auth: alice.auth });
  assert.equal(mine.nickname, '');
  assert.equal(mine.avatar, '');
});

test('资料：未登录不能读写', async t => {
  const { req } = await fixture(t);
  assert.equal((await req('/api/my/profile')).status, 401);
  assert.equal((await req('/api/my/profile', { body: { nickname: '小明' } })).status, 401);
});

test('资料：昵称保存后可读回，按用户隔离', async t => {
  const { login, okData } = await fixture(t);
  const alice = await login('alice');
  const bob = await login('bob');
  const saved = await okData('/api/my/profile', { auth: alice.auth, body: { nickname: '  五金  小王子  ' } });
  assert.equal(saved.nickname, '五金 小王子', '多余空白应被合并并去掉首尾空格');
  assert.equal(saved.updatedAt.length > 0, true);
  assert.equal((await okData('/api/my/profile', { auth: alice.auth })).nickname, '五金 小王子');
  assert.equal((await okData('/api/my/profile', { auth: bob.auth })).nickname, '');
});

test('资料：昵称超过 20 字截断，只含特殊字符被拒', async t => {
  const { req, login, okData } = await fixture(t);
  const alice = await login('alice');
  const long = await okData('/api/my/profile', { auth: alice.auth, body: { nickname: '五'.repeat(40) } });
  assert.equal(long.nickname.length, 20);
  const blank = await req('/api/my/profile', { auth: alice.auth, body: { nickname: '   ' } });
  assert.equal(blank.status, 200, '全空白等价于清空昵称');
  assert.equal(blank.body.data.nickname, '');
  const weird = await req('/api/my/profile', { auth: alice.auth, body: { nickname: '\u200b\u200b\u0000' } });
  assert.equal(weird.status, 400);
  assert.match(weird.body.message || weird.body.error || JSON.stringify(weird.body), /昵称不能只包含特殊字符/);
  const wrongType = await req('/api/my/profile', { auth: alice.auth, body: { nickname: 123 } });
  assert.equal(wrongType.status, 400);
});

test('资料：头像必须来自已上传图片，可清空', async t => {
  const { req, login, okData } = await fixture(t);
  const alice = await login('alice');
  const remote = await req('/api/my/profile', { auth: alice.auth, body: { avatar: 'https://evil.example.test/a.png' } });
  assert.equal(remote.status, 400, '不允许外链头像');
  const traversal = await req('/api/my/profile', { auth: alice.auth, body: { avatar: '/uploads/../db.json' } });
  assert.equal(traversal.status, 400);
  const empty = await req('/api/my/profile', { auth: alice.auth, body: {} });
  assert.equal(empty.status, 400, '没有任何字段时应报错');

  const upload = await okData('/api/upload', { auth: alice.auth, body: { data: 'data:image/png;base64,' + PNG } });
  assert.match(upload.url, /^\/uploads\/[0-9a-f]{36}\.png$/);
  const saved = await okData('/api/my/profile', { auth: alice.auth, body: { avatar: upload.url } });
  assert.equal(saved.avatar, upload.url);

  const cleared = await okData('/api/my/profile', { auth: alice.auth, body: { avatar: '' } });
  assert.equal(cleared.avatar, '');
  assert.equal(cleared.nickname, '', '清空头像不影响昵称字段');
});

test('资料：未保存过的头像图片公开可读（小程序展示），非法文件名仍 404', async t => {
  const { req, login, okData } = await fixture(t);
  const alice = await login('alice');
  const upload = await okData('/api/upload', { auth: alice.auth, body: { data: 'data:image/png;base64,' + PNG } });
  // 未挂到资料前不可匿名读取
  assert.equal((await req(upload.url)).status, 404);
  await okData('/api/my/profile', { auth: alice.auth, body: { avatar: upload.url } });
  const image = await req(upload.url);
  assert.equal(image.status, 200, '头像保存后应可匿名加载');
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal((await req('/uploads/not-a-real-file.png')).status, 404);
});

test('资料：上传口仅对登录用户与商家开放，普通匿名请求被拒', async t => {
  const { req, login } = await fixture(t);
  const anon = await req('/api/upload', { body: { data: 'data:image/png;base64,' + PNG } });
  assert.equal(anon.status, 401);
  const alice = await login('alice');
  const ok = await req('/api/upload', { auth: alice.auth, body: { data: 'data:image/png;base64,' + PNG } });
  assert.equal(ok.status, 200);
  const admin = await req('/api/upload', { auth: BASIC, body: { data: 'data:image/png;base64,' + PNG } });
  assert.equal(admin.status, 200);
  const bad = await req('/api/upload', { auth: alice.auth, body: { data: 'data:text/plain;base64,aGVsbG8=' } });
  assert.equal(bad.status, 400);
});

test('资料：老库（无 customers 字段）启动后自动补齐并能保存', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-profile-legacy-'));
  await fs.writeFile(path.join(dir, 'db.json'), JSON.stringify({ goods: [], cats: [], orders: [] }), 'utf8');
  const payment = {
    async code2session(code) { return 'openid_' + code; },
    isReady: () => true,
    cfg: () => ({ appid: APPID, mchid: 'merchant-fixture' }),
    jsapi: async () => ({ package: 'prepay_id=fixture' }),
    verifyNotify: (headers, raw) => JSON.parse(raw),
    decryptResource: value => value
  };
  const server = createServer({ env: { ...ENV, DATA_DIR: dir }, payment });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await fs.rm(dir, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = async (url, body) => {
    const response = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const signIn = await post('/api/auth/login', { code: 'carol' });
  assert.equal(signIn.status, 200, JSON.stringify(signIn.body));
  const auth = 'Bearer ' + signIn.body.data.token;
  const response = await fetch(base + '/api/my/profile', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: auth }, body: JSON.stringify({ nickname: '老库用户' }) });
  const text = await response.text();
  assert.equal(response.status, 200, text);
  assert.equal(JSON.parse(text).data.nickname, '老库用户');
});
