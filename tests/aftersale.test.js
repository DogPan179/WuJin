/* 退款与售后闭环：4 类售后（仅退款/退货退款/换货/补寄）+ 寄回 + 商家寄出 + 取消 + 售后记录 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');

const APPID = 'wx-aftersale-fixture';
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

/* 模拟支付：下单 → /pay → /mock-notify 得到已支付订单；商家线下登记即可闭环退款 */
async function stack(t) {
  const payment = {
    async code2session(code) { return 'openid_' + code; },
    isReady: () => true,
    cfg: () => ({ appid: APPID, mchid: MCHID }),
    jsapi: async () => ({ package: 'prepay_id=fixture' }),
    verifyNotify: (headers, raw) => JSON.parse(raw),
    decryptResource: value => value
  };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-aftersale-'));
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
  const apply = (auth, id, body) => okData('/api/orders/' + id + '/refund', { auth, body });
  const dealer = (id, body) => okData('/api/orders/' + id + '/refund', { auth: BASIC, body });
  const buyerAct = (auth, id, body) => okData('/api/orders/' + id + '/aftersale', { auth, body });
  const dealerAct = (id, body) => okData('/api/orders/' + id + '/aftersale', { auth: BASIC, body: Object.assign({ scope: 'admin' }, body) });
  return { req, login, okData, paidOrder, apply, dealer, buyerAct, dealerAct, BASIC };
}

test('售后：换货申请不退款，商家同意后待买家寄回，寄回并寄出后完成', async t => {
  const s = await stack(t);
  const auth = await s.login('buyer-exchange');
  const paid = await s.paidOrder(auth);
  assert.equal(paid.afterSaleOpen, true);

  const applied = await s.apply(auth, paid.id, { type: 'exchange', reason: '尺寸/型号拍错', note: '想换大一号', images: [] });
  assert.equal(applied.afterSale.state, 'applied');
  assert.equal(applied.afterSale.type, 'exchange');
  assert.equal(applied.afterSale.typeText, '换货');
  assert.equal(applied.afterSale.returnNeeded, true);
  assert.equal(applied.afterSale.amount, 0, '换货不涉及退款');
  assert.equal(applied.status, 'refunding');
  assert.equal(applied.afterSaleOpen, false);

  const agreed = await s.dealer(paid.id, { decision: 'agree', note: '可以换货', address: '浙江省杭州市西湖区文一西路 1 号 收货人 13800000000' });
  assert.equal(agreed.afterSale.state, 'returning');
  assert.equal(agreed.afterSale.returnAddress.indexOf('文一西路') > 0, true);
  assert.equal(agreed.status, 'refunding', '换货流程中订单保持 refunding');

  const returned = await s.buyerAct(auth, paid.id, { action: 'return', company: '顺丰速运', no: 'SF1234567890' });
  assert.equal(returned.afterSale.state, 'received');
  assert.equal(returned.afterSale.returnCompany, '顺丰速运');
  assert.equal(returned.afterSale.returnNo, 'SF1234567890');

  const shipped = await s.dealerAct(paid.id, { action: 'ship', company: '京东物流', no: 'JD9988776655' });
  assert.equal(shipped.afterSale.state, 'success');
  assert.equal(shipped.afterSale.channel, 'offline', '换货不产生线上退款');
  assert.equal(shipped.afterSale.exchangeNo, 'JD9988776655');
  assert.ok(shipped.afterSale.completedAt);
  assert.equal(shipped.status, 'paid', '换货寄出后回到待发货：商家重新发货');
});

