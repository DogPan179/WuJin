/* 退款闭环：买家申请 → 商家同意/拒绝 → 微信原路退回（回调收口）/ 线下登记 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer, refundOpen } = require('../server/index');

const APPID = 'wx-refund-fixture';
const MCHID = 'merchant-fixture';
const ADDRESS = { name: 'Buyer', phone: '13800000000', text: 'Example address' };
const orderBody = { items: [{ id: 'WJ-0005', count: 2 }], address: ADDRESS };

const ENV = {
  WX_APPID: APPID, WX_APP_SECRET: 'fixture-not-a-real-secret',
  SESSION_SECRET: 'test-only-012345678901234567890123456789',
  ADMIN_USER: 'shop', ADMIN_PASSWORD: 'test-only-1234567890',
  MOCK_PAY: '1', PUBLIC_ORIGIN: 'https://shop.example.test'
};
const BASIC = 'Basic ' + Buffer.from(ENV.ADMIN_USER + ':' + ENV.ADMIN_PASSWORD).toString('base64');

/* 模拟支付模式：走 /mock-notify 置已支付，商家选择「线下退款」即可闭环 */
async function mockStack(t) {
  const payment = {
    async code2session(code) { return 'openid_' + code; },
    isReady: () => true,
    cfg: () => ({ appid: APPID, mchid: MCHID }),
    jsapi: async () => ({ package: 'prepay_id=fixture' }),
    verifyNotify: (headers, raw) => JSON.parse(raw),
    decryptResource: value => value
  };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-refund-mock-'));
  const server = createServer({ env: { ...ENV, DATA_DIR: dir }, payment });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await fs.rm(dir, { recursive: true, force: true });
  });
  const req = async (url, { auth, body, method = body === undefined ? 'GET' : 'POST' } = {}) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + url, {
      method,
      headers: { ...(auth ? { Authorization: auth } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const type = response.headers.get('content-type');
    return { status: response.status, body: type && type.includes('application/json') ? await response.json() : await response.text() };
  };
  const login = async code => {
    const res = await req('/api/auth/login', { body: { code } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return 'Bearer ' + res.body.data.token;
  };
  const okData = async (url, options) => {
    const res = await req(url, options);
    assert.equal(res.status, 200, url + ' → ' + JSON.stringify(res.body));
    return res.body.data;
  };
  const paidOrder = async auth => {
    const created = await okData('/api/orders', { auth, body: orderBody });
    await okData('/api/orders/' + created.id + '/pay', { auth, body: {} });
    const order = await okData('/api/orders/' + created.id + '/mock-notify', { auth, body: {} });
    assert.equal(order.status, 'paid');
    return order;
  };
  return { req, login, okData, paidOrder };
}

/* 真实支付模式：payment.refund 被调用后由退款回调收口 */
async function realStack(t) {
  const state = { jsapi: null, refund: null, query: null, notify: null, eventType: 'TRANSACTION.SUCCESS' };
  const payment = {
    async code2session(code) { return 'openid_' + code; },
    isReady: () => true,
    cfg: () => ({ appid: APPID, mchid: MCHID }),
    jsapi: async opts => { state.jsapi = opts; return { package: 'prepay_id=fixture' }; },
    refund: async opts => { state.refund = opts; return { status: 'PROCESSING', refund_id: '50300fixture' }; },
    refundQuery: async no => { state.query = no; return { status: 'SUCCESS', refund_id: '50300fixture' }; },
    verifyNotify: () => ({ event_type: state.eventType, resource: { ciphertext: 'x', nonce: 'abcdefghijkl', associated_data: '' } }),
    decryptResource: () => state.notify
  };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-refund-real-'));
  const server = createServer({ env: { ...ENV, MOCK_PAY: '0', DATA_DIR: dir }, payment });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await fs.rm(dir, { recursive: true, force: true });
  });
  const req = async (url, { auth, body, method = body === undefined ? 'GET' : 'POST' } = {}) => {
    const response = await fetch(origin + url, {
      method,
      headers: { ...(auth ? { Authorization: auth } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const type = response.headers.get('content-type');
    return { status: response.status, body: type && type.includes('application/json') ? await response.json() : await response.text() };
  };
  const login = async code => {
    const res = await req('/api/auth/login', { body: { code } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return 'Bearer ' + res.body.data.token;
  };
  const okData = async (url, options) => {
    const res = await req(url, options);
    assert.equal(res.status, 200, url + ' → ' + JSON.stringify(res.body));
    return res.body.data;
  };
  // 下单 → 调起支付 → 支付回调，得到已支付订单
  const paidOrder = async auth => {
    const created = await okData('/api/orders', { auth, body: orderBody });
    await okData('/api/orders/' + created.id + '/pay', { auth, body: {} });
    state.eventType = 'TRANSACTION.SUCCESS';
    state.notify = {
      out_trade_no: created.id, trade_state: 'SUCCESS', appid: APPID, mchid: MCHID, trade_type: 'JSAPI',
      payer: { openid: 'openid_buyer' }, amount: { currency: 'CNY', total: Math.round(created.total * 100) },
      transaction_id: '42000refundfixture'
    };
    const notify = await req('/api/pay/notify', { body: {} });
    assert.equal(notify.status, 200, JSON.stringify(notify.body));
    const paid = await okData('/api/orders/' + created.id, { auth });
    assert.equal(paid.status, 'paid');
    return paid;
  };
  const notifyRefund = async payload => {
    state.eventType = payload.eventType;
    state.notify = payload.event;
    return req('/api/pay/refund-notify', { body: {} });
  };
  return { req, login, okData, paidOrder, notifyRefund, state };
}

test('退款：未支付订单不能申请退款', async t => {
  const { req, login } = await mockStack(t);
  const auth = await login('buyer');
  const created = await req('/api/orders', { auth, body: orderBody });
  assert.equal(created.status, 200);
  const res = await req('/api/orders/' + created.body.data.id + '/refund', { auth, body: { reason: '不想要了' } });
  assert.equal(res.status, 409);
  assert.match(res.body.error, /不可申请退款|无需退款/);
});

test('退款：买家申请 → 商家拒绝 → 订单恢复待发货，可再次申请', async t => {
  const { req, okData, login, paidOrder } = await mockStack(t);
  const auth = await login('buyer');
  const paid = await paidOrder(auth);
  assert.equal(paid.refundable, true);

  // 缺原因直接 400
  assert.equal((await req('/api/orders/' + paid.id + '/refund', { auth, body: {} })).status, 400);

  const applied = await okData('/api/orders/' + paid.id + '/refund', {
    auth, body: { reason: '商品破损', note: '外箱压坏，配件变形' }
  });
  assert.equal(applied.status, 'refunding');
  assert.equal(applied.refund.state, 'applied');
  assert.equal(applied.refund.reason, '商品破损');
  assert.equal(applied.refund.outRefundNo, paid.id + 'R1');
  assert.equal(applied.refund.amount, paid.total);
  assert.equal(applied.refundable, false, '退款中不能再申请');

  const again = await req('/api/orders/' + paid.id + '/refund', { auth, body: { reason: '其他原因' } });
  assert.equal(again.status, 409);

  const rejected = await okData('/admin/api/orders/' + paid.id + '/refund', {
    auth: BASIC, body: { decision: 'reject', note: '已超过 7 天无理由期限' }
  });
  assert.equal(rejected.status, 'paid', '被拒绝后回到申请前状态');
  assert.equal(rejected.refund.state, 'rejected');
  assert.equal(rejected.refund.note, '已超过 7 天无理由期限');
  assert.equal(rejected.refundable, true, '被拒绝后仍可再次申请');

  const second = await okData('/api/orders/' + paid.id + '/refund', { auth, body: { reason: '少件/漏发' } });
  assert.equal(second.refund.outRefundNo, paid.id + 'R2', '再次申请生成新的退款单号');
});

test('退款：商家同意（线下登记）→ 订单已退款，不再可申请', async t => {
  const { req, okData, login, paidOrder } = await mockStack(t);
  const auth = await login('buyer');
  const paid = await paidOrder(auth);
  await okData('/api/orders/' + paid.id + '/refund', { auth, body: { reason: '尺寸/型号拍错' } });

  const refunded = await okData('/api/orders/' + paid.id + '/refund', {
    auth: BASIC, body: { decision: 'agree', note: '已原路退回' }
  });
  assert.equal(refunded.status, 'refunded');
  assert.equal(refunded.refund.state, 'success');
  assert.equal(refunded.refund.channel, 'offline');
  assert.ok(refunded.refund.refundedAt);
  assert.equal(refunded.refundable, false);
  assert.equal((await req('/api/orders/' + paid.id + '/refund', { auth, body: { reason: '不想要了' } })).status, 409);
  assert.equal((await req('/api/orders/' + paid.id + '/refund', { auth: BASIC, body: { decision: 'agree' } })).status, 409);
});

test('退款：真实支付下调用微信退款接口，回调置已退款', async t => {
  const { req, okData, login, paidOrder, notifyRefund, state } = await realStack(t);
  const auth = await login('buyer');
  const paid = await paidOrder(auth);

  const applied = await okData('/api/orders/' + paid.id + '/refund', { auth, body: { reason: '商品与描述不符' } });
  assert.equal(applied.status, 'refunding');
  assert.equal(applied.refund.channel, 'wechat');

  const processing = await okData('/api/orders/' + paid.id + '/refund', { auth: BASIC, body: { decision: 'agree' } });
  assert.equal(processing.status, 'refunding', '微信处理中仍是退款中');
  assert.equal(processing.refund.state, 'processing');
  assert.equal(state.refund.out_trade_no, paid.id);
  assert.equal(state.refund.out_refund_no, applied.refund.outRefundNo);
  assert.equal(state.refund.totalYuan, paid.total);
  assert.equal(state.refund.refundYuan, applied.refund.amount);
  assert.equal(state.refund.reason, '商品与描述不符');

  // 退款单号对不上的回调必须被拒绝
  const wrong = await notifyRefund({
    eventType: 'REFUND.SUCCESS',
    event: { out_trade_no: paid.id, out_refund_no: paid.id + 'R99', refund_id: '50300x', mchid: MCHID, refund_status: 'SUCCESS' }
  });
  assert.equal(wrong.status, 400);

  const ok = await notifyRefund({
    eventType: 'REFUND.SUCCESS',
    event: { out_trade_no: paid.id, out_refund_no: applied.refund.outRefundNo, refund_id: '50300fixture', mchid: MCHID, refund_status: 'SUCCESS' }
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));

  const done = await okData('/api/orders/' + paid.id, { auth });
  assert.equal(done.status, 'refunded');
  assert.equal(done.refund.state, 'success');
  assert.equal(done.refund.refundId, '50300fixture');
  assert.ok(done.refund.refundedAt);

  // 重复回调幂等
  const again = await notifyRefund({
    eventType: 'REFUND.SUCCESS',
    event: { out_trade_no: paid.id, out_refund_no: applied.refund.outRefundNo, refund_id: '50300fixture', mchid: MCHID, refund_status: 'SUCCESS' }
  });
  assert.equal(again.status, 200);
  assert.equal((await okData('/api/orders/' + paid.id, { auth })).status, 'refunded');
});

test('退款：微信退款失败回退订单状态，可用 sync 查询结果', async t => {
  const { req, okData, login, paidOrder, notifyRefund, state } = await realStack(t);
  const auth = await login('buyer');
  const paid = await paidOrder(auth);
  const applied = await okData('/api/orders/' + paid.id + '/refund', { auth, body: { reason: '商品破损' } });
  await okData('/api/orders/' + paid.id + '/refund', { auth: BASIC, body: { decision: 'agree' } });

  const closed = await notifyRefund({
    eventType: 'REFUND.CLOSED',
    event: { out_trade_no: paid.id, out_refund_no: applied.refund.outRefundNo, refund_id: '50300fixture', mchid: MCHID, refund_status: 'CLOSED' }
  });
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  const back = await okData('/api/orders/' + paid.id, { auth });
  assert.equal(back.status, 'paid', '退款失败回退到申请前状态');
  assert.equal(back.refund.state, 'failed');

  const synced = await okData('/api/orders/' + paid.id + '/refund', { auth: BASIC, body: { decision: 'sync' } });
  assert.equal(state.query, applied.refund.outRefundNo);
  assert.equal(synced.status, 'refunded', 'sync 拉到成功结果后收口');
  assert.equal((await req('/api/orders/' + paid.id + '/refund', { auth: BASIC, body: { decision: 'sync' } })).status, 409, '已退款订单不再重复处理');
});

test('退款：可退窗口 = 待发货/待收货/确认收货 7 天内', () => {
  const now = '2026-01-08 10:00:00';
  assert.equal(refundOpen({ status: 'paid' }), true);
  assert.equal(refundOpen({ status: 'shipped' }), true);
  assert.equal(refundOpen({ status: 'pending' }), false);
  assert.equal(refundOpen({ status: 'closed' }), false);
  assert.equal(refundOpen({ status: 'refunding' }), false);
  assert.equal(refundOpen({ status: 'refunded' }), false);
  const fresh = { status: 'done', doneAt: new Date().toISOString().slice(0, 19).replace('T', ' ') };
  assert.equal(refundOpen(fresh), true);
  assert.equal(refundOpen({ status: 'done', doneAt: '2020-01-01 00:00:00' }), false, '确认收货超过 7 天不再可退');
  assert.equal(refundOpen({ status: 'done' }), false, '缺少收货时间视为不可退');
  assert.equal(typeof now, 'string');
});
