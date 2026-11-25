/* 微信支付下单报文里的「商品描述 + 单品明细」：公众平台要求 description 是真实商品描述，
   并建议用 detail.goods_detail 给出单品信息（金额单位「分」，有优惠时传优惠后单价）。 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { payGoods } = require('../server/index');

test('payGoods：单商品单数量，描述取商品名', () => {
  const out = payGoods({ items: [{ id: 'WJ-0005', name: '304 不锈钢膨胀螺丝 M8×100', price: 19.9, count: 1 }], discount: 0, total: 19.9 });
  assert.equal(out.description, '304 不锈钢膨胀螺丝 M8×100');
  assert.deepEqual(out.goods_detail, [
    { merchant_goods_id: 'WJ-0005', goods_name: '304 不锈钢膨胀螺丝 M8×100', quantity: 1, unit_price: 1990 }
  ]);
});

test('payGoods：单商品多数量，描述带 ×N，单价按件计', () => {
  const out = payGoods({ items: [{ id: 'WJ-0005', name: '膨胀螺丝', price: 19.9, count: 2 }], discount: 0, total: 39.8 });
  assert.equal(out.description, '膨胀螺丝 ×2');
  assert.deepEqual(out.goods_detail[0], { merchant_goods_id: 'WJ-0005', goods_name: '膨胀螺丝', quantity: 2, unit_price: 1990 });
});

test('payGoods：多商品时描述为首件 + 等N件商品，明细逐条给出', () => {
  const out = payGoods({
    items: [
      { id: 'WJ-0001', name: '冲击钻', price: 299, count: 1 },
      { id: 'WJ-0005', name: '膨胀螺丝', price: 19.9, count: 2 }
    ],
    discount: 0,
    total: 338.8
  });
  assert.equal(out.description, '冲击钻 等3件商品');
  assert.deepEqual(out.goods_detail.map(g => [g.merchant_goods_id, g.quantity, g.unit_price]), [
    ['WJ-0001', 1, 29900],
    ['WJ-0005', 2, 1990]
  ]);
});

test('payGoods：优惠按小计占比分摊，unit_price 为优惠后单价且总差额不丢分', () => {
  const out = payGoods({
    items: [
      { id: 'WJ-0001', name: '冲击钻', price: 100, count: 1 },
      { id: 'WJ-0002', name: '卷尺', price: 50, count: 2 }
    ],
    discount: 20, // 2000 分
    total: 180
  });
  const paid = out.goods_detail.reduce((s, g) => s + g.unit_price * g.quantity, 0);
  assert.equal(paid, 20000 - 2000, '明细实付合计应等于商品小计减优惠');
  // 100 元那件分摊 1000 分，实付 9000 分；50 元×2 分摊 1000 分，实付 9000 分（单件 4500 分）
  assert.deepEqual(out.goods_detail.map(g => g.unit_price), [9000, 4500]);
});

test('payGoods：优惠超过小计时按小计封顶，单价最低 1 分', () => {
  const out = payGoods({ items: [{ id: 'WJ-0003', name: '螺丝', price: 0.01, count: 1 }], discount: 99, total: 0.01 });
  assert.equal(out.goods_detail[0].unit_price, 1);
});

test('payGoods：merchant_goods_id 清洗掉非法字符并截断 32 位，全非法时兜底 SKU 序号', () => {
  const out = payGoods({
    items: [
      { id: 'A'.repeat(40) + '@#', name: '长编号商品', price: 1, count: 1 },
      { id: '中文/编号', name: '无合法字符商品', price: 1, count: 1 }
    ],
    discount: 0,
    total: 2
  });
  assert.equal(out.goods_detail[0].merchant_goods_id, 'A'.repeat(32));
  assert.equal(out.goods_detail[1].merchant_goods_id, 'SKU2');
  out.goods_detail.forEach(g => assert.match(g.merchant_goods_id, /^[a-zA-Z0-9_-]{1,32}$/));
});

test('payGoods：描述超 127 字符截断，空明细时用订单金额兜底', () => {
  const long = payGoods({ items: [{ id: 'WJ-0001', name: '超'.repeat(200), price: 1, count: 1 }], total: 1 });
  assert.equal(long.description.length, 127);

  const empty = payGoods({ items: [], discount: 0, total: 12.5 });
  assert.equal(empty.description, '五金商城商品');
  assert.deepEqual(empty.goods_detail, [{ merchant_goods_id: 'SKU1', goods_name: '五金商城商品', quantity: 1, unit_price: 1250 }]);
});
