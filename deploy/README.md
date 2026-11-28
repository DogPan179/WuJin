# WuJin demo on Ubuntu (systemd + Nginx)

Nginx terminates public HTTPS; Node listens only on 127.0.0.1:3000. The unprivileged service account owns /var/lib/wujin, while root owns the release and the environment file. Run one backend process per data directory.

## 1. Install the backend

Run from the root of a trusted release checkout on the Ubuntu host. Use a supported Node.js LTS release (the app supports Node 18+, but 18 is end-of-life); the unit expects /usr/bin/node. No npm install or build is required.

```bash
node --version
/usr/bin/node --version
sudo apt-get update
sudo apt-get install -y nginx curl openssl
getent passwd wujin >/dev/null || sudo useradd --system --user-group --home-dir /var/lib/wujin --shell /usr/sbin/nologin wujin
sudo install -d -o root -g root -m 0755 /opt/wujin/app/server /opt/wujin/app/admin/assets
sudo install -o root -g root -m 0644 server/{auth,index,seed,site,wechatpay}.js /opt/wujin/app/server/
sudo install -o root -g root -m 0644 admin/index.html /opt/wujin/app/admin/
sudo install -o root -g root -m 0644 admin/assets/{admin.css,admin.js} /opt/wujin/app/admin/assets/
sudo install -d -o root -g root -m 0700 /etc/wujin
sudo test -e /etc/wujin/wujin.env || sudo install -o root -g root -m 0600 deploy/wujin.env.example /etc/wujin/wujin.env
sudoedit /etc/wujin/wujin.env
```

Storefront copy and images are edited in the admin UI at `/admin/` (「文案与图片」), and the customer service phone number on the dedicated 「客服设置」 page; both are stored in the state directory database, so state backups protect them. No extra file is needed.

In the installed environment file set:

- WX_APPID and WX_APP_SECRET from the intended WeChat Mini Program. Use the same AppID in WeChat Developer Tools.
- SESSION_SECRET to a stable random value at least 32 characters long (for example generate it with openssl rand -hex 32 in a private terminal). Changing it invalidates existing sessions.
- ADMIN_USER to your operator username and ADMIN_PASSWORD to a unique random value at least 16 characters long (for example use openssl rand -hex 24). Put secrets in the file through the editor; do not commit them or paste them into shell command arguments.
- PUBLIC_ORIGIN to your real HTTPS origin, with no path or trailing slash. Keep HOST=127.0.0.1, PORT=3000 and DATA_DIR=/var/lib/wujin (an absolute path).
- Keep MOCK_PAY=1 only for a demonstration: orders can be simulated as paid, but no money moves. Never fulfill based on that status. Set MOCK_PAY=0 and configure the merchant block below for real WeChat Pay; remove the setting to disable payments.

```bash
sudo stat -c '%U:%G %a %n' /etc/wujin /etc/wujin/wujin.env
sudo install -o root -g root -m 0644 deploy/wujin.service /etc/systemd/system/wujin.service
sudo systemd-analyze verify /etc/systemd/system/wujin.service
sudo systemctl daemon-reload
sudo systemctl enable --now wujin.service
```

Expected permissions: root:root 700 /etc/wujin and root:root 600 /etc/wujin/wujin.env. systemd creates /var/lib/wujin with mode 0700 for the service account. On an empty state directory the app initializes demo data; do not deploy the checkout's data directory or any local .env file.

## 2. Enable public HTTPS

Point a real hostname's DNS records at the proxy; only publish AAAA if IPv6 works. Obtain a matching, publicly trusted full-chain certificate before enabling the TLS config (for example with an ACME DNS challenge or your existing certificate workflow). Open inbound TCP 443 and optionally 80 for redirects or ACME, plus restricted administrative access. Leave TCP 3000 closed in both the cloud security group and the host firewall. Allow backend outbound HTTPS to WeChat. Never send admin credentials over HTTP.

