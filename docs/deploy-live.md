# 线上部署记录（2026-12-02 更新）

## 目标环境

| 项目 | 值 |
| --- | --- |
| 主机 | `ubuntu@42.192.37.202`（Ubuntu，systemd） |
| 应用目录 | `/opt/wujin/app/{server,admin}`（root:root 0644） |
| 数据目录 | `/var/lib/wujin`（`db.json` + `uploads/`） |
| 环境文件 | `/etc/wujin/wujin.env`（root:root 0600） |
| 服务 | `wujin.service`（Node 监听 `127.0.0.1:3000`，nginx 反代 443） |
| 域名 | `https://zxwjddgj.work`（证书有效期至 2027-02-16） |
| 备份目录 | `/var/backups/wujin/`（`state-*.tar.gz`、`app-*.tar.gz`、`wujin.env-*`） |

## 发布流程（本次实际执行）

1. 侦察：`systemctl is-active wujin`、`curl 127.0.0.1:3000/api/ping`、`ls -la /opt/wujin/app/*`、`db.json` 各集合计数。
2. 备份（停服前，热备 tar 即可）：
   ```bash
   sudo mkdir -p /var/backups/wujin
   sudo tar czf /var/backups/wujin/state-$(date +%Y%m%d-%H%M%S).tar.gz -C /var/lib/wujin .
   sudo tar czf /var/backups/wujin/app-$(date +%Y%m%d-%H%M%S).tar.gz -C /opt/wujin/app .
   sudo cp -a /etc/wujin/wujin.env /var/backups/wujin/wujin.env-$(date +%Y%m%d-%H%M%S)
   ```
3. 上传到 `/tmp/wujin-release/`，再 `install -o root -g root -m 0644` 覆盖到 `/opt/wujin/app/...`。
   只替换应用文件，**不动** `/etc/wujin/wujin.env` 与 `/var/lib/wujin`。
4. `sudo systemctl restart wujin.service`，随后验证 `NRestarts=0`、`journalctl` 无异常。
5. 冒烟：`/api/ping` 必须仍是 `{"mode":"real","mock":false}`；`/admin/` 未认证 401、认证后 200。

## 2026-12-02 发布（商品多规格型号 + 运费统一按重量）

发布包时间戳 `20261202-0630`，来源 = 本地 `main` 的 `HEAD`（`5b9741c`，`git archive` 导出，**非**工作区文件），覆盖 8 个文件（`server/{index.js,auth.js,seed.js,site.js,wechatpay.js}`、`admin/{index.html,assets/admin.js,assets/admin.css}`）。

发布前线上是 `20261201-0945` 的版本，本次一并带上三个提交：`b44e1ff`（运费统一按重量，后台运费设置收敛为 8 个键）、`efc477f`（商品详情页重量行显示数量合计）、`5b9741c`（商品多规格型号）。

| 项 | 内容 |
| --- | --- |
| 安装后 sha256 | `server/index.js` = `261caa71ed3fe47b12f2b02e78a02d27230345a1586dffcfb0ff965668100023`（102843 B） |
| | `server/site.js` = `0fbeb8a1fa8215a2b7e626ed002aba1f485a0bf91f8fff80d441f9869c370495`（18556 B） |
| | `admin/index.html` = `2f985e2289781bceddf5291030596141fc950bf20f23a1d503678f572a8d59b2`（26220 B） |
| | `admin/assets/admin.js` = `cf12725ff102ee6f043f16ca56ec4cc0f95c88d53212121bff7fa1d2693a405b`（118756 B） |
| | `admin/assets/admin.css` = `39bc29c45bcdb96be9ac3304cfa1dfbe721ed67198c96fdd53ec6af8aa5e074e`（19074 B） |
| | `server/auth.js` = `27cc4e42…`、`server/seed.js` = `480241c9…`、`server/wechatpay.js` = `43508f82…`（与上一版一致） |
| 备份 | `/var/backups/wujin/state-20261202-0630.tar.gz`（12061 B）、`app-20261202-0630.tar.gz`（87229 B）、`wujin.env-20261202-0630`（783 B） |
| 重启 | `systemctl restart wujin` → `active`，`NRestarts=0`，`ActiveEnterTimestamp=Wed 2026-12-02 06:24:59 CST`，日志仅 `[WuJin Mall] Listening on 127.0.0.1:3000` |

冒烟结果：内网与公网 `/api/ping` 均 `{"ok":true,"data":{"mode":"real","mock":false}}`；`/api/site`、`/api/goods` 200；`/admin/`、`/api/my/profile` 未认证 401。安装后 8 个文件 sha256 与 git `HEAD` blob 逐字节一致（无 CRLF 差异）。

