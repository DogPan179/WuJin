# 退款与售后功能说明

买家在订单详情/订单列表发起**售后申请**（仅退款 / 退货退款 / 换货 / 补寄）→ 商家在后台同意或拒绝 →
需要寄回的类型等买家填写寄回单号、商家确认收货 → 涉及退款的走微信「申请退款」接口原路退回，或走**线下退款两段式**
（先登记凭证、再确认到账），换货/补寄由商家寄出后收口。全部为**整单**处理（不支持按商品行或部分金额退款），
符合「7 天无理由退换」的实际承诺。

> 设计前提：**账面上的一分钱都必须能在微信侧或线下凭证上找到对应**。所以本文所有「已退款」只有两种来源——
> 微信退款接口确认成功（含查单/回调确认），或商家登记了线下凭证并二次确认到账。任何「接口调用异常」「结果未知」
> 都不会被写成已退款，而是落到 `processing`/`abnormal` 并进入待核实与对账队列。

## 1. 订单状态与售后单状态

```
pending ──pay──> paid ──ship──> shipped ──confirm──> done
   │               │               │                  │
   └─ cancel ─> closed            └──── 申请售后 ─────┘
                                  ↓
                            refunding ──售后完成──> refunded（涉及退款）
                                  │              └─> paid / shipped / done（换货、补寄）
                                  └──商家拒绝/买家取消/退款关闭──> 回退到申请前状态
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

- 售后单状态（`order.refund.state`）：

  | state | 含义 | 订单状态 | 是否算「钱已退出」 |
  | --- | --- | --- | --- |
  | `applied` | 待商家处理 | `refunding` | 否 |
  | `returning` | 待买家寄回 | `refunding` | 否 |
  | `received` | 已寄回待商家处理 | `refunding` | 否 |
  | `processing` | 退款处理中（微信已受理 / 线下已登记凭证） | `refunding` | 未知 |
  | `abnormal` | 退款异常，结果待人工核实 | `refunding`（**不回退**） | 未知 |
  | `success` | 售后完成 | `refunded`（不涉及退款则回申请前状态） | 是 |
  | `rejected` | 商家已拒绝 | 回申请前状态 | 否 |
  | `failed` | 退款关闭（微信侧确认未退出资金） | 回申请前状态 | 否 |
  | `cancelled` | 买家已取消 | 回申请前状态 | 否 |

- 可申请窗口（`order.afterSaleOpen`，服务端唯一判定）：`paid`、`shipped`，以及 `done` 且确认收货时间在 **7 天内**；
  另外，售后单处于 `rejected`/`failed`/`cancelled`/`abnormal` 时**始终允许重新申请**（不受 7 天窗口限制），
  避免「已过 7 天 + 上次退款失败」把订单彻底锁死。已 `success` 的订单不可再申请。
- 售后单号（`out_refund_no`）= 订单号 + `R` + 第几次申请（如 `WJ20261125…R1`），≤32 字节、只含字母数字下划线。

### 状态流转（按类型）

| 类型 | 商家同意后 | 买家动作 | 商家动作 | 终态 |
| --- | --- | --- | --- | --- |
| 仅退款 | 直接进入退款（微信退款 / 线下两段式） | 可取消申请 | 同意 / 拒绝 / 查询进度 / 确认线下到账 | `success` → 订单 `refunded` |
| 退货退款 | `returning`（待买家寄回） | 填寄回单号 → `received`；可取消 | 同意时填写寄回地址；确认收货 → 再发起退款 | `success` → 订单 `refunded` |
| 换货 | `returning`（待买家寄回） | 填寄回单号 → `received`；可取消 | 确认收货 → 填换货寄出单号 → `success` | 订单回到申请前状态，按换货单重新发货 |
| 补寄 | `received`（无需寄回） | 可取消 | 填补寄寄出单号 → `success` | 订单回到申请前状态，按补寄单发货 |

### 退款资金路径（三条，互斥）

1. **微信原路退回**（`channel: 'wechat'`，订单 `mode: 'v3'`）：调 `/v3/refund/domestic/refunds`，
   `out_refund_no` 固定复用售后单号，重复点击由微信侧幂等去重。
   - 返回 `SUCCESS` → 立即 `success` + 订单 `refunded`；
   - 返回 `PROCESSING` → `processing`，由退款回调或定时对账收口；
   - 返回 `CLOSED` → `failed`（微信确认未退出资金），订单回申请前状态，可重新申请；
   - 返回 `ABNORMAL` → `abnormal`（**订单保持 refunding**），标记 `needsCheck`，等人工核实后收口；
   - **调用抛异常（超时/网关 5xx）** → 不置失败、不 502，落 `processing + needsCheck`，随后立刻自动查单。
2. **线下退款两段式**（`channel: 'offline'`）：适用于商户余额不足走商户平台手工退款、银行转账、现金等。
   - 第一次提交：「线下退款渠道 + 凭证号」→ 状态 `processing`、`needsCheck`、订单仍 `refunding`；
   - 第二次提交：同一凭证号 + 「确认到账」勾选 → `success` + 订单 `refunded`；
   - 凭证号不一致、未登记就确认、凭证格式不合法都会被服务端拒绝（400/409）。
3. **无需退款**（换货/补寄）：`amount = 0`，不产生资金流水金额。

## 2. 接口一览

### 买家端（需登录，Bearer token）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/orders/:id/refund` | 发起售后申请（整单）。body: `{ type, reason, note, images, amount? }`；`images` 为 `/uploads/…` 地址数组（≤6 张） |
| POST | `/api/orders/:id/aftersale` | 买家动作：`action: 'cancel'` 取消申请、`action: 'return'` 填写寄回单号（`company/no`） |
| GET | `/api/orders/:id` | 订单详情，含 `refund`（售后单，见 `refundView` 字段）、`afterSaleOpen` |
| GET | `/api/my/after-sales` | 我的售后列表 |

