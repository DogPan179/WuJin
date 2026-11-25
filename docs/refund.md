# 退款（售后）功能说明

买家在订单详情/订单列表发起退款申请 → 商家在后台同意或拒绝 → 同意后通过微信支付
「申请退款」接口原路退回 → 微信退款回调（或后台主动查询）把订单收口为「已退款」。
全部为**整单全额退款**（不支持部分金额退款），符合「7 天无理由退换」的实际承诺。

## 1. 订单状态与退款单状态

```
pending ──pay──> paid ──ship──> shipped ──confirm──> done
   │               │               │                  │
   └─ cancel ─> closed            └──── 申请退款 ─────┘
                                  ↓
                             refunding ──商家同意+微信成功──> refunded
                                  └──商家拒绝/退款失败──> 回退到申请前状态（paid / shipped / done）
```

- 订单状态（`order.status`）：`pending` 待付款、`paid` 待发货、`shipped` 待收货、`done` 已完成、
  `refunding` 退款中、`refunded` 已退款、`closed` 已取消。
- 退款单状态（`order.refund.state`）：`applied` 待商家处理、`processing` 微信处理中、
  `success` 已退款、`rejected` 商家已拒绝、`failed` 退款失败（金额/账户异常，需人工介入）。
- 可申请窗口（`order.refundable`，服务端唯一判定）：`paid`、`shipped`，以及 `done` 且确认收货时间在 **7 天内**。
- 退款单号（`out_refund_no`）= 订单号 + `R` + 第几次申请（如 `WJ20261125…R1`），≤32 字节、只含字母数字下划线。

## 2. 接口

买家（Bearer token）：

| 方法 | 路径 | body | 说明 |
| --- | --- | --- | --- |
| POST | `/api/orders/:id/refund` | `{ reason, note? }` | 申请退款；`reason` 必填 ≤60 字，`note` ≤200 字 |

管理端（HTTP Basic，`/admin/api/...` 前缀或带 Basic 头访问同路径）：

| 方法 | 路径 | body | 说明 |
| --- | --- | --- | --- |
| POST | `/api/orders/:id/refund` | `{ decision: 'agree', note?, offline? }` | 同意退款（调微信退款接口） |
| POST | `/api/orders/:id/refund` | `{ decision: 'reject', note? }` | 拒绝申请，订单回到申请前状态 |
| POST | `/api/orders/:id/refund` | `{ decision: 'sync' }` | 主动查询微信退款单，用于回调丢失时对账 |

微信退款结果回调：`POST /api/pay/refund-notify`（无需鉴权，走微信签名校验），
接收 `REFUND.SUCCESS` / `REFUND.ABNORMAL` / `REFUND.CLOSED`，校验
`out_refund_no` 与订单退款单一致、`mchid` 一致、订单为真实支付（`mode === 'v3'`）。

订单视图（`GET /api/orders`、`GET /api/orders/:id`、后台列表）追加：

```json
{
  "refundable": true,
  "refund": {
    "state": "applied",
    "outRefundNo": "WJ20261125…R1",
    "refundId": "",
    "amount": 39.8,
    "reason": "商品破损",
    "note": "外箱压坏，配件变形",
    "channel": "wechat",
    "appliedAt": "2026-11-25 09:12:03",
    "decidedAt": "",
    "refundedAt": ""
  }
}
```

## 3. 服务端部署要求

1. 已有真实支付配置（`WXPAY_MCHID`、`WXPAY_SERIAL_NO`、`WXPAY_APIV3_KEY`、
   `WXPAY_PRIVATE_KEY`、`WXPAY_PLATFORM_CERT`、`WXPAY_NOTIFY_URL`）不变。
2. 退款回调地址默认由 `WXPAY_NOTIFY_URL` 推导：`…/api/pay/notify` → `…/api/pay/refund-notify`。
   若支付与退款回调不在同一域名/路径，显式配置 `WXPAY_REFUND_NOTIFY_URL`。
3. 商户平台「API 安全」里绑定退款回调的域名必须与上面的地址一致；退款接口使用同一套商户私钥签名，
   无需额外证书（`/v3/refund/domestic/refunds` 属于普通 v3 接口）。
4. 退款资金从**商户余额**扣回买家，务必保证商户账户余额充足，否则退款单会进入 `ABNORMAL`，
   此时订单会回退为可再次处理，商家需到商户平台人工退款后在后台选「线下退款（仅登记）」收口。

## 4. 后台操作

- 订单管理新增「退款中」「已退款」两个标签，待处理角标与首页待办纳入「退款中」；
- 待发货/待收货/已完成订单多了「退款」按钮：可同意、拒绝、查询进度，可勾选
  「已通过微信商户平台/线下手工退款」只做登记（不调用接口，用于线下转账或商户平台手工退款）；
- 订单详情弹窗展示退款状态、金额、原因、时间与退款单号。

## 5. 小程序操作

- 订单详情页与订单列表：`refundable` 为真时显示「申请退款」，选原因（6 个固定选项）+ 选填说明后提交；
- 「退款中」状态显示「刷新进度」（`GET /api/orders/:id` 拉最新状态）与「联系商家」；
- 详情页新增「↩️ 退款信息」卡片；列表新增「退款中」「已退款」标签页。

## 6. 验证

```bash
node --test "tests/**/*.test.js"
```

`tests/refund.test.js` 覆盖：未支付不可申请、申请→拒绝→可再次申请、同意（线下登记）→已退款、
真实模式调用微信退款接口 + 回调收口 + 重复回调幂等、`REFUND.CLOSED` 回退 + `sync` 对账、
7 天可退窗口。

## 7. 待办与注意

- 当前为整单退款，部分退款需扩展 `amount.refund` 与库存/金额明细，接口已预留 `refund.amount` 字段。
- 优惠券在退款完成时自动回滚为 `unused`；下单不扣库存，因此退款不涉及库存回补。
- 微信退款成功后买家到账时间由微信与银行决定（一般 1~3 个工作日），页面文案不要承诺「立即到账」。
- 提审说明：本次改动新增页面 `pages/order-detail/order-detail`（已在 `app.json` 注册），
  上传后需重新提交审核才能在线上版本生效。
