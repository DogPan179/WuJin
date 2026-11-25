/* 真实微信支付链路（客户端视角）：wx.requestPayment 调起 → 服务端验签回调 → 订单变为已支付 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');
const config = require('../miniprogram/utils/config');
const api = require('../miniprogram/utils/api');

const APPID = 'wx-realpay-fixture';
const MCHID = 'merchant-fixture';
const address = { name: 'Test Buyer', phone: '13800000000', text: 'Testing only' };
const payload = { items: [{ id: 'WJ-0005', count: 2 }], address };

async function stack(t, { failPayment } = {}) {
  const store = new Map();
  global.wx = { getStorageSync: k => store.get(k), setStorageSync: (k, v) => store.set(k, v) };
  const state = { notifyEvent: null, requested: null, hooks: [], pay: null };
  const payment = {
    isReady: () => true,
    cfg: () => ({ appid: APPID, mchid: MCHID }),
    code2session: async () => 'openid_realpay',
    jsapi: async opts => {
      state.pay = opts;
      return { timeStamp: '1700000000', nonceStr: 'fixture-nonce', package: 'prepay_id=fixture', signType: 'RSA', paySign: 'fixture-sign' };
    },
    verifyNotify: () => ({ event_type: 'TRANSACTION.SUCCESS', resource: { ciphertext: 'x', nonce: 'abcdefghijkl', associated_data: '' } }),
    decryptResource: () => state.notifyEvent
  };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-realpay-'));
  const server = createServer({ env: { DATA_DIR: dir, MOCK_PAY: '0', WX_APPID: APPID, WX_APP_SECRET: 'fixture-secret',
    SESSION_SECRET: 'fixture-session-secret-0123456789abcdef', PUBLIC_ORIGIN: 'https://shop.example.test' }, payment });
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await fs.rm(dir, { recursive: true, force: true });
    delete global.wx;
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  Object.assign(config, { useMock: false, apiBase: origin });
  Object.assign(global.wx, {
    login({ success }) { queueMicrotask(() => success({ code: 'fixture' })); },
    request({ url, method, header, data, success, fail }) {
      fetch(url, { method, headers: header, body: method === 'POST' ? JSON.stringify(data) : undefined })
        .then(async res => success({ statusCode: res.status, data: await res.json() }))
        .catch(err => fail({ errMsg: err.message }));
    },
    requestPayment(opts) {
      state.requested = opts;
      queueMicrotask(() => failPayment
        ? opts.fail({ errMsg: 'requestPayment:fail cancel' })
        : opts.success({ errMsg: 'requestPayment:ok' }));
    }
  });
  return { origin, state };
}

test('真实支付：调起收银台 → 服务端验签回调 → 订单变为已支付', async t => {
  const { origin, state } = await stack(t);
  assert.equal(await api.getPayMode(), 'real');

  const order = await api.createOrder(payload);
  assert.equal(order.mode, 'v3');
  assert.equal((await api.getMyOrder(order.id)).status, 'pending');

  const res = await api.payOrder(order, { beforePay: () => state.hooks.push('before') });
  assert.deepEqual(state.hooks, ['before'], '调起收银台前应收起 loading');
  assert.equal(res.mode, 'real');
  assert.equal(state.requested.package, 'prepay_id=fixture');
  assert.equal(state.requested.signType, 'RSA');
  assert.equal(typeof state.requested.paySign, 'string');

  // 公众平台「订单管理-订单信息」要求：description 必须是能代表商品的真实描述（不能再是订单号），
  // 并给出 detail.goods_detail 单品明细，供微信订单中心/账单展示。
  assert.equal(state.pay.out_trade_no, order.id);
  assert.equal(state.pay.description, '304 不锈钢膨胀螺丝 M8×100（100 支装） ×2');
  assert.ok(!state.pay.description.includes(order.id), 'description 不应再是模糊的「订单+订单号」');
  assert.equal(state.pay.detail.goods_detail.length, 1);
  assert.deepEqual(state.pay.detail.goods_detail[0], {
    merchant_goods_id: 'WJ-0005',
    goods_name: '304 不锈钢膨胀螺丝 M8×100（100 支装）',
    quantity: 2,
    unit_price: 1990
  });
  assert.equal((await api.getMyOrder(order.id)).status, 'pending', '回调到达前仍是待付款');

  state.notifyEvent = { out_trade_no: order.id, trade_state: 'SUCCESS', appid: APPID, mchid: MCHID, trade_type: 'JSAPI',
    payer: { openid: 'openid_realpay' }, amount: { currency: 'CNY', total: Math.round(order.total * 100) }, transaction_id: '42000fixture' };
  const notify = await fetch(origin + '/api/pay/notify', { method: 'POST', headers: { 'content-type': 'application/json',
    'wechatpay-signature': 'fixture', 'wechatpay-timestamp': '1700000000', 'wechatpay-nonce': 'fixture-nonce' }, body: '{}' });
  assert.equal(notify.status, 200);

  const paid = await api.waitForPaid(order.id, 3, 50);
  assert.equal(paid.status, 'paid');
});

test('真实支付：用户取消收银台时抛 cancelled，订单保持待付款可重试', async t => {
  const { state } = await stack(t, { failPayment: true });
  const order = await api.createOrder(payload);
  await assert.rejects(api.payOrder(order), err => {
    assert.equal(err.cancelled, true);
    assert.match(err.message, /取消/);
    return true;
  });
  assert.equal(state.requested.signType, 'RSA');
  assert.equal((await api.getMyOrder(order.id)).status, 'pending');
});