数据未改动：`/var/lib/wujin/db.json` 56313 B、mtime `2026-12-01 14:53:05`；分类 8、商品 10、订单 65、地址 1、收藏 10、评价 0、优惠券 0、退款流程 0、会员 1。

功能核对：

- `/api/site` 的 `shipping.*` 只剩 8 个键：`defaultWeight=1`、`delivery=both`、`freeThreshold=500`、`maxFee=0`、`weightBase=2`、`weightBaseFee=8`、`weightStep=1`、`weightStepFee=2`（`chargeMode`、`tiers`、`originLng`/`originLat`、`extraPerKm`、`distanceFactor`、`defaultFee` 已下线，库里的旧值启动时被忽略，无需迁移）。
- 公开 `/api/goods` 9 条商品**全部带 `specs` 字段**（当前都是 `[]`，即还没配型号的单规格商品）；后台 `/admin/api/goods` 10 条同样带 `specs`。
- `/opt/wujin/app/admin/index.html` 含「规格型号」卡片与 `specBody`/`btnAddSpec`；`admin/assets/admin.js` 含 `renderSpecs`/`specPayload`/`addSpec`/`specName`；`server/index.js` 含 `specList`/`specWeight`/「请选择商品型号」。**后台旧页面需要强制刷新（Ctrl+F5）**才会加载新的 `admin.js`。

端到端演练（用 `/var/lib/wujin/db.json` 的本地副本 + 假支付桩、随机端口，**没有触碰生产数据，也没有在生产进程上造测试数据**；演练商品随后已删除）：

| 步骤 | 结果 |
| --- | --- |
| 后台保存带 3 个型号的商品（650×3 / 980×2 / 1160×0，重量 12 / 18 / 空） | 200，`price=650`（型号最低价）、`stock=5`（型号合计）、型号 id 自增 `S1,S2,S3` |
| `GET /api/goods/<id>`（匿名） | 200，`specs` 3 条，第三个 `weight` 为空串（表示跟随商品 10kg） |
| 下单 `S2`×1 | 200，行价 980、`specName` 正确、`totalWeightKg=18`、`feeMode=weight`、`fee=0`（小计超过 `freeThreshold=500` 整单包邮） |
| 同商品 `S1`+`S2` 各 1 件 | 200，拆成两行 650 / 980，`totalWeightKg=30` |
| 下单缺货型号 `S3` | 400 `库存不足：<商品名> <型号名>` |
| 有型号但不带 `specId` 下单 | 400 `请选择商品型号：<商品名>` |
| 无型号的老商品下单 | 200，价格与重量按原口径，行为不变 |

> 顺序提示：`b44e1ff` 与 `5b9741c` 已一并上线——后台「运费设置」只剩重量相关的 8 个键，从现在起所有订单**按重量计运费，不再按件**；商品可以开始配型号，没配型号的商品行为完全不变。

回滚：`tar -xzf /var/backups/wujin/app-20261202-0630.tar.gz -C /opt/wujin/app && systemctl restart wujin`。服务器上 `/tmp/wujin-release-20261202-0630` 与临时演练目录已清理。

## 2026-12-01 发布（按重量计费 + 结算页商品数量增减）

发布包时间戳 `20261201-0845`，来源 = 本地 `main` 的 `HEAD`（`327590b`，`git archive` 导出），覆盖 8 个文件（`server/{index.js,auth.js,seed.js,site.js,wechatpay.js}`、`admin/{index.html,assets/admin.js,assets/admin.css}`）。

发布前线上是 `20261130-060617` 的版本（2026-11-30 06:07 发布），本次带上 `327590b`（运费第三种计费方式「按重量」+ 结算页 −/＋ 改数量）。

| 项 | 内容 |
| --- | --- |
| 安装后 sha256 | `server/index.js` = `1fafd64e52804b29f78f37b45e0f3f54c9fe24af2c4fce6b92a5db3b91d411d5`（101278 B） |
| | `server/site.js` = `4da91c5875ad1c63f7ca91fcec989c9e42dd33be67071cf7a9c3e854c7502adf`（24942 B） |
| | `server/seed.js` = `480241c980cfc56138353e6a12e560ccb05e0e525e2c55044248280f83221469`（7237 B） |
| | `server/auth.js` = `27cc4e425f77e52c97c7487ed940c4d7af4a7426e420f6303480fc53a01df91e`（2953 B） |
| | `server/wechatpay.js` = `43508f827474fefda65139c2b1cc3359ce4726cb1c193aa7f7c0ec44e8fc35eb`（10753 B） |
| | `admin/index.html` = `e55d5cc9033836f4f5d0ac1215b50d414e33844adb5ffcd4cdde9e01658bd000`（25430 B） |
| | `admin/assets/admin.js` = `8704b51ce65b20852c8be08022bdbdc38f17cc8fad50d7a4651aa3215ec1f9f9`（114313 B） |
| | `admin/assets/admin.css` = `cbfe3bcbc4a3e749c75043531c709f7178c8f10dfb45c57b8f81a819c176f9a2`（18321 B） |
| 备份 | `/var/backups/wujin/state-20261201-0845.tar.gz`、`app-20261201-0845.tar.gz`、`wujin.env-20261201-0845` |
| 重启 | `systemctl restart wujin` → `active/running`，`NRestarts=0`，`ActiveEnterTimestamp=Tue 2026-12-01 08:50:25 CST`，日志仅 `[WuJin Mall] Listening on 127.0.0.1:3000` |

