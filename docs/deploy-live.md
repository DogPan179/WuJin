# 线上部署记录（2026-11-27 更新）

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
