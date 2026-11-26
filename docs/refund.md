# 退款与售后功能说明

买家在订单详情/订单列表发起**售后申请**（仅退款 / 退货退款 / 换货 / 补寄）→ 商家在后台同意或拒绝 →
需要寄回的类型等买家填写寄回单号、商家确认收货 → 涉及退款的走微信「申请退款」接口原路退回（或线下登记），
换货/补寄由商家寄出后收口。全部为**整单**处理（不支持按商品行或部分金额退款），符合「7 天无理由退换」的实际承诺。

## 1. 订单状态与售后单状态

```
pending ──pay──> paid ──ship──> shipped ──confirm──> done
   │               │               │                  │
   └─ cancel ─> closed            └──── 申请售后 ─────┘
                                  ↓
                            refunding ──售后完成──> refunded（涉及退款）
                                  │              └─> paid / shipped / done（换货、补寄、仅补偿类）
                                  └──商家拒绝/买家取消/退款失败──> 回退到申请前状态
```

- 订单状态（`order.status`）：`pending` 待付款、`paid` 待发货、`shipped` 待收货、`done` 已完成、
  `refunding` 售后处理中、`refunded` 已退款、`closed` 已取消。
- 售后类型（`order.refund.type`）：

  | type | 名称 | 是否需买家寄回 | 是否涉及退款 |
  | --- | --- | --- | --- |
  | `refund` | 仅退款 | 否 | 是（整单实付） |
  | `return` | 退货退款 | 是 | 是（整单实付） |
  | `exchange` | 换货 | 是 | 否（`amount` 记 0） |
  | `reship` | 补寄 | 否 | 否（`amount` 记 0） |

- 售后单状态（`order.refund.state`）：`applied` 待商家处理、`returning` 待买家寄回、
  `received` 已寄回待商家处理、`processing` 微信退款处理中、`success` 售后完成、
  `rejected` 商家已拒绝、`failed` 退款失败（金额/账户异常，需人工介入）、`cancelled` 买家已取消。
- 可申请窗口（`order.afterSaleOpen`，服务端唯一判定）：`paid`、`shipped`，以及 `done` 且确认收货时间在 **7 天内**；
  且该订单没有处于 `success` 的售后单。`order.refundable` 保留为同义的旧字段（不含「已完成售后」判定）。
- 售后单号（`out_refund_no`）= 订单号 + `R` + 第几次申请（如 `WJ20261125…R1`），≤32 字节、只含字母数字下划线。

### 状态流转（按类型）

| 类型 | 商家同意后 | 买家动作 | 商家动作 | 终态 |
| --- | --- | --- | --- | --- |
| 仅退款 | 直接进入退款（线下登记或调微信退款） | 可取消申请 | 同意 / 拒绝 / 查询进度 | `success` → 订单 `refunded` |
| 退货退款 | `returning`（待买家寄回） | 填寄回单号 → `received`；可取消 | 同意时填写寄回地址；确认收货 → `received`；再发起退款 | `success` → 订单 `refunded` |
| 换货 | `returning`（待买家寄回） | 填寄回单号 → `received`；可取消 | 确认收货 → 填换货寄出单号 → `success` | 订单回到申请前状态，商家按换货单重新发货 |
| 补寄 | `received`（无需寄回） | 可取消 | 填补寄寄出单号 → `success` | 订单回到申请前状态，商家按补寄单发货 |

## 2. 接口

买家（Bearer token，小程序登录态）：

| 方法 | 路径 | body | 说明 |
| --- | --- | --- | --- |
| POST | `/api/orders/:id/refund` | `{ type?, reason, note?, images? }` | 申请售后；`type` 缺省为 `refund`，非法值 400；`reason` 必填 ≤60 字；`note` ≤200 字；`images` 最多 6 张 |
| POST | `/api/orders/:id/aftersale` | `{ action: 'return', company?, no }` | 填写寄回快递单号（仅 `return`/`exchange` 且状态为 `returning`） |
| POST | `/api/orders/:id/aftersale` | `{ action: 'cancel' }` | 取消售后申请（仅 `applied`/`returning`），订单回到申请前状态 |
| GET | `/api/my/after-sales` | —（可选 `?state=…&type=…`） | 售后记录列表，按申请时间倒序 |