### 商家端（`/admin/api/*`，需要 Basic 认证 + 同源校验）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/orders/:id/refund` | body: `{ decision, scope:'admin', … }`，见下表 |
| POST | `/api/orders/:id/aftersale` | body: `{ action: 'receive'|'ship'|'refund', scope:'admin', … }` |
| POST | `/api/orders/:id/payquery` | **查单补单**：支付回调丢失时向微信查单，确认 `SUCCESS` 且金额一致则补记为已付款 |
| GET | `/api/refund-flows` | **资金对账**：退款流水查询。`state/channel/from/to/kw/page/size`，返回 `{ list, total, page, size, sum, needsCheck }` |

#### 商家 `/refund` 的 `decision`

| decision | 适用情况 | 必填字段 | 结果 |
| --- | --- | --- | --- |
| `agree` | 待处理（`applied`/`received`） | 仅退款：`offline` 三选一；退货退款：`address`（寄回地址） | 退款类型进入退款流程；换货/补寄转 `returning`/`received` |
| `reject` | 待处理 | `note`（拒绝原因，建议必填） | `rejected`，订单回申请前状态 |
| `sync` | 已发起微信退款 | — | 主动查单：调 `/v3/refund/domestic/refunds/{out_refund_no}` 并收口 |

资金退款相关字段：

- `offline: true` 或订单 `mode !== 'v3'` → 走线下两段式；
- `offlineChannel`：`wechat` | `bank` | `cash`；
- `offlineVoucher`：4–64 位字母数字下划线（转账流水号 / 商户平台退款单号）；
- `confirmOffline: true`：第二次调用时传，表示「钱确认真实退出」，必须同时带**与登记时相同**的 `offlineVoucher`。

> 线下退款的两段式是强制的：第一次只登记不置「已退款」，第二次（确认到账）才置 `success`。
> 服务端会校验凭证号一致性与格式，未登记直接确认、或凭证号与登记不一致都会被拒。
> 确认到账是**幂等**的：网络超时后重复提交、或后台重复点，都返回成功但**不会重复记流水**（同一笔钱只算一次）。