冒烟结果：内网与公网 `/api/ping` 均 `{"ok":true,"data":{"mode":"real","mock":false}}`；`/api/site`、`/api/goods` 200；`/admin/` 未认证 401。数据未改动：`/var/lib/wujin/db.json` 54000 B、订单 62、商品 10。

功能核对：

- `/api/site` 的 `values` 共 14 个 `shipping.*` 键：`chargeMode`、`defaultFee`、`freeThreshold`、`originLng`、`originLat`、`tiers`、`extraPerKm`、`maxFee`、`distanceFactor`，新增 `defaultWeight`=1、`weightBase`=1、`weightBaseFee`=10、`weightStep`=1、`weightStepFee`=5（按重量计费已上线，但线上 `chargeMode` 仍为 `goods`、`freeThreshold` 为 `500`）。
- 公开 `/api/goods` 9 条商品全部带 `weight` 字段（当前均为空串，即跟随 `shipping.defaultWeight`）。
- 线上 `/admin/assets/admin.js` 114313 B，含商品表单重量字段与列表「重量」列（空值显示「默认」）。

> 要真正按重量收运费，还需在后台「文案与图片 → 运费设置」把计费方式切到「按重量」，并给商品填单件重量（kg，留空=1kg）。金额口径由 `tests/weight-shipping.test.js` 等 111 项本地测试覆盖。

> 后续变更（2026-12-02）：运费已收敛为**只有按重量**——后台去掉「计费方式」选择器与全部按件 / 按公里配置（`chargeMode`、`tiers`、`originLng`/`originLat`、`extraPerKm`、`distanceFactor`、`defaultFee`），商品也不再有个体运费字段 `goods.ship`；`shipping.*` 只剩 8 个键（见 `docs/impl-contract.md`）。按重量计费本身不变，已保存的旧配置键在启动时被自动忽略，无需迁移 `db.json`。

### 小程序（本次只编译，未上传新版本）

`cli.bat preview` 编译成功，包体 TOTAL 231.3 KB（236878 B）；`cli.bat open` 已打开项目窗口，并用 `miniprogram-automator` 连 `ws://[::1]:9420` 在模拟器实测结算页：数量 −/＋ 步进器正常（`WJ-0009` 12.50 元/件，＋1 件 → 小计 37.50、运费 8、合计 45.50；连点两次 − 回到 1 件 → 小计 12.50、合计 20.50），`settle` 存储同步写回。**尚未 `cli.bat upload`**，需上传后在公众平台提审；提审前 `miniprogram/utils/legal.js` 的 `META.operator`/`contactEmail` 占位符仍必须替换。


复核重发（2026-12-01 09:35 CST）：按用户要求再走一遍完整发布流程，发布包时间戳 `20261201-0945`，来源仍是 `HEAD`（`eedd138`，文档提交不影响服务端文件）。安装前先比对了 8 个文件与本地 blob（统一 CRLF→LF 后逐字节比较）**全部相同**，因此本次是内容等价的重发而非升级；安装后 `sha256sum` 仍与上表 8 个值一致（`MISMATCH: none`），重启后 `ActiveEnterTimestamp=Tue 2026-12-01 09:35:17 CST`、`NRestarts=0`，内网 `/api/ping` `{"mode":"real","mock":false}`、`/api/site` 200、`/admin/` 401、公网 `https://zxwjddgj.work/api/ping` 200，journal 仅 `[WuJin Mall] Listening on 127.0.0.1:3000`。本次备份 `state-20261201-0945.tar.gz`/`app-20261201-0945.tar.gz`/`wujin.env-20261201-0945`，临时目录 `/tmp/wujin-release-20261201-0945` 已删除。

回滚：`tar -xzf /var/backups/wujin/app-20261201-0845.tar.gz -C /opt/wujin/app && systemctl restart wujin`。

## 2026-11-30 发布（商品实物图 + 按公里计费上线）

