const crypto = require('crypto');

const TTL = 24 * 60 * 60;
const hash = value => crypto.createHash('sha256').update(value).digest();
const ownerFor = (appid, openid) => 'wx:' + hash(JSON.stringify([appid, openid])).toString('hex');
const validOpenid = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);

function createAuth(env) {
  const adminUser = env.ADMIN_USER || '';
  const adminPassword = env.ADMIN_PASSWORD || '';
  if ((adminUser || adminPassword) && (!/^[!-9;-~]+$/.test(adminUser) || adminPassword.length < 16)) {
    throw new Error('ADMIN_USER must be printable ASCII without a colon; ADMIN_PASSWORD must be at least 16 characters');
  }
  const adminHash = adminUser ? hash(adminUser + ':' + adminPassword) : null;
  const appid = env.WX_APPID || env.WXPAY_APPID || '';
  const appSecret = env.WX_APP_SECRET || env.WXPAY_SECRET || '';
  const sessionSecret = env.SESSION_SECRET || '';
  if (sessionSecret && Buffer.byteLength(sessionSecret) < 32) throw new Error('SESSION_SECRET must be at least 32 bytes');
  const key = sessionSecret ? hash('WuJin wx session v1:' + sessionSecret) : null;
  const loginConfigured = !!(appid && appSecret && key);

  function isAdmin(req) {
    const m = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(req.headers.authorization || '');
    return !!(adminHash && m && crypto.timingSafeEqual(hash(Buffer.from(m[1], 'base64')), adminHash));
  }

  function issue(openid) {
    if (!loginConfigured || !validOpenid(openid)) throw new Error('Invalid session identity');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(appid));
    const body = Buffer.concat([cipher.update(JSON.stringify({ openid, exp: Math.floor(Date.now() / 1000) + TTL })), cipher.final()]);
    return { token: Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url'), expiresIn: TTL };
  }

  function customer(req) {
    const m = /^Bearer ([A-Za-z0-9_-]{40,512})$/i.exec(req.headers.authorization || '');
    if (!m || !loginConfigured) return null;
    try {
      const token = Buffer.from(m[1], 'base64url');
      if (token.toString('base64url') !== m[1]) return null;
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, token.subarray(0, 12));
      decipher.setAAD(Buffer.from(appid));
      decipher.setAuthTag(token.subarray(12, 28));
      const value = JSON.parse(Buffer.concat([decipher.update(token.subarray(28)), decipher.final()]).toString('utf8'));
      if (!validOpenid(value.openid) || !Number.isSafeInteger(value.exp) || value.exp <= Date.now() / 1000) return null;
      return { owner: ownerFor(appid, value.openid), openid: value.openid };
    } catch { return null; }
  }

  return { isAdmin, adminConfigured: !!adminHash, appid, appSecret, loginConfigured, issue, customer };
}

module.exports = { createAuth, ownerFor, validOpenid };