## 3. 资金流水与对账口径

每次涉及钱的状态变化都会往 `db.refundFlows` **追加**一条流水（只追加、不改写，最多保留 20000 条），
后台「资金对账」页即基于它检索与导出。一条流水的字段：

```
{
  id: 'RF3f9c…',          // 流水号
  at: '2026-11-29 10:22:31',
  orderId: 'WJ20261129…',
  outRefundNo: 'WJ20261129…R1',   // 微信退款单号（本地生成，幂等键）
  refundId: '50300…',             // 微信退款单号（微信返回）
  type: 'refund', typeText: '仅退款',
  channel: 'wechat' | 'offline',
  amount: 128,                    // 元，换货/补寄为 0
  state: 'processing',            // 当时售后单状态
  orderStatus: 'refunding',       // 当时订单状态
  operator: 'admin' | 'system',
  event: 'refund_request',        // 事件，见下表
  note: '……'
}
```

事件（`event`）：

| event | 中文 | 是否计入「已退出资金」 |
| --- | --- | --- |
| `apply` | 买家申请售后 | 否 |
| `agree` / `reject` / `cancel` / `return` / `receive` / `ship` | 流程事件 | 否 |
| `refund_request` | 提交微信退款 | 否（尚未确认） |
| `refund_query` | 查询微信退款 | 否 |
| `offline_apply` | 线下退款登记 | 否（尚未确认到账） |
| `offline_confirm` | 线下退款确认到账 | **是** |
| `success` | 退款成功（微信确认） | **是** |
| `processing` | 退款处理中 | 否 |
| `uncertain` | 退款接口异常待对账 | 否 |
| `abnormal` | 退款异常（需人工核实） | 否 |
| `failed` | 退款关闭（未退出资金） | 否 |
| `paid` | 支付补单（回调丢失） | 否（进账事件） |

对账口径：

- **已退出资金** = 各订单 `refund.state === 'success'` 的 `refund.amount` 之和（等价于事件 `success` + `offline_confirm` 的金额合计）；
- **待确认资金** = 处于 `processing` 的退款单金额（微信已受理或线下已登记未确认）；
- **风险敞口** = 处于 `abnormal` 或 `needsCheck === true` 的退款单——这部分**可能已经退出去也可能没退**，必须人工到商户平台核对；
- 后台汇总行给出「累计退款尝试 / 成功 / 处理中 / 异常 / 线下」五个金额（按当前筛选条件），右侧徽标是待核实单数。

导出：后台「资金对账 → 导出 CSV」按当前筛选条件导出 12 列（时间/流水号/订单号/退款单号/微信退款单号/事件/类型/渠道/金额/售后状态/操作人/备注）。


## 4. 自动对账（定时任务）

服务启动后会注册一个对账定时器（`reconcileOnce`），默认 **60 秒**一次，做了两件事：

1. **退款单收口**：扫描 `refund.state ∈ {processing, abnormal}` 且 `updatedAt||appliedAt` 超过 30 秒的订单，
   逐个调 `/v3/refund/domestic/refunds/{out_refund_no}` 查真实结果并收口（成功→`success`，关闭→`failed`，异常→`abnormal`）。
2. **支付补单**：扫描 `status==='pending'` 且 `mode==='v3'` 且 `paymentStartedAt` 超过 **120 秒**的订单，
   调 `/v3/pay/transactions/out-trade-no/{id}` 查单；若微信侧已支付成功且金额一致，补记为 `paid` 并落一条 `paid` 流水。
   —— 这是支付回调丢失时的兜底，避免订单永远停在待付款。

配置（环境变量，见 `/etc/wujin/wujin.env`）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `RECONCILE` | （空=开启） | 设为 `0` 关闭定时对账（测试环境用） |
| `RECONCILE_MS` | `60000` | 间隔毫秒，最小 10000 |

定时器是 `unref()` 的，不会阻止进程退出；启动后 15 秒先跑一次。对账过程加锁（`reconciling`），不会重入。