发布包时间戳 `20261130-060617`，来源 = 本地 `main` 的 `HEAD`（`1a12595`，git blob），覆盖 8 个文件（`server/{index.js,auth.js,seed.js,site.js,wechatpay.js}`、`admin/{index.html,assets/admin.js,assets/admin.css}`）。

发布前线上是 `d3bc977` 的版本（2026-11-29 20:21 发布），本次一并带上 `17a19c2`（按公里计费）与 `1a12595`（商品实物图）。

| 项 | 内容 |
| --- | --- |
| 安装后 sha256 | `server/index.js` = `2053caa0ec55ac4a6221e87e689da69810c0017d8d9770b492506287e24a3140`（97590 B） |
| | `server/site.js` = `e07b5cfc3c86412f2f6f52cc73a1e871bae020964085c341eb26f2140eae02cf`（21677 B） |
| | `admin/index.html` = `be623fa6f6fe3aed9b1bcbce1c3fea7936ae11022e255531012a9d20ac0d9353`（24704 B） |
| | `admin/assets/admin.js` = `d4bbe2bb114f9640d4e8fe86f5fd462c8aedb38176691d5baacd3a589dceb356`（111470 B） |
| | `admin/assets/admin.css` = `56a42ca1569885cc1e96650c8974a4b75fad2abe35b175194ce57f7bfd7be712`（18095 B） |
| | `server/auth.js`/`seed.js`/`wechatpay.js` 与上一版一致（`a991fa34…`、`79272105…`、`00b51e49…`） |
| 备份 | `/var/backups/wujin/state-20261130-060617.tar.gz`（11600B）、`app-20261130-060617.tar.gz`（80442B）、`wujin.env-20261130-060617` |
| 重启 | `systemctl restart wujin` → `active/running`，`NRestarts=0`，`ActiveEnterTimestamp=Mon 2026-11-30 06:07:00 CST`，日志仅 `[WuJin Mall] Listening on 127.0.0.1:3000` |

冒烟结果：内网与公网 `/api/ping` 均 `{"ok":true,"data":{"mode":"real","mock":false}}`；`/api/site`、`/api/goods` 200；`/admin/` 401；`/api/my/profile` 401。数据计数：分类 8、商品 10、订单 61、地址 1、收藏 10、优惠券 0、退款流程 0、会员 1。

功能核对：

- 公开 `/api/goods` 9 条商品全部带 `imageList` 字段（当前均为空数组，线上商品尚未上传实物图）。
- 线上 `/admin/assets/admin.js` 111470 B，含 `moveImg` 4 处、`MAX_IMAGES` 4 处、`previewImg` 3 处；`/admin/index.html` 含「第 1 张为主图」图集说明。
- `/api/site` 的 `values` 含 9 个 `shipping.*` 键：`chargeMode`、`defaultFee`、`distanceFactor`、`extraPerKm`、`freeThreshold`、`maxFee`、`originLat`、`originLng`、`tiers`（按公里计费已上线）。

端到端演练（用 `/var/lib/wujin/db.json` 副本在 `/tmp/gallerycheck` 起 `MOCK_PAY` 桩，端口 3987，**未触碰生产数据**）：

| 步骤 | 结果 |
| --- | --- |
| `POST /admin/api/upload` ×3 | 返回 `/uploads/<32位hex>.png` |
| 新建商品带 3 张 `imageList` | 200，`imageList` 3 张，`image` = 首张 |
| `GET /api/goods/<id>`（匿名） | `image` 为首张、`imageList` 3 张 |
| 匿名 `GET /uploads/<name>` ×3 | 全部 200 `image/png`（被商品引用的白名单生效） |
| 调换顺序后保存 | `imageList` 顺序按提交变化，`image` 跟随新首张 |
| 提交 14 项（含重复） | 去重并截断为 3 张（仅 3 个不同文件） |
| `DELETE /admin/api/goods/<id>` | 200，公开列表回到 9 条、无残留 `imageList` |

发布后核对：`/var/lib/wujin/db.json` 仍为 53034 B、mtime `2026-11-29 05:45:56`、属主 `wujin:wujin`，61 条订单未被改动；`/etc/wujin/wujin.env` 未改；演练目录 `/tmp/gallerycheck` 与 `/tmp/wujin-release-20261130-060617` 均已清理。

回滚：`tar -xzf /var/backups/wujin/app-20261130-060617.tar.gz -C /opt/wujin/app && systemctl restart wujin`。

### 小程序 1.0.2（本次已编译并上传为开发版）

`cli.bat preview` 与 `cli.bat upload` 均编译成功，包体 TOTAL 226.3 KB（231712 B），说明 wxml/wxss/js 无语法问题；商品详情多图轮播代码已在包内。上传命令（已执行，版本 1.0.2）：

