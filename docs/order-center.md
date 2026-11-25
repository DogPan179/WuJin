# 微信「订单管理-订单信息」接入说明

> 对应公众平台提示：**待接入订单管理-订单信息录入**
> 参考文档：JSAPI 下单 <https://pay.weixin.qq.com/doc/v3/merchant/4012791856>

## 1. 为什么会弹这条提示

微信自 2023 年起要求所有**交易类小程序**把「订单信息」接入微信订单中心：

1. **下单接口的商品信息不合规**。`POST /v3/pay/transactions/jsapi` 的 `description` 是用户微信账单里
   看到的商品描述，必须是能真实代表商品的文案；同时建议通过 `detail.goods_detail` 传单品明细
   （商品编号 / 名称 / 数量 / 单价）。本项目原来把 `description` 写死成
   `'五金商城·订单' + 订单号`，属于「模糊描述」，微信会判定未接入订单信息。
2. **没登记「小程序商品订单详情 path」**。用户从微信「我 → 服务 → 钱包账单」或订单中心点进某笔订单时，
   微信需要知道你小程序里哪个页面能展示这笔订单；不登记会导致交易类小程序支付被拦截
   （用户侧表现为「小程序违规，付款功能不可用」），并且无法通过代码审核。

## 2. 服务端改动

### `server/index.js` — `payGoods(order)`

新增纯函数，把订单折算成微信下单报文需要的「商品描述 + 单品明细」，并已导出供测试使用：

```js
const { payGoods } = require('./server/index');
payGoods(order) // → { description, goods_detail: [{ merchant_goods_id, goods_name, quantity, unit_price }] }
```

规则：

| 场景 | description |
| --- | --- |
| 单商品 × 1 | 商品名，如 `304 不锈钢膨胀螺丝 M8×100（100 支装）` |
| 单商品 × N | `商品名 ×N` |
| 多商品 | `首件商品名 等M件商品`（M 为总件数） |
| 超 127 字符 | 截断到 127 |
| 无明细（历史订单兜底） | `五金商城商品` |

`goods_detail` 规则：

- `merchant_goods_id`：取商品编号，过滤成 `[a-zA-Z0-9_-]` 并截断 32 位；清洗后为空则用 `SKU序号` 兜底。
- `goods_name`：商品名（≤256 字符）。
- `quantity`：购买件数。
- `unit_price`：**分**为单位，按各商品小计占比分摊订单优惠（`discount`）后的单价，四舍五入且最低 1 分；
  尾项吃掉分摊余数，保证 `Σ unit_price × quantity` 等于「商品小计 − 优惠」。

`POST /api/orders/:id/pay` 的调用点（`server/index.js` 支付分支）改为：

```js
const goods = payGoods(o);
payment.jsapi({ openid, out_trade_no: o.id, amountYuan: o.total,
  description: goods.description, detail: { goods_detail: goods.goods_detail } });
```

### `server/wechatpay.js` — `jsapi(opts)`

`jsapi()` 现在会在 `opts.detail.goods_detail` 非空时把它透传到下单报文：

```js
body.detail = { goods_detail: opts.detail.goods_detail };
```

（微信限制：`detail` 压缩后总长 ≤ 6144 字节，所以明细只放必要字段。）

## 3. 小程序改动

新增订单详情页 `pages/order-detail/order-detail`（已注册到 `miniprogram/app.json`），
它就是「小程序商品订单详情 path」的落地页：

- 参数兼容：`out_trade_no`（微信订单中心跳转时带）、`id`、`orderId`、`order_no`，均会 `decodeURIComponent`。
- 数据来源：`api.getMyOrder(id)`（`GET /api/orders/:id`，按 openid 校验归属）。
- 页面能力：状态横幅、收货地址、商品明细与金额明细、订单编号（可复制）/下单时间/支付时间/快递单号/买家留言，
  底部按状态给出「去付款 / 取消订单 / 提醒发货 / 联系商家 / 查看物流 / 确认收货 / 评价 / 再次购买」，
  以及退款相关：「申请退款」「刷新进度」+「↩️ 退款信息」卡片（状态/金额/原因/商家说明/申请与到账时间）。
- 订单状态枚举：`pending` 待付款、`paid` 待发货、`shipped` 待收货、`done` 已完成、
  `refunding` 退款中、`refunded` 已退款、`closed` 已取消（退款细节见 [docs/refund.md](./refund.md)）。
- 加载失败或订单不存在时提供「查看我的订单」「返回首页」兜底，符合订单中心「不得出现加载失败白屏」的要求。

订单列表 `pages/orders/orders` 的卡片头部新增「详情 ›」，点击进入该详情页（便于自测）。

## 4. 公众平台要填的内容

小程序后台 → **支付与交易 → 订单管理 → 订单信息录入**：

| 字段 | 填写值 |
| --- | --- |
| 小程序订单中心 path | `pages/orders/orders` |
| 小程序商品订单详情 path | `pages/order-detail/order-detail?out_trade_no=${商品订单号}` |

注意：

- `${商品订单号}` 是**占位符，必须原样复制**，不要换成真实订单号；微信会用支付预下单接口里的
  `out_trade_no`（本站订单号，如 `WJ20261125…`）替换它。
- 订单中心 path 只填主 path，**不拼接参数**、不含中文字符；进入后不得自动跳首页。
- path 必须存在于小程序的**线上版本或提审版本**，否则会提示「无效的路径，路径必须存在于你小程序的线上或提审版本中」。
  所以流程是：先发布（或提审）带 `order-detail` 页面的版本 → 再回后台录入 path。
- 录入后通常 5 分钟～用户重新进入小程序后生效。

### 过渡方案（新版还没提审时先解除违规提示）

`pages/orders/orders` 是线上版本已有的页面，`orders` 页现在支持带订单号进入（`out_trade_no` / `orderId` / `order_no`），
收到就直接 `redirectTo` 到订单详情页。所以可以临时登记：

```
pages/orders/orders?out_trade_no=${商品订单号}
```

老版本（不含详情页）打开时只是进入订单列表，用户同样能找回该订单；等包含 `order-detail` 的版本上线后，
同一串 path 会自动跳到详情页，无需再改登记值（也可以再改成 `pages/order-detail/order-detail?out_trade_no=${商品订单号}`）。

## 5. 验证

1. 单元/集成测试：`node --test "tests/**/*.test.js"`
   - `tests/pay-goods.test.js` 覆盖描述文案、优惠分摊、单价最低 1 分、`merchant_goods_id` 清洗与截断。
   - `tests/miniprogram-realpay.test.js` 断言真实支付链路传给微信的 `description` 是商品名（不再是订单号），
     且 `detail.goods_detail` 与订单商品一致。
2. 线上真机：下单 → 支付时微信账单里显示的是商品名 → 从微信「账单详情 → 订单详情」点进小程序，
   应落到 `pages/order-detail/order-detail` 并正确显示该笔订单。
3. 公众平台提示页刷新后应显示已接入（如仍提示，先确认线上版本包含上述 path）。