## 5. 服务端部署要求

1. **微信支付证书与密钥**（真实退款必需）：`WXPAY_APPID / MCHID / SERIAL_NO / APIV3_KEY / PRIVATE_KEY / PUBLIC_KEY / PUBLIC_KEY_ID / NOTIFY_URL`，
   证书目录 `/etc/wujin/certs` 必须可被 `wujin` 用户读取（`750 root:wujin`）。缺任何一项退款都会走「未配置」分支，只允许线下两段式。
2. **两个回调地址**都要在商户平台配置并保证公网可达：`https://<域名>/api/pay/notify`（支付）、`https://<域名>/api/pay/refund-notify`（退款）。
3. **`MOCK_PAY`**：线上必须为 `0`（真实模式）。`1` 时所有订单走模拟支付，退款只能线下登记，**不要在有真实流水的库上切回 mock**。
4. **ABNORMAL 的处理方式（重要）**：微信退款返回 `ABNORMAL` 或调用异常时，系统**不会**把订单置为已退款，售后单进入 `abnormal`/`processing + needsCheck`。
   正确做法：先到**微信商户平台 → 交易 → 退款**按 `out_refund_no` 查询这笔退款真实状态——
   - 若商户平台显示**退款成功**：在后台对该单点「确认线下退款到账」，渠道选「微信商户平台」，凭证号填**商户平台退款单号**，确立账面一致；
   - 若商户平台显示**未退款/已关闭**：点「查询微信退款进度」让系统重新查单，或直接重新发起退款（`out_refund_no` 不变，微信侧幂等）。
   **切勿**在商户平台手工退款后又在后台点「微信退款」，那会重复出款。
5. **不要手工改 db.json**：退款状态与流水是一致性数据，改库会绕过流水，对账就失真了。

## 6. 后台操作

### 处理售后

1. 「订单管理 → 处理中售后」标签页只显示有待处理售后的订单（含 `abnormal`）；
2. 行内「退款」按钮打开售后弹窗，顶部会显示当前售后类型、状态、金额、是否需寄回、是否需要核实（⚠）；
3. 待处理时可选：**同意**（退货退款需填寄回地址）、**拒绝**（填原因）；
4. 已发起微信退款的单可点「**查询微信退款进度**」主动收口；
5. 涉及资金时选择退款方式：
   - 不勾「线下退款」→ 调微信退款接口原路退回（推荐）；
   - 勾「线下退款」→ 必须选渠道 + 填凭证号 → 提交后状态变 `processing`（**订单仍是售后中**）→ 真正转账完成后，再打开弹窗勾「我已确认这笔钱真实退出」并提交，才变「已退款」；
6. 退货退款必须等买家填了寄回单号、商家点「确认收货」后才能发起退款（否则 409）。

### 查单补单

待付款订单（`mode==='v3'`）行内会出现「**查单补单**」按钮：向微信查这笔交易，
若微信侧已支付成功且金额一致，订单直接补成「待发货」并落 `paid` 流水；若未支付，提示 `tradeState` 并保持待付款。

### 资金对账

左侧菜单「💰 资金对账」：

- 可按事件（成功/处理中/异常/关闭）、渠道（微信/线下）、日期区间、关键词（订单号/退款单号/备注）筛选；
- 汇总行给出五个金额与待核实单数，徽标实时提示；
- 「导出 CSV」按当前筛选导出，用于和微信商户平台账单逐笔勾对。


## 7. 小程序操作（买家）

- 订单详情 →「申请售后」：选类型（仅退款/退货退款/换货/补寄）、填原因与说明、可上传图片（≤6 张，每张 ≤2MB）；
- 仅退款/退货退款会显示预计退款金额（整单实付，含运费）；换货/补寄显示「不涉及退款」；
- 提交后在「我的 → 售后服务」里跟踪进度，列表会显示状态与进度说明：
  - `processing` + 线下渠道 → 「商家已登记线下退款，正在转账，到账后商家确认即完成」；
  - `processing` + 微信渠道 → 「微信已受理退款，到账后会自动更新」；
  - `abnormal` → 「退款结果待核实，商家正在核对，请耐心等待或联系商家」；
  - `failed` → 「本次退款未成功，可重新申请售后或联系商家」；