```powershell
& "D:\Software\IDE\微信web开发者工具\cli.bat" upload --project "D:\Project\WuJin" --version 1.0.2 `
  --desc "商品实物图：详情页顶部多图轮播与预览（后台可调序、设主图）"
```

上传结果为**开发版**，需在微信公众平台「版本管理」提交审核 → 发布才对用户生效；`miniprogram/utils/legal.js` 的 `META.operator`/`contactEmail` 仍是占位符，提审前必须替换。
## 2026-11-29 发布（商品级运费上线）

发布包时间戳 `20261129-202134`，来源 = 本地 `main` 的 `HEAD`（`d3bc977`，git blob，**非**工作区文件），覆盖 8 个文件（`server/{index.js,auth.js,seed.js,site.js,wechatpay.js}`、`admin/{index.html,assets/admin.js,assets/admin.css}`）。

发布前线上是 `c033c3c`（2026-11-29 05:33 的版本），本次一并带上 `d3bc977`（商品级运费）。`c2ec79c`/`9842250`/`cc64bc0` 是文档与小程序改动，不在发布清单内（小程序需在微信开发者工具另行上传体验版/正式版）。

| 项 | 内容 |
| --- | --- |
| 安装后 sha256 | `server/index.js` = `59e6d6548092ebd5e2ed31cb9a172ebf97407dd79e1828bfb5cfa035749b01b2`（94184 B） |
| | `server/seed.js` = `792721058db0ddcdcaae5949d041c5dbbd56a8c70890a2845e82fa843260fee5`（7148 B） |
| | `server/site.js` = `9376f50f727b84433ec3401248407a3ad92be88c327144dd71c4ce3e34a16d2f`（14635 B） |
| | `admin/index.html` = `ecc5d264b0c2d3ca0c67b4fd3cc153db11aef5de742b512b5226d27fa5b36fea`（24579 B） |
| | `admin/assets/admin.js` = `e845b714fb4333e8e22a7e32876d62322510f1b0926581c6ffb32cb65d2af5d7`（108508 B） |
| | `server/auth.js`/`server/wechatpay.js`/`admin/assets/admin.css` 与上一版一致（`a991fa34…`、`00b51e49…`、`ab599c29…`） |
| 备份 | `/var/backups/wujin/state-20261129-202134.tar.gz`（11600B）、`app-20261129-202134.tar.gz`（79110B）、`wujin.env-20261129-202134` |
| 重启 | `systemctl restart wujin` → `active`，`NRestarts=0`，`ActiveEnterTimestamp=Sun 2026-11-29 20:21:39 CST`，日志仅 `[WuJin Mall] Listening on 127.0.0.1:3000` |

冒烟结果：内网与公网 `/api/ping` 均 `{"ok":true,"data":{"mode":"real","mock":false}}`；`/api/site` 200；`/admin/` 401（未认证）；`/api/my/profile`、`/api/my/after-sales`、匿名 `POST /api/upload` 均 401。数据计数：分类 8、商品 10、订单 61、地址 1、收藏 10、优惠券 0、退款流程 0、会员 1（`db.json` 未被本次发布改动）。

运费功能上线核对：

- 公开 `/api/goods` 9 条商品**全部带 `ship` 字段**（当前均为 `""`，表示跟随站点默认运费）。
- 后台 `/admin/api/goods`（BASIC 认证）10 条商品同样全部带 `ship`。
- `/api/site` 的 `values` 已含 `shipping.defaultFee:"8"` 与 `shipping.freeThreshold:"99"`。
- 安装文件含运费代码：`/opt/wujin/app/server/index.js` 第 835/844/848 行的 `shipFee`/`goodsShip`/`freeLine` 计算；`/opt/wujin/app/admin/index.html` 含 `fShip` 输入框（2 处）与「运费」文案（8 处）；`/opt/wujin/app/admin/assets/admin.js` 含 58 处 `ship`、4 处「运费」。

端到端演练（在服务器上用 `/var/lib/wujin/db.json` 副本起 `MOCK_PAY` 桩，端口随机，**未触碰生产数据**）：

| 步骤 | 结果 |
| --- | --- |
| `GET /api/goods` | 9 条，全部带 `ship` |
| `GET /admin/api/goods`（BASIC） | 10 条，全部带 `ship` |
| `GET /api/site` | `shipping.defaultFee="8"`、`shipping.freeThreshold="99"` |
| `POST /admin/api/goods` 把某商品 `ship` 设为 `12.5` | 200，回读 `ship:12.5` |
| 该商品买 2 件 | `fee=12.5`（同商品多件只收一次），`total=46.1` |
| 该商品 + 另一商品混买（合计超 99） | `fee=0`（达门槛整单免运费） |
| 该商品买 10 件 | `fee=0`（达门槛） |

发布后核对：`/var/lib/wujin/db.json` 仍是发布前的 53034 B、mtime `2026-11-29 05:45:56`，61 条订单未被改动；`/etc/wujin/wujin.env` 未改；演练临时目录 `/tmp/shipcheck`、`/tmp/wujin-release-20261129-202134` 均已删除。

回滚：`tar -xzf /var/backups/wujin/app-20261129-202134.tar.gz -C /opt/wujin/app && systemctl restart wujin`。`/tmp/wujin-release-20261129-202134` 安装后已清理。

## 2026-11-29 发布（头像保存修复）

发布包时间戳 `20261129-053300`，来源 = 本地 `main` 的 `HEAD`（git blob，**非**工作区文件），对应提交 `c033c3c`（`fix(profile): 头像接受上传返回的完整地址`）。

| 项 | 内容 |
| --- | --- |
| 唯一变化文件 | `server/index.js`（92725 B，sha256 `658f0ff85c7380680fb4c99c028abd1c0e699a316aed47eae8eafaff8c142b1d`） |
| 其余覆盖文件 | `server/{auth.js,seed.js,site.js,wechatpay.js}`、`admin/{index.html,assets/admin.js,assets/admin.css}`（内容与上一版一致，随包整体覆盖） |
| 备份 | `/var/backups/wujin/state-20261129-053300.tar.gz`、`app-20261129-053300.tar.gz`、`wujin.env-20261129-053300` |
| 重启 | `systemctl restart wujin` → `active`，`NRestarts=0`，`ActiveEnterTimestamp=Sun 2026-11-29 05:33:04 CST`，日志仅 `[WuJin Mall] Listening on 127.0.0.1:3000` |

冒烟结果：`/api/ping` → `{"ok":true,"data":{"mode":"real","mock":false}}`；`/api/site` 200；`/admin/` 401；`/api/my/profile` 401；`/api/my/after-sales` 401；匿名 `POST /api/upload` 401。数据计数：分类 8、商品 10、订单 61、地址 1、收藏 10、优惠券 0、退款流程 0、会员 0。

端到端演练（用 `/var/lib/wujin/db.json` 副本在临时目录起 `MOCK_PAY` 桩，未触碰生产数据）：上传 → 200 `/uploads/d5f80f85….png`；用**完整地址**保存头像 → 200 且返回值统一为 `/uploads/…` 相对路径；回读一致；匿名取图 200 `image/png`；外链 `https://evil.example.test/a.png` → 400「头像必须是已上传的图片」；`/uploads/../db.json` → 400；`ftp://` → 400。

