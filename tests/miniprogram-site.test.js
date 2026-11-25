const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');
const siteCfg = require('../server/site');
const config = require('../miniprogram/utils/config');
const site = require('../miniprogram/utils/site');

test('小程序端 site 默认值与服务端 schema 完全一致', () => {
  assert.deepEqual(Object.keys(site.DEFAULTS).sort(), Object.keys(siteCfg.SITE_DEFAULTS).sort());
  Object.keys(siteCfg.SITE_DEFAULTS).forEach(key => {
    assert.equal(site.DEFAULTS[key], siteCfg.SITE_DEFAULTS[key], key);
  });
  assert.deepEqual(site.IMAGE_KEYS.slice().sort(), siteCfg.SITE_IMAGE_KEYS.slice().sort());
  assert.equal(siteCfg.SITE_FIELDS.length, Object.keys(site.DEFAULTS).length);
});

test('snapshot 用驼峰键名，图片键自动补 apiBase', () => {
  assert.equal(site.camel('brand.name'), 'brandName');
  assert.equal(site.camel('home.bannerCta'), 'homeBannerCta');
  const snap = site.snapshot();
  Object.keys(site.DEFAULTS).forEach(key => {
    assert.ok(Object.prototype.hasOwnProperty.call(snap, site.camel(key)), key);
  });
  assert.equal(snap.brandName, '五金商城');
  assert.equal(snap.brandLogoImage, '');
  assert.equal(snap.ordersEmptyText, '暂无{tab}订单');
  assert.equal(site.get('brand.name'), '五金商城');
  assert.equal(site.get('missing.key'), '');
});

test('load 从服务端拉取文案并把 /uploads 图片解析为可访问地址', async t => {
  const store = new Map();
  t.after(() => { delete global.wx; });
  global.wx = { getStorageSync: k => store.get(k), setStorageSync: (k, v) => store.set(k, v) };

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-site-'));
  const env = { DATA_DIR: dir, MOCK_PAY: '1', WX_APPID: 'wx-fixture', WX_APP_SECRET: 'fixture-not-a-real-secret',
    SESSION_SECRET: 'fixture-only-site-test-secret-1234567890', ADMIN_USER: 'shop', ADMIN_PASSWORD: 'test-only-1234567890' };
  const server = createServer({ env });
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await fs.rm(dir, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  Object.assign(config, { useMock: false, apiBase: base });

  let requests = 0;
  global.wx.request = ({ url, method, success, fail }) => {
    requests += 1;
    fetch(url, { method })
      .then(async res => success({ statusCode: res.status, data: await res.json() }))
      .catch(err => fail({ errMsg: err.message }));
  };

  const admin = 'Basic ' + Buffer.from(env.ADMIN_USER + ':' + env.ADMIN_PASSWORD).toString('base64');
  const save = await fetch(base + '/admin/api/site', {
    method: 'POST',
    headers: { authorization: admin, 'content-type': 'application/json' },
    body: JSON.stringify({ values: { 'brand.name': '测试五金城', 'brand.logoImage': '/uploads/abcdef0123456789.png',
      'shop.servicePhone': '400-888-6666' } })
  });
  assert.equal(save.status, 200, await save.text());

  await site.refresh();
  assert.equal(requests, 1);
  assert.equal(site.get('brand.name'), '测试五金城');
  assert.equal(site.get('shop.servicePhone'), '400-888-6666');
  const snap = site.snapshot();
  assert.equal(snap.brandName, '测试五金城');
  assert.equal(snap.brandLogoImage, base + '/uploads/abcdef0123456789.png');
  assert.equal(snap.shopServiceTipPrefix, '');
  assert.deepEqual(store.get('siteContent').values['brand.name'], '测试五金城');

  await site.load();
  assert.equal(requests, 1, '缓存期内不应重复请求');

  Object.assign(config, { useMock: true });
  const offline = await site.load(true);
  assert.equal(offline['brand.name'], '测试五金城');
  assert.equal(requests, 1, '演示模式不应请求服务端');
});