管理端（HTTP Basic，`/admin/api/...` 前缀或带 Basic 头访问同路径）：

| 方法 | 路径 | body | 说明 |
| --- | --- | --- | --- |
| POST | `/api/orders/:id/refund` | `{ decision: 'agree', address?, note?, offline? }` | 同意售后：`refund` 直接退款；`return`/`exchange` 转 `returning`；`reship` 转 `received` |
| POST | `/api/orders/:id/refund` | `{ decision: 'reject', note? }` | 拒绝申请，订单回到申请前状态 |
| POST | `/api/orders/:id/refund` | `{ decision: 'sync' }` | 主动查询微信退款单，用于回调丢失时对账 |
| POST | `/api/orders/:id/aftersale` | `{ scope: 'admin', action: 'receive' }` | 确认收到退回商品（`returning` → `received`） |
| POST | `/api/orders/:id/aftersale` | `{ scope: 'admin', action: 'ship', company?, no }` | 换货/补寄寄出，售后完成（`exchange` 需先 `received`） |
| POST | `/api/orders/:id/aftersale` | `{ scope: 'admin', action: 'refund', note?, offline? }` | 退货退款确认收货后发起退款（比 `/refund` 更明确，语义等价） |

> `/api/orders/:id/aftersale` 的商家动作必须带 `scope: 'admin'` **并且**通过 Basic 管理员口令校验；
> 买家携带自己的 token 伪造 `scope: 'admin'` 会被 401 拒绝（见 `tests/aftersale.test.js`）。

微信退款结果回调：`POST /api/pay/refund-notify`（无需鉴权，走微信签名校验），
接收 `REFUND.SUCCESS` / `REFUND.ABNORMAL` / `REFUND.CLOSED`，校验
`out_refund_no` 与售后单一致、`mchid` 一致、订单为真实支付（`mode === 'v3'`）。

订单视图（`GET /api/orders`、`GET /api/orders/:id`、后台列表）追加：

```json
{
  "afterSaleOpen": true,
  "refundable": true,
  "afterSale": {
    "type": "return",
    "typeText": "退货退款",
    "returnNeeded": true,
    "state": "returning",
    "stateText": "待买家寄回",
    "outRefundNo": "WJ20261125…R1",
    "refundId": "",
    "amount": 39.8,
    "reason": "商品破损",
    "note": "外箱压坏，配件变形",
    "images": ["/uploads/…jpg"],
    "channel": "wechat",
    "returnAddress": "浙江省杭州市…",
    "returnCompany": "",
    "returnNo": "",
    "exchangeCompany": "",
    "exchangeNo": "",
    "appliedAt": "2026-11-25 09:12:03",
    "decidedAt": "2026-11-25 10:02:11",
    "receivedAt": "",
    "refundedAt": "",
    "completedAt": ""
  }
}
```

`refund` 与 `afterSale` 指向同一份数据（保留旧字段名以兼容既有调用方）。

## 3. 服务端部署要求

1. 已有真实支付配置（`WXPAY_MCHID`、`WXPAY_SERIAL_NO`、`WXPAY_APIV3_KEY`、
   `WXPAY_PRIVATE_KEY`、`WXPAY_PLATFORM_CERT`、`WXPAY_NOTIFY_URL`）不变。
2. 退款回调地址默认由 `WXPAY_NOTIFY_URL` 推导：`…/api/pay/notify` → `…/api/pay/refund-notify`。
   若支付与退款回调不在同一域名/路径，显式配置 `WXPAY_REFUND_NOTIFY_URL`。
3. 商户平台「API 安全」里绑定退款回调的域名必须与上面的地址一致；退款接口使用同一套商户私钥签名，
   无需额外证书（`/v3/refund/domestic/refunds` 属于普通 v3 接口）。