发布后核对：`/var/lib/wujin/db.json` mtime 仍为 `2026-11-29 04:15:48`、52779 B，未被动过；`/etc/wujin/wujin.env` 未改动（783 B）；公网 `/api/ping` 为 `real`、`/api/goods` 200、`/admin/` 401。`/tmp/wujin-release-*` 已清理。

回滚：`tar -xzf /var/backups/wujin/app-20261129-053300.tar.gz -C /opt/wujin/app && systemctl restart wujin`。

## 2026-11-29 发布（退款资金链路修复 + 个人中心头像昵称）

发布包时间戳 `20261129-041545`，来源 = 本地 `main` 的 `HEAD`（git blob，**非**工作区文件，避免 CRLF 差异），覆盖 8 个文件（`server/{index.js,auth.js,seed.js,site.js,wechatpay.js}`、`admin/{index.html,assets/admin.js,assets/admin.css}`）。

发布前线上是 2026-11-27 的版本（`server/index.js` 67928 字节、`admin.js` 88128 字节），落后两个提交：`8291844`（售后退款资金链路修复）与 `fae78ea`（个人中心自填头像与昵称）。

- 备份：`state-20261129-041545.tar.gz`（5455B）、`app-20261129-041545.tar.gz`（64739B）、`wujin.env-20261129-041545`
- 安装后 sha256：
  - `server/index.js` = `7f785ff8e1cc374fc26da7ec3304b679b4e46951590480edc98d64146f572d3b`（92214 字节）
  - `server/auth.js` = `a991fa34fdc8407c0ff270f5217f03c93c6a792162f61a824c23abd3759e02f8`
  - `server/seed.js` = `4da99f6198304abb05faad4d2d914deb4600e563d2cfac90eb65b175d3324e36`
  - `server/site.js` = `8262d7801daeaeacafb86bb6454051300ce5c27d9c4b4c36870d2131533a66f2`
  - `server/wechatpay.js` = `00b51e49db332b05be6c9a207d18ff898c1ad21265cd60f57f8d80dfe8e6f4f7`
  - `admin/index.html` = `e67d48730037dd941a5018854525ba90abe973b2c3a06eee376d30eb8ec319d4`（24169 字节）
  - `admin/assets/admin.js` = `de36edcb56e4662bb53e74feca427f5148991d61ee165e94fa60779196b9a93d`（107860 字节）
  - `admin/assets/admin.css` = `ab599c2988eac5c6457ebe69e0b2fe1040b2a034a9023989766053cc38b43393`（17322 字节）
