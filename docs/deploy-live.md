# 线上部署记录（2026-11-25 更新）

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

## 本次部署后的验证结果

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
