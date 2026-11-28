const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');
const config = require('../miniprogram/utils/config');
const api = require('../miniprogram/utils/api');

const address = { name: 'Test Buyer', phone: '13800000000', text: 'Testing only' };
const payload = { items: [{ id: 'WJ-0005', count: 2, price: 0.01 }], address, total: 0.02 };

test('mini program API works offline and against the authenticated mock-payment backend', async t => {
  const store = new Map();
  t.after(() => { delete global.wx; });
  global.wx = { getStorageSync: k => store.get(k), setStorageSync: (k, v) => store.set(k, v) };
  Object.assign(config, { useMock: true, mockPayDelay: 0 });
  assert.equal(await api.getPayMode(), 'mock');
  const local = await api.createOrder(payload);
  assert.equal((await api.payOrder(local)).mode, 'mock');
  assert.equal((await api.getMyOrder(local.id)).status, 'paid');

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-client-'));
  const server = createServer({ env: { DATA_DIR: dir, MOCK_PAY: '1', WX_APPID: 'wx-fixture',
    WX_APP_SECRET: 'fixture-not-a-real-secret', SESSION_SECRET: 'fixture-only-client-integration-secret-123456' },
    payment: { code2session: async () => 'openid_integration' } });
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await fs.rm(dir, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  Object.assign(config, { useMock: false, apiBase: 'http://127.0.0.1:' + server.address().port });
  let logins = 0;
  let rejectTokenOnce = false;
  Object.assign(global.wx, {
    login({ success }) { logins++; queueMicrotask(() => success({ code: 'fixture' })); },
    request({ url, method, header, data, success, fail }) {
      if (rejectTokenOnce && header.Authorization) {
        rejectTokenOnce = false;
        queueMicrotask(() => success({ statusCode: 401, data: { ok: false } }));
        return;
      }
      fetch(url, { method, headers: header, body: method === 'POST' ? JSON.stringify(data) : undefined })
        .then(async res => success({ statusCode: res.status, data: await res.json() }))
        .catch(err => fail({ errMsg: err.message }));
    },
    requestPayment() { assert.fail('mock payment must not call WeChat Pay'); }
  });
  assert.equal(await api.getPayMode(), 'mock');
  const [orders, categories, order] = await Promise.all([api.getOrders(), api.getCategories(), api.createOrder(payload)]);
  assert.ok(categories.length > 0);
  assert.ok(orders.length <= 1);
  assert.equal(logins, 1);
  const goods = await api.getGoodsById(payload.items[0].id);
  const subtotal = goods.price * 2;
  assert.equal(order.total, subtotal + (subtotal >= 99 ? 0 : 8));
  assert.equal(order.mode, 'mock');
  const paid = await api.payOrder(order);
  assert.equal(paid.order.status, 'paid');
  rejectTokenOnce = true;
  assert.equal((await api.getMyOrder(order.id)).status, 'paid');
  assert.equal(logins, 2);
  const pending = await api.createOrder(payload);
  assert.equal((await api.cancelOrder(pending.id)).status, 'closed');

  // 个人资料：小程序侧封装读写昵称（头像走 uploadImage，需要文件系统，这里只测昵称）
  assert.equal((await api.getProfile()).nickname, '');
  const profile = await api.saveProfile({ nickname: ' 测试昵称 ' });
  assert.equal(profile.nickname, '测试昵称');
  assert.equal((await api.getProfile()).nickname, '测试昵称');
  assert.equal((await api.saveProfile({})).nickname, '测试昵称', '空 patch 不应清空资料');
});
