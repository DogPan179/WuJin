/* 微信支付 v3 客户端离线测试：仅用内置 crypto 生成密钥，不访问微信服务器 */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const APIV3 = '01234567890123456789012345678901';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wujin-wxpay-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = {
    WXPAY_APPID: 'wxfixtureappid0001', WXPAY_MCHID: '1900000001', WXPAY_SERIAL_NO: 'MCHSERIAL123',
    WXPAY_APIV3_KEY: APIV3, WXPAY_PRIVATE_KEY: path.join(dir, 'apiclient_key.pem'),
    WXPAY_PUBLIC_KEY: path.join(dir, 'wechatpay_pub.pem'), WXPAY_PUBLIC_KEY_ID: 'PUB_KEY_ID_0123456789',
    WXPAY_PLATFORM_CERT: '', WXPAY_NOTIFY_URL: 'https://shop.example.test/api/pay/notify'
  };
  fs.writeFileSync(env.WXPAY_PRIVATE_KEY, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  fs.writeFileSync(env.WXPAY_PUBLIC_KEY, publicKey.export({ type: 'spki', format: 'pem' }));
  const saved = {};
  for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });
  return { privateKey, env, dir };
}

const fresh = () => {
  delete require.cache[require.resolve('./wechatpay')];
  return require('./wechatpay');
};

test('real payment requires a complete merchant configuration', t => {
  const { env } = fixture(t);
  const wpay = fresh();
  assert.equal(wpay.isReady(), true);
  process.env.WXPAY_APIV3_KEY = 'too-short';
  assert.equal(wpay.isReady(), false, 'APIv3 key must be 32 bytes');
  process.env.WXPAY_APIV3_KEY = env.WXPAY_APIV3_KEY;
  process.env.WXPAY_NOTIFY_URL = 'http://shop.example.test/api/pay/notify';
  assert.equal(wpay.isReady(), false, 'notify URL must be HTTPS');
  process.env.WXPAY_NOTIFY_URL = 'https://shop.example.test/api/pay/notify';
  process.env.WXPAY_PUBLIC_KEY = path.join(env.WXPAY_PRIVATE_KEY.replace('apiclient_key.pem', 'missing.pem'));
  delete process.env.WXPAY_PUBLIC_KEY_ID;
  assert.equal(wpay.isReady(), false, 'verification material is required');
});

test('notify signature is verified against the WeChat public key', t => {
  const { privateKey } = fixture(t);
  const wpay = fresh();
  const body = JSON.stringify({ id: 'evt-1', event_type: 'TRANSACTION.SUCCESS' });
  const t2 = String(Math.floor(Date.now() / 1000));
  const n = 'fixture-nonce';
  const sign = (ts, payload) => crypto.createSign('RSA-SHA256').update(ts + '\n' + n + '\n' + payload + '\n').sign(privateKey, 'base64');
  const headers = extra => Object.assign({ 'wechatpay-signature': sign(t2, body), 'wechatpay-timestamp': t2,
    'wechatpay-nonce': n, 'wechatpay-serial': 'PUB_KEY_ID_0123456789' }, extra);
  assert.equal(wpay.verifyNotify(headers(), body).event_type, 'TRANSACTION.SUCCESS');
  assert.throws(() => wpay.verifyNotify(headers({ 'wechatpay-serial': 'PUB_KEY_ID_OTHER' }), body), /序列号/);
  assert.throws(() => wpay.verifyNotify(headers({ 'wechatpay-signature': 'not-a-signature' }), body), /验签失败/);
  const stale = String(Math.floor(Date.now() / 1000) - 400);
  assert.throws(() => wpay.verifyNotify(Object.assign(headers(), { 'wechatpay-timestamp': stale, 'wechatpay-signature': sign(stale, body) }), body), /时间戳/);
  assert.throws(() => wpay.verifyNotify(Object.assign(headers(), { 'wechatpay-signature': sign(t2, body + ' ') }), body), /验签失败/);
});

test('notify resource decrypts with the APIv3 key', t => {
  fixture(t);
  const wpay = fresh();
  const nonce = 'abcdefghijkl';
  const aad = 'transaction';
  const payload = { out_trade_no: 'WJ20261123001', trade_state: 'SUCCESS', amount: { total: 4780, currency: 'CNY' } };
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(APIV3, 'utf8'), Buffer.from(nonce, 'utf8'));
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
  assert.deepEqual(wpay.decryptResource({ ciphertext, nonce, associated_data: aad }), payload);
  assert.throws(() => wpay.decryptResource({ ciphertext, nonce: 'zzzzzzzzzzzz', associated_data: aad }));
});
