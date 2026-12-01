# WuJin 全量功能实现契约（v1）

> 本文件是服务端 / 小程序端 / 管理后台三方并行开发的唯一契约。任何一方不得单方面改动字段名与返回结构；确需改动时先改本文件并在群里说明。

## 0. 总体目标

把所有"演示态"功能变成真实落库功能，并去掉界面里的"演示"字样：

| 功能 | 现状 | 目标 |
| --- | --- | --- |
| 收货地址 | 只存 wx storage | 服务端地址簿（多地址、默认地址） |
| 商品收藏 | 本地 toast | 服务端收藏，我的-收藏列表 |
| 订单评价 | 本地 toast | 服务端评价（星级+文字+图），商品详情展示，后台可隐藏 |
| 物流跟踪 | 本地 toast | 后台录入快递公司/单号/轨迹，小程序物流页展示 |
| 提醒发货 | 本地 toast | 落库订单 remindAt/remindCount，后台可见 |
| 优惠券 | 本地 toast + 文案 | 服务端券模板 + 领取 + 结算抵扣 + 取消订单返还 |
| 客服 | 本地 toast | 微信客服会话按钮（open-type=contact）+ 拨打电话兜底 |
| 设置 | 本地 toast | 真实设置页（版本、缓存、隐私授权、客服、关于、退出登录） |

## 1. 数据模型（server，db.json 追加字段）

老库缺字段时服务端启动必须自动补齐为空数组/空对象（不能报错）。

```js
db.addresses  = [{ id, owner, name, phone, region: ['省','市','区'], detail, tag, def, createdAt, updatedAt }]
db.favorites  = [{ owner, goodsId, at }]
db.reviews    = [{ id, goodsId, orderId, owner, nick, rating, content, images: [], createdAt, hidden }]
db.coupons    = [{ id, title, type: 'amount'|'percent', threshold, amount, percent, total, claimed,
                   startAt, endAt, on, description }]
db.userCoupons= [{ id, couponId, owner, status: 'unused'|'used'|'expired', gotAt, usedAt, orderId }]
db.customers  = [{ owner, nickname, avatar, createdAt, updatedAt }]   // 昵称 / 头像（用户主动填写）
```

订单对象追加（都可缺省）：

```js
order.couponId   // 使用的用户券 id（userCoupons.id）
order.discount   // 优惠金额（元，两位小数）
order.remindAt   // 最近一次提醒发货时间字符串 'YYYY-MM-DD HH:mm:ss'
order.remindCount
order.shipping   // { company, no, traces: [{ time, text }], updatedAt }
order.reviewed   // 布尔，派生：该订单已评价
```

`address.text` 是派生字段：`region.join('') + ' ' + detail`，订单里仍只存 `{ name, phone, text }`。

## 2. 客户接口（Bearer token，`API` = apiBase）

金额单位一律「元」，两位小数；时间字符串一律 `YYYY-MM-DD HH:mm:ss`（本地时区）。

### 地址簿
- `GET /api/addresses` → `[{ id, name, phone, region, detail, tag, def }]`（默认地址排最前）
- `POST /api/addresses` body `{ name, phone, region, detail, tag, def }` → 地址对象
- `POST /api/addresses/:id` body 同上 → 地址对象（更新）
- `DELETE /api/addresses/:id` → `{ ok }`（若删的是默认地址，自动把第一条设为默认）
- `POST /api/addresses/:id/default` → `{ ok }`

校验：name ≤ 40、phone `/^1\d{10}$/`、region 数组 1~3 个字符串、detail 1~200、tag ≤ 8、每个 owner 最多 20 条（超出 409）。

### 收藏
- `GET /api/favorites` → `[{ goodsId, at, goods }]`，`goods` 为商品投影，商品已下架时 `goods: null`
- `POST /api/favorites/:goodsId` → `{ favorited: true }`
- `DELETE /api/favorites/:goodsId` → `{ favorited: false }`

### 商品与评价
- 商品投影（`GET /api/goods`、`GET /api/goods/:id`、收藏/评价里的 `goods`）含 `ship`：元/件商品的运费，`''` 表示跟随站点默认运费
- **商品图集**：`goods.imageList` 是商品图的有序数组（最多 12 张，**第 1 张为主图**），商品投影同时输出 `image: imageList[0] || ''`（兼容老字段）与 `imageList`；服务端保存时把 `image` 与提交的 `imageList` 合并去重、按提交顺序截断到 12 张（`image` 为空时取第一张图）。后台「商品 → 商品图」支持多选上传、◀ ▶ 调序、设为主图、删除、点击预览；小程序商品详情顶部按顺序轮播，多图时显示指示点与「当前/总数」角标，点击图片调用 `wx.previewImage` 放大
- `GET /api/goods/:id` 追加字段：`rating`（平均分，1 位小数，无评价为 0）、`reviewCount`、`favorited`（带 token 时）
- `GET /api/goods/:id/reviews?page=1&size=10` →
  `{ list: [{ id, nick, rating, content, images, createdAt }], total, page, size, avgRating }`
  只返回 `hidden !== true`；`nick` 由服务端脱敏（如「张**」，匿名评价为「匿名用户」）