- 待商家处理阶段可「取消申请」；退货退款在商家同意后可填寄回单号；
- 订单详情卡片会展示线下退款渠道与凭证号（如有），便于买家核对。

## 8. 验证

服务端与小程序端测试全绿（`node --test "tests/*.test.js"`，**41 例 / 41 通过 / 0 失败**）：

| 文件 | 例数 | 覆盖点 |
| --- | --- | --- |
| `tests/refund.test.js` | 10 | 未支付不可申请；申请→拒绝→可再申请（R1/R2 单号递增）；线下两段式（无凭证 400 / 登记后仍 refunding / 凭证不符 409 / 确认后 refunded）；真实退款+回调幂等；CLOSED 回退 + sync 收口；接口异常转待核实并自动查单；ABNORMAL 独立态不回退；支付查单补单；资金流水与待核实统计；7 天窗口 |
| `tests/aftersale.test.js` | 7 | 换货全流程；退货退款需先寄回 + 两段式退款；补寄；买家取消；商家拒绝后可再申请；类型与权限；售后记录隔离与过滤 |
| `tests/features.test.js` | 6 | 地址簿/收藏/评价/物流/优惠券/老库迁移 |
| `tests/pay-goods.test.js` | 7 | 支付商品明细分摊 |
| `tests/miniprogram-api.test.js` | 1 | 小程序端接口契约（mock 支付全链路） |
| `tests/miniprogram-privacy.test.js` | 5 | 隐私授权/协议文本 |
| `tests/miniprogram-site.test.js` | 3 | 文案配置与服务端 schema 一致 |
| `tests/miniprogram-realpay.test.js` | 2 | 真实支付收银台与取消重试 |

常用命令：

```bash
node --test "tests/*.test.js"                                   # 全量 41 例
node --test tests/refund.test.js tests/aftersale.test.js   # 只跑售后相关
```

> 注意：不要用 `node --test tests/`（传目录在 Node 24 会被当作模块解析而报 `MODULE_NOT_FOUND`），用通配符或显式文件列表。

线上自检清单（发布后）：

1. `curl -s https://<域名>/api/ping` 返回 `"payMode":"real"`；
2. 后台订单页点开一单已退款的，能看到「微信退款单号」；
3. 「资金对账」页能列出流水，待核实徽标为 0；
4. 用一笔 0.01 元测试单走完整链路：支付 → 申请仅退款 → 后台同意（走微信退款）→ 状态变已退款、流水出现 `success`。

## 9. 已知边界与待办

1. **整单退款**：不支持按商品行部分退款，也不支持只退部分金额（售后金额恒等于订单实付）。
2. **运费**：仅退款/退货退款按订单实付整额退（含运费）。运费由商品级配置决定（后台「商品 → 运费（元/件商品）」，留空跟随站点默认运费），商品合计达到包邮门槛（默认 99 元，可在后台改成 0 表示不包邮）时整单免运费；若业务上要求「不退运费」，需要单独设计并同步小程序文案。
3. **优惠券**：退款成功时释放买家券（`releaseCoupon`），但**不回收已核销的券**，也不重算订单优惠；再次下单可继续用。
4. **库存与销量**：下单不扣库存、支付成功不涨销量，退款也不回补；如后续接入库存，需要在这里补对称逻辑。
5. **到账时效**：微信退款到账时间由微信与银行决定（通常 1–3 个工作日），系统只保证状态准确，不承诺到账时间。
6. **ABNORMAL 必须人工介入**：系统只能标记待核实，无法自动判定资金是否已退出；请每天检查「资金对账」的待核实徽标。
7. **流水上限 20000 条**：超出后自动截断最旧的记录，长期运营请定期导出 CSV 归档。