- 本地与线上 sha256 逐一比对一致；`/tmp/wujin-release-20261129-041545` 安装后已删除
- `systemctl restart wujin` 后 `ActiveState=active`、`NRestarts=0`、`ActiveEnterTimestamp=Sun 2026-11-29 04:15:48 CST`，journal 仅 `[WuJin Mall] Listening on 127.0.0.1:3000`
- 数据结构：首次启动自动补齐 `refundFlows`、`customers` 两个空集合；`db.json` 现为 `{cats 8, goods 10, orders 61, addresses 1, favorites 10, reviews 0, coupons 0, userCoupons 0, refundFlows 0, customers 0}`，既有 61 条订单未改动
- 冒烟（内网 127.0.0.1:3000 与公网 https://zxwjddgj.work 各一轮）：
  - `/api/ping` → `{"mode":"real","mock":false}`（真实支付配置未受影响）
  - `/api/site` 200、`/api/goods` 返回 10 个商品
  - `/api/my/profile`、`/api/my/after-sales`、匿名 `POST /api/upload` 均 401
  - 后台 BASIC 认证后 `/admin/api/orders`、`/admin/api/goods`、`/admin/api/site`、`/admin/api/reviews`、`/admin/api/refund-flows` 全部 200（新的资金对账接口已在线上）
  - `/admin/` 未认证 401；认证后 `/admin/assets/admin.js` 200 且含「资金对账」面板与「售后」字样 19 处
- 生产真实支付未触发任何退款：线上未新建订单，也未调用微信退款接口

### 上传图片的读取链路（本次发布顺带核实，结论：符合设计）

冒烟上传的 70 字节测试 PNG 写盘成功（`wujin:wujin 0600`），随后分别用三种方式取：

| 请求 | 结果 |
| --- | --- |
| 匿名 `GET /uploads/<name>` | 404 |
| BASIC `GET /admin/uploads/<name>` | 200 |
| BASIC `GET /uploads/<name>`（该文件未被商品/站点/头像引用） | 404 |
| 公网 BASIC `GET /admin/uploads/<name>` | 200 |

结论：匿名 404 是 `publicUpload()`（server/index.js:459-465）的**白名单设计**——只有被上架商品、站点图片配置或 `db.customers[].avatar` 引用的文件才允许免登录访问；`/admin/uploads/` 需 BASIC 认证即可读全部上传件。头像保存到 `customers` 后会被同一条白名单放行（`tests/profile.test.js` 的「头像保存后匿名可读」用例覆盖，断言 `content-type: image/png`）。

冒烟写入的测试图与 `/tmp/wujin-release-*` 临时目录均已删除（`uploads` 现为空目录，`db.json` 无引用，`customers` 仍为 0 条）。

## 2026-11-27 发布（退款/售后功能上线）

发布包时间戳 `20261127-075659`，覆盖 8 个文件（`server/{index.js,auth.js,seed.js,site.js,wechatpay.js}`、`admin/{index.html,assets/admin.js,assets/admin.css}`）。
发布前线上残留的是更旧版本（`server/index.js` 48572 字节、`admin.js` 77046 字节），本次一并补上 11-26 的退款原因/实拍图改动与 11-27 的售后功能。