- `POST /api/orders/:id/review` body `{ rating: 1..5, content ≤ 500, images: [url] ≤ 6, anonymous: bool }` → `{ review }`
  仅 `done` 状态、仅订单本人、一单一评（重复 409）

### 订单
- `POST /api/orders/:id/remind` → `{ remindAt, remindCount }`（仅 `paid` 状态；同一订单 10 分钟内重复提醒返回 429）
- `GET /api/orders/:id/logistics` → `{ company, no, traces: [{ time, text }], updatedAt }`；未发货 404
- `POST /api/orders/:id/refund` body `{ reason, note? }` → 订单（买家申请退款：`reason` 必填 ≤60 字）
  - 可申请：`paid`、`shipped`、`done` 且确认收货 ≤7 天（视图字段 `refundable`）；否则 409
  - 成功后订单 `status = refunding`，`refund = { state: 'applied', outRefundNo, amount, reason, note, appliedAt, channel: 'wechat' }`
  - 重复申请：`refunding` 409「退款申请正在处理中」；`refunded` 409「该订单已退款完成」
- `GET /api/orders` / `GET /api/orders/:id` 返回体追加：`discount`、`couponId`、`remindAt`、`remindCount`、`shipping`、`reviewed`、`refund`、`refundable`
  - `refund`：`{ state: applied|processing|success|rejected|failed, outRefundNo, refundId, amount, reason, note, channel: wechat|offline, appliedAt, decidedAt, refundedAt }`，无申请为 `null`
  - `refundable`：当前是否可申请退款（后端唯一判定口径）
- `POST /api/orders` body 追加可选 `couponId`：服务端校验券归属/未使用/未过期/满足门槛，
  计算 `discount`（`amount` 型直接减，`percent` 型按 `subtotal * percent / 100` 向下取两位小数；折扣不超过商品小计），
  订单 `total = subtotal + fee - discount`（不低于 0.01 元）；成功后把 userCoupon 置 `used` 并写 `orderId`。
- **运费（fee）**：三种计费方式，由 `shipping.chargeMode` 决定（`weight` 按重量 / `goods` 按件 / `distance` 按公里），**默认 `weight`**；
  商品合计 `subtotal ≥ shipping.freeThreshold`（后台「免运费金额」）时整单免运费（门槛 0 = 不设包邮，三种方式都生效）；自提订单始终免运费。
  - `goods`：`fee = Σ(每种商品的运费)`，商品运费取 `goods.ship`（元，后台「商品 → 运费（元/件商品）」可设，`0` = 该商品免运费，空串 = 跟随 `shipping.defaultFee`），同一商品买多件只收一次。
  - `distance`：`POST /api/orders` 追加可选 `distanceKm`（0–500）。收货地址带 `address.lat/lng` 且商家配了发货地 `shipping.originLng/originLat` 时，服务端用 `haversineKm()` 算直线距离；否则必须传 `distanceKm`，两者都没有返回 400「请选择收货位置或填写 0–500 公里的配送距离」。
    计费里程 `billableKm = 直线距离 × shipping.distanceFactor`（默认 1.2，保留两位小数）；再按 `shipping.tiers`（每行 `公里数=运费`，如 `3=8`）取**不超过该公里数的第一档**运费，超出最后一档按 `shipping.extraPerKm`（元/公里，向上取整）累加，`shipping.maxFee > 0` 时封顶；未配阶梯时回落 `shipping.defaultFee`。
    订单落 `feeMode: 'distance'`、`distanceKm`（计费里程）、`distanceSource`（`gps` / `manual`）。
  - `weight`（顺丰式首重+续重）：整单只收一次运费，`总重量 = Σ(goods.weight × 数量)`；商品 `weight`（kg，最多三位小数，空串 = 跟随 `shipping.defaultWeight`，默认 1kg）。
    `shipping.weightBase`（首重 kg，默认 2）以内只收 `shipping.weightBaseFee`（默认 8 元）；超出首重按 `shipping.weightStep`（续重单位 kg，默认 1）**向上取整**计数，每个单位加 `shipping.weightStepFee`（默认 2 元）；`shipping.maxFee > 0` 时封顶。商品详情页显示单件重量（未填时展示 `shipping.defaultWeight`）。
    订单落 `feeMode: 'weight'`、`totalWeightKg`（整单总重）。小程序端同口径实现在 `miniprogram/utils/shipping.js` 的 `weightFeeCents()`。
  - **配送方式**：`shipping.delivery`（`both` 买家在结算页自选 / `express` 仅快递 / `pickup` 仅自提，默认 `both`）。`POST /api/orders` 可带 `delivery: 'pickup'` 表示到店自提：整单 `fee = 0`、不需要快递地址（缺失时服务端写「到店自提」）、不校验公里数；订单落 `delivery`。自提订单 `paid` 后可直接 `POST /api/orders/:id/confirm` 完成，快递订单未发货时确认返回 409。
  - 站点运费配置都在后台「文案与图片 → 运费设置」维护：`shipping.chargeMode`、`shipping.delivery`、`originLng`/`originLat`（后台「📍 当前位置」一键填）、`tiers`、`extraPerKm`、`maxFee`、`distanceFactor`、`defaultFee`、`freeThreshold`、`defaultWeight`、`weightBase`、`weightBaseFee`、`weightStep`、`weightStepFee`。
    公里阶梯保存时校验：每行必须能解析、公里数严格递增且不重复、运费不能比上一档更便宜；经纬度要求经度 −180~180、纬度 −90~90。