```bash
sudo install -o root -g root -m 0644 deploy/wujin.nginx.conf /etc/nginx/sites-available/wujin.conf
sudoedit /etc/nginx/sites-available/wujin.conf
sudo ln -s /etc/nginx/sites-available/wujin.conf /etc/nginx/sites-enabled/wujin.conf
sudo nginx -t
sudo systemctl enable --now nginx
sudo systemctl reload nginx
```

Replace all instances of shop.example.com and adjust the certificate paths before running nginx -t. The template assumes Nginx is the public edge. Behind a CDN or load balancer, configure trusted real-IP handling before relying on the per-IP limits.

For Certbot webroot renewal, keep the HTTP challenge location in the template, keep public TCP 80 open, and use `/var/www/wujin-acme` as the webroot. Verify `sudo systemctl is-enabled certbot.timer` and install an executable deploy hook under `/etc/letsencrypt/renewal-hooks/deploy/` that runs `nginx -t && systemctl reload nginx`. When bootstrapping a new certificate, serve the HTTP challenge location before enabling the TLS block that references the certificate.

This deployment uses `https://zxwjddgj.work`. In Tencent Cloud Lighthouse, open the instance's Firewall tab and allow inbound TCP 443 from `0.0.0.0/0`; retain TCP 80 for HTTP-01 and do not open TCP 3000. Use the root hostname, not `www`, for the Mini Program request domain.

For the Mini Program, register the exact HTTPS origin under the WeChat request legal domains and set apiBase to that origin (no trailing slash) in [the Mini Program config](../miniprogram/utils/config.js) before building or uploading. Leaving apiBase empty uses client mock data instead. Validate on a real device with domain and certificate checks enabled. Test the app's login/catalog flow and one clearly labeled mock order; curl alone cannot test wx.login or device configuration.

## 3. Enable real WeChat Pay

Real payment is wired end to end: the Mini Program calls `POST /api/orders/:id/pay`, the backend signs a JSAPI prepay request with the merchant key, `wx.requestPayment` opens the WeChat cashier, and `POST /api/pay/notify` marks the order paid after signature verification.

Prerequisites on the WeChat side:

1. Merchant platform (pay.weixin.qq.com) → 产品中心 → AppID 账号管理: bind the Mini Program AppID to the merchant (mchid). Payment fails with `APPID_MCHID_NOT_MATCH` until this is done.
2. Merchant platform → 账户中心 → API 安全: set a 32-byte APIv3 key, apply for a merchant API certificate, and note the certificate serial number.
3. Verification material (verify the notify signature) — use one of:
   - 微信支付公钥 (default for merchants onboarded after 2024): download the public key PEM and its ID (`PUB_KEY_ID_...`) → `WXPAY_PUBLIC_KEY`, `WXPAY_PUBLIC_KEY_ID`.
   - 平台证书 (older merchants): `WXPAY_PLATFORM_CERT=/etc/wujin/certs/wechatpay_platform.pem`.
4. WeChat Pay 商户平台 → 开发配置: the payment request uses HTTPS only; no IP allowlist entry is needed for JSAPI, but the notify URL must be publicly reachable.
5. Mini Program console → 开发 → 开发管理 → 服务器域名: add the request legal domain (`https://zxwjddgj.work`), and 开发 → 开发设置 → 业务域名 is not required for payments.
6. Mini Program console → 设置 → 服务内容声明: the "支付" capability must be declared, otherwise the review rejects the release.

Install the key material where only root can write but the service account can read:

```bash
sudo install -d -o root -g wujin -m 0750 /etc/wujin/certs
# copy apiclient_key.pem and the public key / platform certificate here, then:
sudo chown root:wujin /etc/wujin/certs/*
sudo chmod 0640 /etc/wujin/certs/*
sudo stat -c '%U:%G %a %n' /etc/wujin/certs /etc/wujin/certs/*
```

Edit `/etc/wujin/wujin.env` (root:root 0600) and set:

