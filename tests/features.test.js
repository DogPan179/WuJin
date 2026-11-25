const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createServer } = require('../server/index');

const APPID = 'wx-fixture';
const ENV = {
  WX_APPID: APPID, WX_APP_SECRET: 'fixture-not-a-real-secret',
  SESSION_SECRET: 'test-only-012345678901234567890123456789',
  ADMIN_USER: 'shop', ADMIN_PASSWORD: 'test-only-1234567890',
  MOCK_PAY: '1', PUBLIC_ORIGIN: 'https://shop.example.test'
};
const BASIC = 'Basic ' + Buffer.from(ENV.ADMIN_USER + ':' + ENV.ADMIN_PASSWORD).toString('base64');
const ADDRESS = { name: 'Buyer', phone: '13800000000', text: 'Example address' };
const orderBody = { items: [{ id: 'WJ-0005', count: 2, price: 0.01 }], address: ADDRESS, total: 0.01 };
const fakePayment = {
  async code2session(code, appid, secret) {
    assert.equal(appid, APPID);
    assert.equal(secret, ENV.WX_APP_SECRET);
    if (!/^[a-z_]+$/.test(code)) throw Object.assign(new Error('rejected'), { code: 'WX_LOGIN_REJECTED' });
    return 'openid_' + code;
  },
  isReady: () => true,
  cfg: () => ({ appid: APPID, mchid: 'merchant-fixture' }),
  jsapi: async () => ({ package: 'prepay_id=test' }),
  verifyNotify: (headers, raw) => JSON.parse(raw),
  decryptResource: value => value
};

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-feature-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const server = createServer({ env: { ...ENV, DATA_DIR: dir }, payment: fakePayment });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  async function req(url, { auth, body, method = body === undefined ? 'GET' : 'POST', headers } = {}) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + url, {
      method, redirect: 'manual',
      headers: { ...(auth ? { Authorization: auth } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const type = response.headers.get('content-type');
    return { status: response.status, headers: response.headers, body: type && type.includes('application/json') ? await response.json() : await response.text() };
  }
  const login = async code => {
    const response = await req('/api/auth/login', { body: { code } });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return 'Bearer ' + response.body.data.token;
  };
  const okData = async (url, options) => {
    const response = await req(url, options);
    assert.equal(response.status, 200, url + ' → ' + JSON.stringify(response.body));
    return response.body.data;
  };
  // 下单 → mock 支付 → 后台发货 → 确认收货，返回 done 订单
  async function doneOrder(auth) {
    const created = await okData('/api/orders', { auth, body: orderBody });
    await okData('/api/orders/' + created.id + '/pay', { auth, body: {} });
    await okData('/api/orders/' + created.id + '/mock-notify', { auth, body: {} });
    await okData('/admin/api/orders/' + created.id + '/ship', { auth: BASIC, body: { express: 'SF1234567890', company: '顺丰速运' } });
    const done = await okData('/api/orders/' + created.id + '/confirm', { auth, body: {} });
    assert.equal(done.status, 'done');
    return done;
  }
  return { req, login, okData, doneOrder };
}

test('地址簿：增删改查、默认地址唯一、按用户隔离', async t => {
  const { req, login, okData } = await fixture(t);
  const alice = await login('alice');
  const bob = await login('bob');
  assert.equal((await req('/api/addresses')).status, 401);

  const home = await okData('/api/addresses', {
    auth: alice,
    body: { name: '张三', phone: '13800000001', region: ['广东省', '深圳市', '南山区'], detail: '科技园 1 栋 101', tag: '家' }
  });
  assert.equal(home.def, true);
  assert.equal(home.text, '广东省深圳市南山区 科技园 1 栋 101');

  const work = await okData('/api/addresses', {
    auth: alice,
    body: { name: '张三', phone: '13800000001', region: ['广东省', '深圳市', '福田区'], detail: '车公庙 2 栋', tag: '公司', def: true }
  });
  assert.equal(work.def, true);
  let list = await okData('/api/addresses', { auth: alice });
  assert.equal(list.length, 2);
  assert.equal(list[0].id, work.id, '默认地址排在最前');
  assert.equal(list.filter(a => a.def).length, 1);

  list = await okData('/api/addresses/' + home.id + '/default', { auth: alice, body: {} });
  assert.equal(list.def, true);
  const refreshed = await okData('/api/addresses', { auth: alice });
  assert.deepEqual(refreshed.map(a => a.def), [true, false]);

  const edited = await okData('/api/addresses/' + home.id, {
    auth: alice,
    body: { name: '李四', phone: '13900000002', region: ['广东省', '深圳市', '南山区'], detail: '深南大道 9008 号', tag: '家' }
  });
  assert.equal(edited.name, '李四');
  assert.equal(edited.def, true, '默认地址编辑后仍为默认');

  assert.equal((await req('/api/addresses', { auth: alice, body: { name: 'x', phone: '123', region: ['a'], detail: 'bb' } })).status, 400);
  assert.deepEqual(await okData('/api/addresses', { auth: bob }), [], '地址按用户隔离');

  assert.equal((await req('/api/addresses/' + home.id, { auth: bob, method: 'DELETE' })).status, 404);
  assert.equal(await okData('/api/addresses/' + home.id, { auth: alice, method: 'DELETE' }), true);
  const rest = await okData('/api/addresses', { auth: alice });
  assert.equal(rest.length, 1);
  assert.equal(rest[0].def, true, '删除默认地址后自动补默认');
});

test('收藏：加入、列出、取消，下架商品不可收藏', async t => {
  const { req, login, okData } = await fixture(t);
  const alice = await login('alice');
  assert.equal((await req('/api/favorites')).status, 401);

  assert.deepEqual(await okData('/api/favorites/' + 'WJ-0005', { auth: alice, body: {} }), { favorited: true });
  assert.deepEqual(await okData('/api/favorites/' + 'WJ-0005', { auth: alice, body: {} }), { favorited: true }, '重复收藏幂等');
  const list = await okData('/api/favorites', { auth: alice });
  assert.equal(list.length, 1);
  assert.equal(list[0].goodsId, 'WJ-0005');
  assert.equal(list[0].goods.name.includes('膨胀螺丝'), true);

  const detail = await okData('/api/goods/WJ-0005', { auth: alice });
  assert.equal(detail.favorited, true);
  const anonymous = await okData('/api/goods/WJ-0005');
  assert.equal(anonymous.favorited, false);

  assert.equal((await req('/api/favorites/WJ-0015', { auth: alice, body: {} })).status, 404, '下架商品不可收藏');
  assert.deepEqual(await okData('/api/favorites/WJ-0005', { auth: alice, method: 'DELETE' }), { favorited: false });
  assert.deepEqual(await okData('/api/favorites', { auth: alice }), []);
});

test('评价：完成后才能评、一单一评、评分聚合、后台可隐藏与删除', async t => {
  const { req, login, okData, doneOrder } = await fixture(t);
  const alice = await login('alice');
  const bob = await login('bob');

  const pending = await okData('/api/orders', { auth: alice, body: orderBody });
  assert.equal((await req('/api/orders/' + pending.id + '/review', { auth: alice, body: { rating: 5, content: '好' } })).status, 409);

  const done = await doneOrder(alice);
  assert.equal((await req('/api/orders/' + done.id + '/review', { auth: bob, body: { rating: 5 } })).status, 404, '他人订单不可评价');
  assert.equal((await req('/api/orders/' + done.id + '/review', { auth: alice, body: { rating: 9 } })).status, 400);

  const reviewed = await okData('/api/orders/' + done.id + '/review', {
    auth: alice,
    body: { rating: 5, content: '包装很结实，螺丝做工不错', images: [] }
  });
  assert.equal(reviewed.review.rating, 5);
  assert.equal(reviewed.review.nick, 'B**', '昵称脱敏');
  assert.equal((await req('/api/orders/' + done.id + '/review', { auth: alice, body: { rating: 4 } })).status, 409, '一单一评');
  assert.equal((await okData('/api/orders/' + done.id, { auth: alice })).reviewed, true);

  const reviews = await okData('/api/goods/WJ-0005/reviews');
  assert.equal(reviews.total, 1);
  assert.equal(reviews.avgRating, 5);
  assert.equal(reviews.list[0].content.includes('螺丝'), true);

  const detail = await okData('/api/goods/WJ-0005');
  assert.equal(detail.reviewCount, 1);
  assert.equal(detail.rating, 5);

  const adminList = await okData('/admin/api/reviews?goodsId=WJ-0005', { auth: BASIC });
  assert.equal(adminList.total, 1);
  assert.equal(adminList.list[0].nick, 'Buyer', '后台看到原始昵称');
  const reviewId = adminList.list[0].id;

  await okData('/admin/api/reviews/' + reviewId, { auth: BASIC, body: { hidden: true } });
  assert.equal((await okData('/api/goods/WJ-0005/reviews')).total, 0, '隐藏后不对外展示');
  await okData('/admin/api/reviews/' + reviewId, { auth: BASIC, body: { hidden: false } });
  assert.equal((await okData('/api/goods/WJ-0005/reviews')).total, 1);

  assert.equal(await okData('/admin/api/reviews/' + reviewId, { auth: BASIC, method: 'DELETE' }), true);
  assert.equal((await okData('/api/goods/WJ-0005/reviews')).total, 0);
  assert.equal((await okData('/api/orders/' + done.id, { auth: alice })).reviewed, false);
});

test('提醒发货与物流：状态门禁、10 分钟限流、发货写入公司与轨迹', async t => {
  const { req, login, okData } = await fixture(t);
  const alice = await login('alice');
  const pending = await okData('/api/orders', { auth: alice, body: orderBody });
  assert.equal((await req('/api/orders/' + pending.id + '/remind', { auth: alice, body: {} })).status, 409, '待付款不可提醒');
  assert.equal((await req('/api/orders/' + pending.id + '/logistics', { auth: alice })).status, 404, '未发货无物流');

  await okData('/api/orders/' + pending.id + '/pay', { auth: alice, body: {} });
  await okData('/api/orders/' + pending.id + '/mock-notify', { auth: alice, body: {} });
  const reminded = await okData('/api/orders/' + pending.id + '/remind', { auth: alice, body: {} });
  assert.equal(reminded.remindCount, 1);
  assert.match(reminded.remindAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.equal((await req('/api/orders/' + pending.id + '/remind', { auth: alice, body: {} })).status, 429, '10 分钟内重复提醒被限流');

  const adminOrders = await okData('/admin/api/orders', { auth: BASIC });
  const adminView = adminOrders.find(o => o.id === pending.id);
  assert.equal(adminView.remindCount, 1, '后台可见提醒发货');

  const shipped = await okData('/admin/api/orders/' + pending.id + '/ship', { auth: BASIC, body: { express: 'YT9988776655', company: '圆通速递' } });
  assert.equal(shipped.status, 'shipped');
  assert.equal(shipped.shipping.company, '圆通速递');

  let logistics = await okData('/api/orders/' + pending.id + '/logistics', { auth: alice });
  assert.equal(logistics.company, '圆通速递');
  assert.equal(logistics.no, 'YT9988776655');
  assert.deepEqual(logistics.traces, []);

  const traces = [
    { time: '2026-11-20 09:10:00', text: '【深圳市】快件已揽收' },
    { time: '2026-11-20 21:30:00', text: '【深圳市】已到达深圳转运中心' }
  ];
  await okData('/admin/api/orders/' + pending.id + '/logistics', { auth: BASIC, body: { company: '圆通速递', no: 'YT9988776655', traces } });
  logistics = await okData('/api/orders/' + pending.id + '/logistics', { auth: alice });
  assert.equal(logistics.traces.length, 2);
  assert.equal(logistics.traces[1].text.includes('转运中心'), true);
  assert.equal((await req('/admin/api/orders/' + pending.id + '/logistics', { auth: BASIC, body: { traces: [{ text: 'x' }] }, headers: { Origin: 'https://unrelated.example.test' } })).status, 403);
});

test('优惠券：后台建券、领取去重、下单抵扣、取消返还、过期失效', async t => {
  const { req, login, okData } = await fixture(t);
  const alice = await login('alice');
  const bob = await login('bob');

  const amountCoupon = await okData('/admin/api/coupons', {
    auth: BASIC,
    body: { title: '满 30 减 10', type: 'amount', threshold: 30, amount: 10, total: 100, startAt: '2026-01-01 00:00:00', endAt: '2027-12-31 23:59:59', on: true }
  });
  const percentCoupon = await okData('/admin/api/coupons', {
    auth: BASIC,
    body: { title: '全场 8 折券', type: 'percent', percent: 20, threshold: 0, total: 50, on: true }
  });
  const expiredCoupon = await okData('/admin/api/coupons', {
    auth: BASIC,
    body: { title: '已过期券', type: 'amount', threshold: 0, amount: 5, total: 10, startAt: '2025-01-01 00:00:00', endAt: '2025-12-31 23:59:59', on: true }
  });
  assert.equal((await req('/admin/api/coupons', { auth: BASIC, body: { title: '', type: 'amount', amount: 1, threshold: 0 } })).status, 400);

  const publicList = await okData('/api/coupons', { auth: alice });
  assert.equal(publicList.list.some(c => c.id === expiredCoupon.id), false, '过期券不展示');
  assert.equal(publicList.list.length, 2);

  const claimed = await okData('/api/coupons/' + amountCoupon.id + '/claim', { auth: alice, body: {} });
  assert.equal(claimed.coupon.status, 'unused');
  assert.equal(claimed.coupon.threshold, 30);
  assert.equal((await req('/api/coupons/' + amountCoupon.id + '/claim', { auth: alice, body: {} })).status, 409, '重复领取');
  assert.equal((await req('/api/coupons/' + expiredCoupon.id + '/claim', { auth: alice, body: {} })).status, 409, '过期券不可领');

  const after = await okData('/api/coupons', { auth: alice });
  assert.equal(after.list.find(c => c.id === amountCoupon.id).claimedByMe, true);
  assert.equal(after.list.find(c => c.id === amountCoupon.id).claimed, 1);

  let mine = await okData('/api/my/coupons?status=unused', { auth: alice });
  assert.equal(mine.length, 1);

  // 商品小计 39.8 元，满足满 30 减 10；运费 8 元
  const order = await okData('/api/orders', { auth: alice, body: { ...orderBody, couponId: claimed.coupon.id } });
  assert.equal(order.discount, 10);
  assert.equal(order.total, 37.8);
  assert.equal(order.couponId, claimed.coupon.id);
  mine = await okData('/api/my/coupons', { auth: alice });
  assert.equal(mine[0].status, 'used');
  assert.equal(mine[0].orderId, order.id);

  assert.equal((await req('/api/orders', { auth: alice, body: { ...orderBody, couponId: claimed.coupon.id } })).status, 409, '同一张券不能重复使用');

  await okData('/api/orders/' + order.id + '/cancel', { auth: alice, body: {} });
  mine = await okData('/api/my/coupons?status=unused', { auth: alice });
  assert.equal(mine.length, 1, '取消订单返还优惠券');
  assert.equal(mine[0].orderId, '');

  // 折扣券
  const bobCoupon = await okData('/api/coupons/' + percentCoupon.id + '/claim', { auth: bob, body: {} });
  const discounted = await okData('/api/orders', { auth: bob, body: { ...orderBody, couponId: bobCoupon.coupon.id } });
  assert.equal(discounted.discount, 7.96, '39.8 × 20% = 7.96');
  assert.equal(discounted.total, 39.84);

  // 门槛不足
  const small = await okData('/admin/api/coupons', {
    auth: BASIC, body: { title: '满 999 减 100', type: 'amount', threshold: 999, amount: 100, total: 10, on: true }
  });
  const smallClaim = await okData('/api/coupons/' + small.id + '/claim', { auth: bob, body: {} });
  assert.equal((await req('/api/orders', { auth: bob, body: { ...orderBody, couponId: smallClaim.coupon.id } })).status, 409, '未达门槛');

  // 后台编辑与删除
  const edited = await okData('/admin/api/coupons', { auth: BASIC, body: { id: small.id, title: '满 999 减 120', type: 'amount', threshold: 999, amount: 120, total: 10, on: false } });
  assert.equal(edited.title, '满 999 减 120');
  assert.equal(edited.on, false);
  const adminList = await okData('/admin/api/coupons', { auth: BASIC });
  assert.equal(adminList.list.find(c => c.id === small.id).usedCount >= 0, true);
  assert.equal(await okData('/admin/api/coupons/' + small.id, { auth: BASIC, method: 'DELETE' }), true);
  assert.equal((await okData('/admin/api/coupons', { auth: BASIC })).list.some(c => c.id === small.id), false);
});

test('老库缺新字段时自动补齐，不影响启动', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wujin-migrate-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, 'db.json'), JSON.stringify({ cats: [], goods: [], orders: [], site: {}, seq: 9000 }));
  const server = createServer({ env: { ...ENV, DATA_DIR: dir }, payment: fakePayment });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/addresses', { headers: { Authorization: 'Bearer invalid' } });
  assert.ok([401, 403].includes(response.status), '登录校验正常，说明服务已启动');
  const db = JSON.parse(await fs.readFile(path.join(dir, 'db.json'), 'utf8'));
  assert.deepEqual(db.addresses, []);
  assert.deepEqual(db.favorites, []);
  assert.deepEqual(db.reviews, []);
  assert.deepEqual(db.coupons, []);
  assert.deepEqual(db.userCoupons, []);
});