- **收货地址坐标**：`POST /api/addresses` 可带 `lat`/`lng`（小程序「地图选点」），服务端只接受有限数值、经度 ≤180、纬度 ≤90 且非 (0,0)，规整到 6 位小数；`GET /api/addresses` 原样返回（未设置为 0）。
  订单 `closed`（取消）时把券恢复为 `unused`、清空 `usedAt`/`orderId`。

### 个人资料（昵称 / 头像）
- `GET /api/my/profile` → `{ nickname, avatar, updatedAt }`（未保存过则都是空串）
- `POST /api/my/profile` body `{ nickname?, avatar? }` → 同上（返回更新后的资料）
  - 只处理 body 里出现的字段；两个都没有 400「没有需要更新的资料」
  - `nickname`：去控制字符/零宽字符、合并空白、去首尾空格后按**字符**截断到 20
  - `avatar`：必须是本站 `/uploads/` 下的图片（先调 `POST /api/upload` 上传，见下），空串表示清除；外链一律 400
  - 保存后该图片对匿名访客可读（文件名是 18 字节随机 hex，不可枚举），便于小程序 `<image>` 直接加载
- `POST /api/auth/login` 返回体追加 `profile`（结构同 `GET /api/my/profile`），小程序登录后无需再请求一次
- `POST /api/upload` body `{ name?, data: 'data:image/(png|jpeg|gif|webp);base64,...' }` → `{ url: '/uploads/xxxx.png' }`
  - 已登录小程序用户与商家后台都可调用（原来只给后台）；仍是 ≤2 MB 图片且校验文件头与扩展名一致
  - 小程序端封装：`api.uploadImage(filePath)`（自动压缩、按文件头判类型）、`api.getProfile()`、`api.saveProfile({ nickname | avatar })`

### 优惠券
- `GET /api/coupons` → `{ list: [{ id, title, description, type, threshold, amount, percent,
   total, claimed, remain, startAt, endAt, claimedByMe }] }`（只返回 `on === true` 且未过期的券）
- `POST /api/coupons/:id/claim` → `{ coupon }`（重复领取 409、已领完 409、已过期 409）
- `GET /api/my/coupons?status=unused|used|expired` → `[{ id, couponId, title, description, type, threshold, amount, percent, status, gotAt, usedAt, orderId, endAt }]`
  （`expired` 由服务端按 `endAt` 与状态派生；不带 status 返回全部）

## 3. 管理接口（HTTP Basic，`/admin/api/...`）

- `GET /admin/api/reviews?goodsId=&page=1&size=20` → `{ list: [{ id, goodsId, goodsName, orderId, nick, rating, content, images, createdAt, hidden }], total }`
- `POST /admin/api/reviews/:id` body `{ hidden: bool }` → `{ review }`
- `DELETE /admin/api/reviews/:id` → `{ ok: true }`
- `GET /admin/api/coupons` → `{ list: [{ ...券字段, usedCount }] }`
- `POST /admin/api/coupons` body 券字段（无 id 为新建，有 id 为编辑）→ `{ coupon }`
- `DELETE /admin/api/coupons/:id` → `{ ok: true }`
- `POST /admin/api/orders/:id/ship` body `{ express, company }`（原有接口，追加 company）→ 订单
- `POST /admin/api/orders/:id/logistics` body `{ company, no, traces: [{ time, text }] }` → 订单
  （已发货订单更新/追加物流信息；`traces` 全量替换，最多 100 条）