```ini
MOCK_PAY=0
WXPAY_APPID=<same as WX_APPID>
WXPAY_MCHID=<merchant id>
WXPAY_SERIAL_NO=<merchant API certificate serial>
WXPAY_APIV3_KEY=<32-byte APIv3 key>
WXPAY_PRIVATE_KEY=/etc/wujin/certs/apiclient_key.pem
WXPAY_PUBLIC_KEY=/etc/wujin/certs/wechatpay_pub_key.pem   # or WXPAY_PLATFORM_CERT=...
WXPAY_PUBLIC_KEY_ID=PUB_KEY_ID_xxxxxxxx                   # omit when using the platform certificate
WXPAY_NOTIFY_URL=https://zxwjddgj.work/api/pay/notify
```

Then restart and verify the payment mode is real:

```bash
sudo systemctl restart wujin.service
curl --fail --silent https://zxwjddgj.work/api/ping   # expect {"ok":true,"data":{"mode":"real","mock":false}}
```

`{ "mode": "unconfigured" }` means `MOCK_PAY=0` but a merchant value, key file or notify URL is missing or inconsistent — check the lengths of `WXPAY_APIV3_KEY` (32 bytes) and that `WXPAY_APPID` equals `WX_APPID`. Orders cannot be created while payment is unconfigured. Notes:

- Set the Mini Program `apiBase` to the same origin as `WXPAY_NOTIFY_URL`; a Mini Program still using local demo data never reaches this backend.
- `wx.requestPayment` requires a real AppID; it does not work with the WeChat test account in Developer Tools, so validate on a real device (开发版/体验版) with the domain and certificate checks enabled.
- Pay $0.01 once end to end, confirm the order turns 待发货 (paid) in 商家后台 and that `journalctl -u wujin.service` shows no callback rejection.
- Never leave `MOCK_PAY=1` in a live shop: demo orders mark themselves paid without any money moving.

## 4. Smoke test

On the Ubuntu host:

```bash
sudo systemctl is-active wujin.service
sudo ss -ltnp 'sport = :3000'
curl --fail --silent --show-error --max-time 10 http://127.0.0.1:3000/api/ping
printf '\n'
```

Expect active, a listener on 127.0.0.1:3000 only, and JSON containing "ok":true and "mode":"mock" (or "disabled" if mock mode was removed). From a separate machine with access to the public hostname, use the real host in place of shop.example.com:

```bash
origin=https://shop.example.com
curl --fail --silent --show-error --max-time 10 "$origin/api/ping"
printf '\n'
curl --fail --silent --show-error --max-time 10 "$origin/api/goods"
printf '\n'
curl --silent --show-error --max-time 10 --output /dev/null --write-out '%{http_code}\n' "$origin/admin/"
curl --silent --show-error --max-time 10 --output /dev/null --write-out '%{http_code}\n' "$origin/admin/api/ping"
read -r -p 'WuJin admin username: ' admin_user
curl --fail --silent --show-error --max-time 10 --user "$admin_user" "$origin/admin/api/ping"
printf '\n'
unset admin_user
```

The first two requests should return JSON with "ok":true; unauthenticated admin requests should return 401. The last curl prompts for the password without putting it in the command line; expect JSON with "ok":true. Keep normal certificate verification enabled. Confirm the Node port is not externally reachable (a connection to it should fail):

```bash
curl --silent --show-error --connect-timeout 3 --max-time 5 --output /dev/null http://shop.example.com:3000/api/ping
```

If the hostname points to a CDN rather than directly to the host, repeat the port check against the actual host IP from a separate machine. On errors, inspect sudo journalctl -u wujin.service -n 100 --no-pager and sudo nginx -t; do not print or share the environment file.

## 5. Update, back up, and roll back

Retain the previous versioned release. For planned updates, stop the service, take a protected backup of the whole state directory (database and uploads must stay together), rerun the application-file install commands from the new release, then start the service and repeat the smoke tests. Keep environment credentials in a separate protected backup. Roll back by reinstalling the previous application files while stopped; restoring state also discards writes made since that backup, so do not do it automatically. Restart the service after environment changes; run daemon-reload after unit changes and nginx -t before any Nginx reload.
