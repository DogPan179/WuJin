# 五金商城小程序（WuJin Mall）

原生微信小程序、Web 商家后台、Node.js API。保留首页、分类、搜索、商品详情、购物车、结算、地址、订单、支付结果和我的共 10 个页面。服务端应运行在仍受支持的 Node.js LTS 上，建议 Node.js 24；无第三方 npm 依赖。

## 微信开发者工具

1. 用已加入此小程序项目的微信开发者账号扫码登录。
2. 导入项目根目录，工具会读取 [project.config.json](./project.config.json) 中的小程序 AppID 和源码目录。
3. 点击「编译」验证模拟器；接入服务端后用「预览」在真机验证商品、下单和订单查询。验证完成后，在开发者工具里点击「上传」，填写版本号与备注。

[小程序 API 配置](./miniprogram/utils/config.js) 的 `apiBase` 留空时使用离线演示数据，模拟支付不会发生扣款，也不会同步商家后台。部署后将该值设为已在微信公众平台配置为 **request 合法域名** 的 HTTPS origin（例如 `https://shop.example.com`，不带尾部斜杠或路径）。保持合法域名校验开启；不要上传仍指向本机、裸 IP 或 HTTP 的版本。用户登录由服务端交换微信凭证，AppSecret 不放入小程序代码。

## 后端和商家后台

- 生产部署：[Ubuntu 部署步骤](./deploy/README.md)。配置域名解析、可信 TLS 和微信合法域名，反代到仅监听回环地址的 Node.js 进程；不要直接对公网开放 Node 端口。
- 本地调试：按 [环境变量示例](./server/.env.example) 配置 `server/.env`，运行 `node server/index.js`。访问 [健康检查](http://127.0.0.1:3000/api/ping)；配置商家账号后访问 [商家后台](http://127.0.0.1:3000/admin/)，使用浏览器登录。直接打开 [后台 HTML](./admin/index.html) 则仅使用浏览器演示数据。
- 商家后台的「文案与图片」页可以调配小程序端的全部界面文字与图片（品牌名与 Logo、首页横幅、各页提示语与按钮文字、空态文案等，共 81 项；图片支持上传 ≤ 2MB 的栅格图或本机 HTTPS 地址）。
  保存后写入服务端 `db.json`，小程序端通过 `GET /api/site` 读取并缓存 5 分钟；「恢复默认」清空全部自定义项。
- 侧栏「客服设置」页专门维护客服电话（`shop.servicePhone`）与提示前缀（`shop.serviceTipPrefix`）：保存前按 5–20 位数字与 `+ - ( )` 空格校验，页面下方同步预览小程序「我的 → 客服电话」「设置 → 联系客服」两处的显示效果，也可一键恢复默认号码。号码与「文案与图片 → 客服」分组是同一份数据，改任一处都会同步。
  协议与隐私政策正文不在此处配置，仍集中在 `miniprogram/utils/legal.js`（改动需同步提升 `utils/privacy.js` 的 VERSION）。
- 接口、认证和存储：[服务端说明](./server/README.md)。运行数据与密钥不进入上传包；初始化时可用空数据目录播种演示数据，不默认覆盖任何已有部署数据。
- 对接真实微信支付需要商户号、API v3 密钥、商户私钥、平台证书、回调 HTTPS 地址及 AppID 绑定。只有 AppID 与 AppSecret 时，可以验证微信登录，不能启用真实收款。模拟支付订单不得用于真实履约。
- 正式发布前，在微信公众平台填写实际使用的服务类目和隐私保护指引，并在真机验证收货信息与订单流程。小程序内已内置《用户服务协议》《隐私政策》页面、首次进入的个人信息保护提示、收货地址与结算页的授权拦截，以及「我的 → 个人信息管理」删除/撤回入口；整改与提审要点见 [审核整改说明](./docs/PRIVACY-COMPLIANCE.md)，提审前必须先替换 `miniprogram/utils/legal.js` 中的运营主体与客服联系方式。

## 本地测试

    node --test server/index.test.js tests/miniprogram-api.test.js tests/miniprogram-privacy.test.js tests/miniprogram-site.test.js

测试使用临时数据目录和模拟微信响应，不会访问生产服务或使用真实凭据。设计规范与原型见 [UI 规范](./docs/design/SPEC.md)、[小程序原型](./docs/design/mockup-app.html) 和 [商家后台原型](./docs/design/mockup-admin.html)。