- `POST /admin/api/orders/:id/refund` body `{ decision: 'agree'|'reject'|'sync', note?, offline?, reason? }` → 订单
  - `agree`：调用微信退款（`/v3/refund/domestic/refunds`），成功置 `refund.state = processing`（微信回调或 `sync` 收口）；
    `offline: true` 或订单为模拟支付时直接登记为已完成（`channel: 'offline'`、`status: 'refunded'`）
  - `reject`：`refund.state = 'rejected'`，订单回退到申请前状态
  - `sync`：主动查询微信退款单（网络异常/回调丢失时对账）
  - 无申请单时带 `agree` 视为商家主动退款；未支付/已退款订单 409
- `GET /admin/api/orders` 已存在，返回体已含 `remindAt` / `remindCount` / `discount`

## 4. 小程序端页面

新增页面（都要在 `app.json` 的 `pages` 里注册，注意 tabBar 之外的页面用 `navigateTo`）：

| 页面 | 说明 |
| --- | --- |
| `pages/favorites/favorites` | 我的收藏，支持取消收藏、加购物车、去商品详情 |
| `pages/coupons/coupons` | 优惠券：可领券列表（领取按钮）+ 我的券（未使用/已使用/已过期 tab） |
| `pages/review-edit/review-edit` | 写评价：订单商品展示、星级、文字、最多 6 张图（用 `wx.chooseMedia` + `api.uploadImage`） |
| `pages/logistics/logistics` | 物流详情：公司、单号（可复制）、轨迹时间线 |
| `pages/settings/settings` | 设置：版本号、清理缓存、隐私授权管理、联系客服（客服会话+电话）、关于、退出登录 |

改造：

- `pages/mine/mine`：头像用 `<button open-type="chooseAvatar">` 由用户选择后上传保存，昵称点击弹窗输入（≤20 字），都走 `/api/my/profile`；**不调用 `wx.getUserProfile`，不读取微信头像昵称**（该接口自 2022-10-25 起只返回灰头像与「微信用户」，已不可用）。`chooseAvatar` 需基础库 2.21.2+（项目未锁 `libVersion`，调试基础库实测 3.17.6）；头像图片加 `binderror` 兜底，加载失败回退默认图标。优惠券入口显示真实可用张数；新增「我的收藏」「收货地址」「设置」入口；客服只保留「客服电话」一行（号码取后台「客服设置」页的 `shop.servicePhone`，也可在「文案与图片 → 客服」分组修改，未配置时点击提示），已移除微信客服会话与「商家入口」。
- `pages/orders/orders`：「查看物流」跳物流页；「评价」跳写评价页（已评价显示「已评价」）；「提醒发货」调用真实接口。
- `pages/goods-detail/goods-detail`：收藏按钮真实切换；展示评分/评价数与评价列表；客服按钮真实。
- `pages/checkout/checkout`：优惠券选择（底部弹层或 picker），展示优惠金额与应付。
- `pages/address-edit/address-edit`：改为调用服务端地址接口（`api.listAddresses/saveAddress/removeAddress/setDefaultAddress`），保留隐私授权门禁。

## 5. 文案清理

界面不得再出现「演示」「占位（演示）」等字样。`miniprogram/utils/site.js` 与 `server/site.js` 的默认值同步改：

- `home.footer`: `— 已经到底啦 —`
- `goods.descPlaceholder`: `商品详情图`
- `mine.aboutText`: `五金商城 · 品牌工具与五金配件直供`
- `mine.version`: `v1.0.0`
- `mine.couponTip`: `暂无可用优惠券`（前端不再用这段做假提示，仅兜底）
- `orders.logisticsTip` / `orders.reviewTip`：改为 `查看物流` / `评价订单`（前端不再拿来当假 toast）
- `shop.serviceTipPrefix`: 空字符串
- 删除 `miniprogram/pages/mine/mine.js` 里硬编码的 `设置（演示）`

## 6. 代码约束

- 零第三方依赖，服务端只用 Node 18+ 内置模块；管理后台纯原生 JS。
- 服务端所有写操作必须 `storage.save()`；所有客户接口必须校验 token 归属。
- 金额过滤一律走 `cents()` 场景或 `Math.round(x*100)/100`，禁止浮点直接比较。
- 小程序文件（js/json/wxml/wxss）**不能带 UTF-8 BOM**（用无 BOM 写入）。
- 小程序端颜色/圆角沿用 `app.wxss` 既有变量与类名风格，新增页面复用现有视觉（主色 #FF7A1A，卡片白底 24rpx 圆角）。
- 所有新增测试用 `node:test`，不引依赖。
