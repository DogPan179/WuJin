/* 商品实物图：后台可自主调配多张商品图，小程序详情页按顺序轮播展示 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');
const { SEED_GOODS } = require('../server/seed');

const ENV = {
  WX_APPID: 'wx-img-fixture', WX_APP_SECRET: 'fixture-not-a-real-secret',
  SESSION_SECRET: 'test-only-012345678901234567890123456789',
  ADMIN_USER: 'shop', ADMIN_PASSWORD: 'test-only-1234567890',
  MOCK_PAY: '1', PUBLIC_ORIGIN: 'https://shop.example.test'
};
const BASIC = 'Basic ' + Buffer.from(ENV.ADMIN_USER + ':' + ENV.ADMIN_PASSWORD).toString('base64');

// 1×1 PNG：服务端会校验文件头与扩展名一致
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-img-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const server = createServer({ env: { ...ENV, DATA_DIR: dir }, payment: {
    async code2session(code) { return 'openid_' + code; },
    isReady: () => true,
    cfg: () => ({ appid: ENV.WX_APPID, mchid: 'merchant-fixture' }),
    jsapi: async () => ({ package: 'prepay_id=test' })
  } });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = 'http://127.0.0.1:' + server.address().port;
  async function req(url, { auth, body, method = body === undefined ? 'GET' : 'POST' } = {}) {
    const response = await fetch(base + url, {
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
  // 按种子商品整体回存，只覆盖个别字段（后台保存接口要求完整字段）
  const saveGoods = async (id, patch) => {
    const g = SEED_GOODS.find(x => x.id === id);
    assert.ok(g, '未知种子商品 ' + id);
    return okData('/admin/api/goods', { auth: BASIC, body: {
      id, name: g.name, cat: g.cat, price: g.price, old: g.old, stock: g.stock, sales: g.sales,
      tags: g.tags, em: g.em, bg: g.bg, on: true, ...patch
    } });
  };
  // 上传一张 1×1 PNG，返回服务端图片地址
  const upload = async (fileName) => {
    const response = await req('/admin/api/upload', { auth: BASIC, body: { name: fileName, data: 'data:image/png;base64,' + PNG } });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data.url;
  };
  const publicGoods = async id => {
    const response = await req('/api/goods');
    assert.equal(response.status, 200);
    return response.body.data.find(x => x.id === id);
  };
  return { req, okData, saveGoods, upload, publicGoods };
}

test('保存商品图：主图在前、去重，投影输出 image 为首图 + imageList', async t => {
  const { saveGoods, upload, publicGoods } = await fixture(t);
  const a = await upload('a.png');
  const b = await upload('b.png');
  const saved = await saveGoods('WJ-0009', { image: a, imageList: [b, a] });
  assert.equal(saved.image, a, '主图保持在前');
  assert.deepEqual(saved.imageList, [a, b], '去重后主图在前、图片去重');

  const g = await publicGoods('WJ-0009');
  assert.equal(g.image, a, '公开接口投影 image 为首图');
  assert.deepEqual(g.imageList, [a, b], '公开接口投影带出全部图片');
});

test('商品图可以只用 https 外链，也可以混合外链与本地上传', async t => {
  const { saveGoods, upload } = await fixture(t);
  const a = await upload('a.png');
  const ext = 'https://img.example.test/goods/x.jpg';
  const saved = await saveGoods('WJ-0009', { image: ext, imageList: [a, ext] });
  assert.deepEqual(saved.imageList, [ext, a], '外链主图在前、本地上传图去重后保留');
});

test('超过 12 张的图片被截断，重复图片去重', async t => {
  const { saveGoods, upload } = await fixture(t);
  const urls = [];
  for (let i = 0; i < 14; i++) urls.push(await upload('p' + i + '.png'));
  const saved = await saveGoods('WJ-0009', { image: urls[0], imageList: urls });
  assert.equal(saved.imageList.length, 12, '最多保留 12 张');
  assert.equal(saved.image, urls[0]);
  assert.equal(saved.imageList[0], urls[0], '主图仍在前');
});

test('不传图片时保持无图商品（image 为空串、imageList 为空）', async t => {
  const { saveGoods } = await fixture(t);
  const saved = await saveGoods('WJ-0009', { image: '', imageList: [] });
  assert.equal(saved.image, '');
  assert.deepEqual(saved.imageList, []);
});