test('售后：退货退款需先寄回，商家确认收货后线下退款收口', async t => {
  const s = await stack(t);
  const auth = await s.login('buyer-return');
  const paid = await s.paidOrder(auth);

  const applied = await s.apply(auth, paid.id, { type: 'return', reason: '商品破损' });
  assert.equal(applied.afterSale.type, 'return');
  assert.equal(applied.afterSale.amount, paid.total);

  const agreed = await s.dealer(paid.id, { decision: 'agree' });
  assert.equal(agreed.afterSale.state, 'returning', '退货退款需等买家寄回');

  const early = await s.req('/api/orders/' + paid.id + '/aftersale', { auth: s.BASIC, body: { scope: 'admin', action: 'refund' } });
  assert.equal(early.status, 409, '未收到退回商品不能退款');
  assert.match(early.body.error, /退回的商品/);

  await s.buyerAct(auth, paid.id, { action: 'return', company: '中通快递', no: 'ZT120000' });
  // 线下退款两段式：先登记凭证（仍处理中），再确认到账
  const pending = await s.dealerAct(paid.id, { action: 'refund', note: '已收到退货', offline: true, offlineVoucher: 'BANK20261129001' });
  assert.equal(pending.afterSale.state, 'processing');
  assert.equal(pending.status, 'refunding');
  const refunded = await s.dealerAct(paid.id, { action: 'refund', offline: true, confirmOffline: true, offlineVoucher: 'BANK20261129001' });
  assert.equal(refunded.afterSale.state, 'success');
  assert.equal(refunded.afterSale.channel, 'offline');
  assert.equal(refunded.status, 'refunded');
  assert.ok(refunded.afterSale.refundedAt);
  assert.equal(refunded.afterSaleOpen, false);
});

test('售后：补寄无需寄回，商家寄出即完成', async t => {
  const s = await stack(t);
  const auth = await s.login('buyer-reship');
  const paid = await s.paidOrder(auth);

  const applied = await s.apply(auth, paid.id, { type: 'reship', reason: '少件/漏发', note: '少了两个螺丝' });
  assert.equal(applied.afterSale.type, 'reship');
  assert.equal(applied.afterSale.returnNeeded, false);
  assert.equal(applied.afterSale.amount, 0);

  const agreed = await s.dealer(paid.id, { decision: 'agree' });
  assert.equal(agreed.afterSale.state, 'received', '补寄同意后直接待商家寄出');

  const shipped = await s.dealerAct(paid.id, { action: 'ship', company: '韵达快递', no: 'YD552211' });
  assert.equal(shipped.afterSale.state, 'success');
  assert.equal(shipped.afterSale.exchangeNo, 'YD552211');
  assert.equal(shipped.status, 'paid');
});

test('售后：买家可取消申请，订单回到申请前状态并可重新申请', async t => {
  const s = await stack(t);
  const auth = await s.login('buyer-cancel');
  const paid = await s.paidOrder(auth);

  await s.apply(auth, paid.id, { type: 'refund', reason: '不想要了' });
  const cancelled = await s.buyerAct(auth, paid.id, { action: 'cancel' });
  assert.equal(cancelled.afterSale.state, 'cancelled');
  assert.equal(cancelled.status, 'paid');
  assert.equal(cancelled.afterSaleOpen, true, '取消后可以重新申请');

  const again = await s.apply(auth, paid.id, { type: 'refund', reason: '商品与描述不符' });
  assert.equal(again.afterSale.outRefundNo, paid.id + 'R2');
  assert.equal(again.afterSale.state, 'applied');
});

test('售后：商家拒绝后回到待发货，保留类型并可再次申请换货', async t => {
  const s = await stack(t);
  const auth = await s.login('buyer-reject');
  const paid = await s.paidOrder(auth);

  await s.apply(auth, paid.id, { type: 'return', reason: '其他原因' });
  const rejected = await s.dealer(paid.id, { decision: 'reject', note: '已超过无理由退换时间' });
  assert.equal(rejected.afterSale.state, 'rejected');
  assert.equal(rejected.afterSale.note, '已超过无理由退换时间');
  assert.equal(rejected.status, 'paid');
  assert.equal(rejected.afterSaleOpen, true);

  const again = await s.apply(auth, paid.id, { type: 'exchange', reason: '尺寸/型号拍错' });
  assert.equal(again.afterSale.type, 'exchange');
  assert.equal(again.afterSale.outRefundNo, paid.id + 'R2');
});

