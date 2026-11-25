# 本地端到端（E2E）复现手册

面向本项目的"真机渲染级"联调：用微信开发者工具自动化端口驱动真实小程序界面，跑完整业务闭环。
日常只跑单测即可，本节仅在没有线上环境或要验证界面交互时使用。

## 1. 单测（无需开发者工具）

```powershell
cd D:\Project\WuJin
node --test "tests/**/*.test.js"      # 约定必须用 glob，`node --test tests/` 会报 Cannot find module
node .tmp\admin-flow-check.js         # 后台接口契约自检（32 项，含 Basic 认证与同源写校验）
```

## 2. 起本地服务端（mock 支付）

`.tmp\e2e-server.js` 会把 `server/wechatpay.js` 的 `code2session` 覆写成固定 openid，
再用 `.tmp/data-e2e` 作数据目录监听 `127.0.0.1:3100`，管理员 `admin / e2e-admin-password-123`。

```powershell
node .tmp\e2e-server.js          # 后台常驻；curl http://127.0.0.1:3100/api/ping 应返回 {"mode":"mock","mock":true}
```

## 3. 让小程序指向本地服务端（临时改动，务必还原）

1. `miniprogram/utils/config.js:3`：`apiBase` 改为 `'http://127.0.0.1:3100'`（原值 `'https://zxwjddgj.work'`）。
2. `project.private.config.json`：`setting.urlCheck` 改为 `false`（原值 `true`）。
3. `miniprogram/app.js` 的 `onLaunch()` 首行加自动化钩子（`mp.evaluate` 里 `require` 不可用，只能这样取模块）：

```js
globalThis.__wjE2E = { api, site, config, legal, privacy }; // E2E-TEMP
```

## 4. 起自动化端口并连接

`automator.launch()` 在本机不可用，只能用 CLI；且该进程必须脱离 PowerShell 存活（`Start-Job` 会随 shell 退出被杀）：

```powershell
$cmd = 'cd /d "D:\Project\WuJin" && "D:\Software\IDE\微信web开发者工具\cli.bat" auto --project "D:\Project\WuJin" --trust-project --auto-port 9460 > ".tmp\auto.log" 2>&1'
Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', $cmd -WindowStyle Hidden
Start-Sleep -Seconds 22
```

- 自动化会话是**单客户端**：脚本 `mp.close()` 后该端口作废，下一次要换新端口号。
- `miniprogram-automator` 必须装在项目外（如 `%TEMP%\wujin-auto`），装在项目里会触发文件监听导致编译异常。

```powershell
$env:PORT='9460'
node .tmp\e2e-final.js      # 界面级 33 项
node .tmp\e2e-ui.js         # 接口级 57 项
```

## 5. 脚本内必须注意的两点

- 连上后先 `mp.reLaunch('/pages/index/index')` 再 sleep，否则 `getApp()` 还是 undefined。
- `page.callMethod('xxx')` 在部分页面报 `this.xxx is not a function`；改用
  `mp.evaluate(([m,a]) => { const p = getCurrentPages().slice(-1)[0]; return p[m](a); })` 直接调处理函数。

## 6. 收尾

还原第 3 节的 3 处临时改动，删除 `.tmp/data-e2e` 与 `.tmp/auto*.log`，再跑一遍单测确认全绿。
