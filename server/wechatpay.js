/* 微信支付 v3 客户端（纯 Node 内置模块，零依赖）
 * 覆盖：JSAPI 下单 + 申请退款/查询退款 + 商户私钥签名 + 回调验签 + 资源解密 + code2session 换 openid
 * 未配置时 isReady()=false，服务端不会自动回退模拟支付
 */
const https = require('https');
const fs = require('fs');
const crypto = require('crypto');

function cfg() {
  return {
    appid: process.env.WXPAY_APPID || process.env.WX_APPID || '',
    mchid: process.env.WXPAY_MCHID || '',
    serial_no: process.env.WXPAY_SERIAL_NO || '',
    apiv3: process.env.WXPAY_APIV3_KEY || '',
    keyPath: process.env.WXPAY_PRIVATE_KEY || '',
    certPath: process.env.WXPAY_PLATFORM_CERT || '',
    pubKeyPath: process.env.WXPAY_PUBLIC_KEY || '',
    pubKeyId: process.env.WXPAY_PUBLIC_KEY_ID || '',
    notify_url: process.env.WXPAY_NOTIFY_URL || ''
  };
}

/* 回调验签用的微信支付平台验签材料：平台证书，或新版「微信支付公钥」
 * 返回 { key: 验签公钥(PEM/KeyObject), serial: 期望的 Wechatpay-Serial } */
function platformVerifier() {
  const c = cfg();
  if (c.pubKeyPath && fs.existsSync(c.pubKeyPath)) {
    if (!c.pubKeyId) throw new Error('缺少微信支付公钥 ID：WXPAY_PUBLIC_KEY_ID');
    return { key: fs.readFileSync(c.pubKeyPath, 'utf8'), serial: c.pubKeyId };
  }
  if (!c.certPath || !fs.existsSync(c.certPath)) {
    throw new Error('缺少验签材料：配置 WXPAY_PUBLIC_KEY/WXPAY_PUBLIC_KEY_ID 或 WXPAY_PLATFORM_CERT');
  }
  const cert = new crypto.X509Certificate(fs.readFileSync(c.certPath));
  return { key: cert.publicKey, serial: String(cert.serialNumber || '') };
}

function isReady() {
  const c = cfg();
  let notify;
  try { notify = new URL(c.notify_url); } catch { return false; }
  const verifierReady = (c.pubKeyPath && c.pubKeyId && fs.existsSync(c.pubKeyPath)) ||
    (c.certPath && fs.existsSync(c.certPath));
  return !!(c.appid && c.mchid && c.serial_no && Buffer.byteLength(c.apiv3) === 32 &&
    notify.protocol === 'https:' && !notify.username && !notify.password && c.keyPath &&
    fs.existsSync(c.keyPath) && verifierReady);
}

function privateKey() { return fs.readFileSync(cfg().keyPath, 'utf8'); }
function nonce() { return crypto.randomBytes(16).toString('hex'); }
function ts() { return String(Math.floor(Date.now() / 1000)); }

function signMsg(msg) {
  return crypto.createSign('RSA-SHA256').update(msg).sign(privateKey(), 'base64');
}

/* v3 规范串：HTTP方法\nurl(含query)\nbody\n */
function authHeader(method, urlPath, body) {
  const c = cfg();
  const n = nonce(), t = ts();
  const message = method + '\n' + urlPath + '\n' + t + '\n' + n + '\n' + (body || '') + '\n';
  const signature = signMsg(message);
  return 'WECHATPAY2-SHA256-RSA2048 mchid="' + c.mchid +
    '",nonce_str="' + n + '",signature="' + signature +
    '",serial_no="' + c.serial_no + '",timestamp="' + t + '"';
}

function request(method, urlPath, body) {
  const payload = body ? JSON.stringify(body) : '';
  const data = payload ? Buffer.from(payload) : null;
  const headers = {
    Authorization: authHeader(method, urlPath, payload),
    'User-Agent': 'wujin-mall/1.0',
    Accept: 'application/json',
    'Content-Type': 'application/json'
  };
  if (data) headers['Content-Length'] = data.length;
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.mch.weixin.qq.com', path: urlPath, method, headers, timeout: 10000
    }, res => {
      let buf = '';
      res.on('data', d => { buf += d; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch (e) { /* non-json */ }
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(json || {});
        else reject(new Error('微信支付接口错误 [' + res.statusCode + '] ' +
          (json ? (json.code + ' ' + json.message) : buf.slice(0, 200))));
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('微信支付接口超时')));
    if (data) req.write(data);
    req.end();
  });
}

/* JSAPI 小程序下单 → 返回 wx.requestPayment 所需参数 */
function jsapi(opts) {
  const c = cfg();
  const body = {
    appid: c.appid,
    mchid: c.mchid,
    description: opts.description,
    out_trade_no: opts.out_trade_no,
    notify_url: c.notify_url,
    amount: { total: Math.round(Number(opts.amountYuan) * 100), currency: 'CNY' },
    payer: { openid: opts.openid }
  };
  /* 商品详情（detail.goods_detail）：订单中心/账单展示真实商品信息所需，由调用方给出合规明细 */
  if (opts.detail && Array.isArray(opts.detail.goods_detail) && opts.detail.goods_detail.length) {
    body.detail = { goods_detail: opts.detail.goods_detail };
  }
  return request('POST', '/v3/pay/transactions/jsapi', body).then(r => {
    if (!r.prepay_id) throw new Error('未获取 prepay_id');
    const timeStamp = ts(), nonceStr = nonce();
    /* 微信 v3 小程序调起支付签名串：appId\ntimeStamp\nnonceStr\npackage\n
     * 其中 package 形如 prepay_id=wx...，签名必须用完整的 package 值（含 prepay_id= 前缀），
     * 只签裸 prepay_id 会导致 wx.requestPayment 报「支付验证签名失败」、收银台拉不起来。 */
    const pkg = 'prepay_id=' + r.prepay_id;
    const message = c.appid + '\n' + timeStamp + '\n' + nonceStr + '\n' + pkg + '\n';
    return {
      timeStamp, nonceStr,
      package: pkg,
      signType: 'RSA',
      paySign: signMsg(message)
    };
  });
}