test('售后：类型与权限校验，客户不能调用商家动作', async t => {
  const s = await stack(t);
  const auth = await s.login('buyer-guard');
  const paid = await s.paidOrder(auth);

  const badType = await s.req('/api/orders/' + paid.id + '/refund', { auth, body: { type: 'repair', reason: '其他原因' } });
  assert.equal(badType.status, 400);
  assert.match(badType.body.error, /售后类型/);

  const noReason = await s.req('/api/orders/' + paid.id + '/refund', { auth, body: { type: 'refund' } });
  assert.equal(noReason.status, 400);

  const anon = await s.req('/api/orders/' + paid.id + '/aftersale', { body: { action: 'cancel' } });
  assert.equal(anon.status, 401);

  await s.apply(auth, paid.id, { type: 'refund', reason: '不想要了' });
  // 客户伪造 scope=admin 也必须被管理员口令挡掉
  const fake = await s.req('/api/orders/' + paid.id + '/aftersale', { auth, body: { scope: 'admin', action: 'refund' } });
  assert.equal(fake.status, 401);
  // 仅退款单可直接由商家发起退款（等价于同意），退货退款则必须先进收货完成
  const direct = await s.dealer(paid.id, { decision: 'agree', offline: true, offlineVoucher: 'CASH-0001' });
  assert.equal(direct.status, 'refunding', '登记凭证后仍需二次确认到账');
  const done = await s.dealer(paid.id, { decision: 'agree', offline: true, confirmOffline: true, offlineVoucher: 'CASH-0001' });
  assert.equal(done.status, 'refunded');
  const late = await s.req('/api/orders/' + paid.id + '/aftersale', { auth: s.BASIC, body: { scope: 'admin', action: 'refund' } });
  assert.equal(late.status, 409, '已完成的售后不能重复退款');

  const missing = await s.req('/api/orders/WJ-NOPE/refund', { auth, body: { type: 'refund', reason: '不想要了' } });
  assert.equal(missing.status, 404);
});

test('售后记录：按买家隔离、按申请时间倒序，并支持状态过滤', async t => {
  const s = await stack(t);
  const auth = await s.login('buyer-list');
  const other = await s.login('buyer-list-other');
  const a = await s.paidOrder(auth);
  const b = await s.paidOrder(auth);
  const stranger = await s.paidOrder(other);

  await s.apply(auth, a.id, { type: 'refund', reason: '不想要了' });
  await s.apply(auth, b.id, { type: 'exchange', reason: '尺寸/型号拍错' });
  await s.apply(other, stranger.id, { type: 'refund', reason: '商品破损' });

  const rows = await s.okData('/api/my/after-sales', { auth });
  assert.equal(rows.length, 2, '只能看到自己的售后记录');
  assert.deepEqual(rows.map(r => r.orderId).sort(), [a.id, b.id].sort());
  assert.equal(rows[0].orderId, b.id, '最新申请排在最前');
  const exchange = rows.find(r => r.orderId === b.id);
  assert.equal(exchange.type, 'exchange');
  assert.equal(exchange.typeText, '换货');
  assert.equal(exchange.returnNeeded, true);
  assert.equal(exchange.state, 'applied');
  assert.equal(exchange.stateText, '待商家处理');
  assert.equal(exchange.itemTitle.length > 0, true);
  assert.equal(exchange.itemCount, 2);
  assert.ok(exchange.appliedAt);

  const onlyExchange = await s.okData('/api/my/after-sales?type=exchange', { auth });
  assert.equal(onlyExchange.length, 1);
  assert.equal(onlyExchange[0].orderId, b.id);

  const none = await s.okData('/api/my/after-sales?state=success', { auth });
  assert.equal(none.length, 0);
});