- 备份：`state-20261127-075659.tar.gz`、`app-20261127-075659.tar.gz`、`wujin.env-20261127-075659`
- 安装后 sha256：`server/index.js` = `4b2d29d0bbe3847ff69097c7e543a247febcd3896c40aad7fa5001696952f1ca`；`admin/assets/admin.js` = `41be6ad04d2448a88de8a038252ffc59ede61f7c51413e1590301b1722fec73d`（与本地一致）
- `systemctl restart wujin` 后 `ActiveState=active`、`NRestarts=0`、`ActiveEnterTimestamp=Fri 2026-11-27 07:57:28 CST`，journal 仅 `[WuJin Mall] Listening on 127.0.0.1:3000`
- 数据结构未迁移：`db.json` 仍是 `{cats 8, goods 11, orders 60, addresses 1, favorites 6}`，发布时 0 条订单带 `refund` 字段（售后单按需创建）
- `/api/site` 的 `values` 已含 `status.refunding=退款中`、`status.refunded=已退款`（共 7 个 `status.*` 项）
- 认证后 `/admin/assets/admin.js` 88128 字节，含 `OPEN_STATES = ['applied','returning','received','processing']` 与「处理中售后」筛选
- 新接口：`/api/my/after-sales` 未登录 401；`POST /api/orders/:id/aftersale` 未带 JSON 415（先校验 Content-Type，未泄露业务逻辑）
- 公网 `https://zxwjddgj.work` 同步可见：`/api/ping` 为 real、`/api/site` 200、`/api/my/after-sales` 401、`/admin/` 401
- 端到端演练（**不改生产数据**）：把 `/var/lib/wujin/db.json` 拷到临时目录，用 `createServer({env, payment})` + MOCK_PAY 桩在同一份数据快照上跑「下单→支付→申请仅退款→`/api/my/after-sales` 出现记录→后台 `/admin/api/orders` 见 `refunding/applied`→商家 `action:refund, offline:true`」，最终订单 `refunded`、售后 `state=success`、`refundedAt` 与 `completedAt` 同值，演练目录随后删除
- 生产真实支付未触发任何退款：线上未新建订单，也未调用微信退款接口

## 2026-11-25 部署后的验证结果（历史记录，文件大小以当次为准）

- `/api/ping` → `{"mode":"real","mock":false}`（真实支付配置未受影响）
- `/api/goods` 11 个商品、`/api/site` 80 项文案，无「演示」字样
- `db.json` 首次启动自动补齐 `addresses/favorites/reviews/coupons/userCoupons` 五个空集合，既有 53 条订单完好
- 新接口：`/api/goods/:id` 带 `rating/reviewCount/favorited`；`/api/goods/:id/reviews` 公开可读；`/api/favorites|/api/coupons|/api/addresses|/api/my/coupons` 未登录均 401
- 后台新接口：`/admin/api/reviews`、`/admin/api/coupons` 认证可读，建券/删券写入生效（自检后已删除测试数据）
- `/admin/assets/{admin.js,admin.css}` 与 `/admin/index.html` 大小与本地一致（77046 / 15922 / 18651 字节）
- 端口 3000 未对外暴露（公网连接超时符合预期）

## 回滚

```bash
sudo systemctl stop wujin.service
sudo tar xzf /var/backups/wujin/app-<ts>.tar.gz -C /opt/wujin/app      # 回滚代码
sudo tar xzf /var/backups/wujin/state-<ts>.tar.gz -C /var/lib/wujin    # 仅在需要丢弃新写入时
sudo systemctl start wujin.service
```

恢复 state 会丢掉备份之后的写入，不要自动执行；只回滚代码通常就够（数据结构向后兼容）。

## 自动化脚本

`.tmp/deploy.py`（paramiko，本地 Windows 运行）提供 `recon / counts / backup / upload / install / restart / verify / sitecheck / fixsite / smoke` 步骤：

```powershell
# 先创建密码文件（不入库、不发消息）：
#   .tmp/.pw 内容为 ubuntu@42.192.37.202 的登录密码
$env:PYTHONIOENCODING='utf-8'
python .tmp\deploy.py recon counts backup upload install restart verify smoke
```

脚本里的 `verify` 会用 `sudo` 读取 `/etc/wujin/wujin.env` 拿后台账号做只读冒烟，密码不会打印。
`.tmp/.pw` 用完请删除；服务器暂未授权公钥登录（`~/.ssh/wujin_42_192_37_202` 尚未加入 `authorized_keys`）。

## 小程序端

后端已更新，但**小程序代码需要在微信开发者工具里重新上传体验版/正式版**才会生效：
`miniprogram/utils/config.js` 的 `apiBase` 保持 `https://zxwjddgj.work`，请求合法域名已配置。

### 2026-11-29 21:00 上传（版本 1.0.1）

用开发者工具 CLI 上传，IDE 已登录、无需 Key：

```powershell
& "D:\Software\IDE\微信web开发者工具\cli.bat" upload --project "D:\Project\WuJin" --version 1.0.1 `
  --desc "商品级运费：后台可设置每件商品运费与包邮门槛，结算按商品累计运费"
```

包体 217.0 KB（222168 B）。上传成功后为**开发版**，需在微信公众平台「版本管理」里提交审核 → 审核通过后「发布」才会对用户生效；体验版需手动设为体验版。

注意：`miniprogram/utils/legal.js` 的 `META.operator`/`contactEmail` 仍是 `【提审前填写…】` 占位符，提审前必须替换为与公众平台登记主体一致的真实信息，否则会被判信息不完整。