4. 退款资金从**商户余额**扣回买家，务必保证商户账户余额充足，否则退款单会进入 `ABNORMAL`，
   此时订单会回退为可再次处理，商家需到商户平台人工退款后在后台选「线下退款（仅登记）」收口。
5. **本次改动必须重新发布 `server/` 并在小程序端上传新版本**：线上旧版本没有
   `/api/orders/:id/aftersale` 与 `/api/my/after-sales`，调用会返回 404。

## 4. 后台操作

- 订单管理新增「处理中售后」（`applied`/`returning`/`received`/`processing` 汇总）、「售后中」「已退款」标签，
  待处理角标与首页待办纳入售后单；订单行状态下方显示「售后类型 · 售后状态」。
- 「售后中」订单的按钮为「处理售后」，弹窗按类型与状态动态给出可用动作：
  - 同意（可填寄回地址 / 勾选线下退款）、拒绝、查询退款进度；
  - 退货退款/换货在「待买家寄回」时可「确认收货」；
  - 退货退款确认收货后可「发起退款」；
  - 换货/补寄可「填写寄出快递单号」并完成售后；
- 订单详情弹窗展示售后类型、状态、金额（不涉及退款时提示）、原因、申请/处理/收货/退款/完成时间、
  商家说明、寄回地址、买家寄回单号、商家寄出单号与退款单号。

## 5. 小程序操作

- 订单详情页与订单列表：可申请时显示「申请售后」，点进 `pages/refund-apply`；
- 申请页可选售后类型（仅退款 / 退货退款 / 换货 / 补寄）并显示对应说明，选原因（6 个固定选项）+ 选填问题说明（≤200 字）
  + 最多 6 张实拍图；
- 详情页「↩️ 售后信息」卡片展示类型、状态、金额、原因、图片、寄回地址/单号、换货单号与各时间点；
- 售后进行中可「取消申请」（`applied`/`returning`）、退货/换货可「填写寄回单号」、可「刷新进度」与「联系商家」；
- 「我的」页与订单页均有「退款/售后」入口，进入 `pages/after-sales`（全部 / 处理中 / 已完成 / 已关闭 四组筛选），
  列表按申请时间倒序显示订单号、商品、售后类型、状态、原因与退款金额。

## 6. 验证

```bash
node --test tests/*.test.js server/*.test.js
```

- `tests/refund.test.js`（6 例，整单退款基线）：未支付不可申请、申请→拒绝→可再次申请、同意（线下登记）→已退款、
  真实模式调用微信退款接口 + 回调收口 + 重复回调幂等、`REFUND.CLOSED` 回退 + `sync` 对账、7 天可退窗口。
- `tests/aftersale.test.js`（7 例）：换货全流程（申请不退款 → `returning` → 寄回 → 商家寄出 → 完成并回到 `paid`）、
  退货退款（未收货不能退款 → 寄回 → 线下退款 → `refunded`）、补寄（同意即 `received` → 寄出完成）、
  买家取消后重新申请（单号递增 R2）、商家拒绝后可再申请、类型与权限校验（非法 type、无原因、匿名、伪造 `scope=admin`、
  已完成再退款、订单不存在）、售后记录列表（按买家隔离、按申请时间倒序、`?type=`/`?state=` 过滤）。

## 7. 待办与注意

- 当前为整单售后，按商品行部分退款/部分换货需扩展 `refund.items` 与金额明细，接口已预留 `refund.amount` 字段。
- 优惠券在涉及退款的售后完成时自动回滚为 `unused`；换货/补寄不退款，不回滚优惠券。
- 下单不扣库存，因此退款不涉及库存回补；换货/补寄由商家线下处理库存。
- 微信退款成功后买家到账时间由微信与银行决定（一般 1~3 个工作日），页面文案不要承诺「立即到账」。
- 提审说明：本次改动新增页面 `pages/after-sales/after-sales`（已在 `app.json` 注册）并改造
  `pages/refund-apply`，上传后需重新提交审核才能在线上版本生效。
