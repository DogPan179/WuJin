
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');

const APPID = 'wx-avatar-url-fixture';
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-avatar-url-'));
  const server = createServer({ env: {
    WX_APPID: APPID, WX_APP_SECRET: 'fixture-not-a-real-secret',
    SESSION_SECRET: 'test-only-012345678901234567890123456789',
    ADMIN_USER: 'shop', ADMIN_PASSWORD: 'test-only-1234567890',
    MOCK_PAY: '1', PUBLIC_ORIGIN: 'https://shop.example.test', DATA_DIR: dir
  }, payment });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await fs.rm(dir, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const req = async (url, { auth, body } = {}) => {
    const response = await fetch(base + url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(auth ? { Authorization: auth } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const type = response.headers.get('content-type');
    return { status: response.status, headers: response.headers, body: type && type.includes('application/json') ? await response.json() : await response.text() };
  };
  const login = async code => {
    const res = await req('/api/auth/login', { body: { code } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return { auth: 'Bearer ' + res.body.data.token };
  };
  const okData = async (url, options) => {
    const res = await req(url, options);
    assert.equal(res.status, 200, url + ' → ' + JSON.stringify(res.body));
    return res.body.data;
  };
  return { base, req, login, okData };
}

test('资料：上传返回的完整地址也能存成头像（小程序侧就是这么传的）', async t => {
  const { base, req, login, okData } = await fixture(t);
  const alice = await login('alice');
  const upload = await okData('/api/upload', { auth: alice.auth, body: { data: 'data:image/png;base64,' + PNG } });
  const absolute = base + upload.url;
  const saved = await okData('/api/my/profile', { auth: alice.auth, body: { avatar: absolute } });
  assert.equal(saved.avatar, upload.url, '存进去的应该是统一后的相对路径');
  assert.equal((await okData('/api/my/profile', { auth: alice.auth })).avatar, upload.url);

  // 完整地址头像同样要能匿名加载
  const image = await req(upload.url);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');

  assert.equal((await req('/api/my/profile', { auth: alice.auth, body: { avatar: 'https://evil.example.test' + upload.url } })).status, 200, '带域名的地址允许');
  assert.equal((await req('/api/my/profile', { auth: alice.auth, body: { avatar: 'http://evil.example.test' + upload.url } })).status, 200, 'http 亦可，仍只取路径');
  assert.equal((await req('/api/my/profile', { auth: alice.auth, body: { avatar: 'ftp://evil.example.test' + upload.url } })).status, 400, '非 http(s) 协议不允许');
  assert.equal((await req('/api/my/profile', { auth: alice.auth, body: { avatar: 'https://evil.example.test/a.png' } })).status, 400, '外链图片仍然不允许');
});