/* 退款回调地址：优先 WXPAY_REFUND_NOTIFY_URL，否则由支付回调地址推导（/api/pay/notify → /api/pay/refund-notify） */
function refundNotifyUrl() {
  if (process.env.WXPAY_REFUND_NOTIFY_URL) return process.env.WXPAY_REFUND_NOTIFY_URL;
  try {
    const u = new URL(cfg().notify_url);
    if (/\/notify$/.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\/notify$/, '/refund-notify');
      return u.toString();
    }
  } catch (e) { /* 未配置回调地址 */ }
  return '';
}

/* 申请退款（全额或部分）→ 微信异步处理，结果通过退款回调或 refundQuery 确认
 * opts: { out_trade_no, out_refund_no, totalYuan, refundYuan?, reason? } */
function refund(opts) {
  const total = Math.round(Number(opts.totalYuan) * 100);
  const back = opts.refundYuan === undefined || opts.refundYuan === null ? total : Math.round(Number(opts.refundYuan) * 100);
  if (!(total > 0) || !(back > 0) || back > total) return Promise.reject(new Error('退款金额无效'));
  const body = {
    out_trade_no: opts.out_trade_no,
    out_refund_no: opts.out_refund_no,
    amount: { refund: back, total, currency: 'CNY' }
  };
  const reason = typeof opts.reason === 'string' ? opts.reason.trim().slice(0, 80) : '';
  if (reason) body.reason = reason;
  const notify = refundNotifyUrl();
  if (notify) body.notify_url = notify;
  return request('POST', '/v3/refund/domestic/refunds', body);
}

/* 查询退款单：网络异常后兜底对账用 */
function refundQuery(outRefundNo) {
  return request('GET', '/v3/refund/domestic/refunds/' + encodeURIComponent(outRefundNo));
}

/* 按商户订单号查询交易单：支付回调丢失时补单对账用（trade_state=SUCCESS 即已支付） */
function transactionQuery(outTradeNo, mchid) {
  const id = mchid || cfg().mchid;
  return request('GET', '/v3/pay/transactions/out-trade-no/' + encodeURIComponent(outTradeNo) +
    '?mchid=' + encodeURIComponent(id));
}

/* 小程序登录凭证换取 openid */
function code2session(code, appid = process.env.WX_APPID || cfg().appid, secret = process.env.WX_APP_SECRET || process.env.WXPAY_SECRET) {
  if (!appid || !secret) return Promise.reject(new Error('WeChat login is not configured'));
  const q = new URLSearchParams({ appid, secret, js_code: code, grant_type: 'authorization_code' });
  return new Promise((resolve, reject) => {
    const req = https.get('https://api.weixin.qq.com/sns/jscode2session?' + q, { timeout: 8000 }, res => {
      let b = '';
      res.setEncoding('utf8');
      res.on('error', reject);
      res.on('data', d => {
        b += d;
        if (b.length > 16384) req.destroy(new Error('Invalid WeChat login response'));
      });
      res.on('end', () => {
        try {
          if (res.statusCode !== 200) throw new Error('WeChat login is unavailable');
          const j = JSON.parse(b);
          if ((!j.errcode || j.errcode === 0) && typeof j.openid === 'string') return resolve(j.openid);
          const error = new Error('WeChat rejected login');
          if ([40029, 40163, 41008].includes(j.errcode)) error.code = 'WX_LOGIN_REJECTED';
          reject(error);
        } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('WeChat login timed out')));
    req.on('error', reject);
  });
}

/* 回调验签：Wechatpay-Signature 验签 + 时间戳防重放 */
function verifyNotify(headers, raw) {
  const sig = headers['wechatpay-signature'];
  const t = headers['wechatpay-timestamp'];
  const n = headers['wechatpay-nonce'];
  if (!sig || !/^\d{1,12}$/.test(t || '') || !n) throw new Error('缺少回调验签头');
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) throw new Error('回调时间戳超出容差（±300s）');
  const verifier = platformVerifier();
  const serial = String(headers['wechatpay-serial'] || '');
  if (serial && verifier.serial && serial.toUpperCase() !== verifier.serial.toUpperCase()) {
    throw new Error('回调签名序列号与验签材料不匹配');
  }
  const message = t + '\n' + n + '\n' + raw + '\n';
  const ok = crypto.createVerify('RSA-SHA256').update(message).verify(verifier.key, sig, 'base64');
  if (!ok) throw new Error('回调验签失败');
  return JSON.parse(raw);
}

/* AES-256-GCM 解密 notify 资源 */
function decryptResource(resource) {
  const c = cfg();
  const b = Buffer.from(resource.ciphertext, 'base64');
  const iv = Buffer.from(resource.nonce, 'utf8');
  const data = b.slice(0, b.length - 16);
  const tag = b.slice(b.length - 16);
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(c.apiv3, 'utf8'), iv);
  d.setAAD(Buffer.from(resource.associated_data || '', 'utf8'));
  d.setAuthTag(tag);
  const out = Buffer.concat([d.update(data), d.final()]);
  return JSON.parse(out.toString('utf8'));
}

module.exports = { cfg, isReady, jsapi, refund, refundQuery, transactionQuery, refundNotifyUrl, code2session, verifyNotify, decryptResource, platformVerifier, nonce };
