const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const mp = (...p) => path.join(root, 'miniprogram', ...p);

function freshPrivacy() {
  delete require.cache[require.resolve('../miniprogram/utils/privacy')];
  return require('../miniprogram/utils/privacy');
}

test('隐私授权状态可记录、读取与撤回', t => {
  const store = new Map();
  global.wx = {
    getStorageSync: k => (store.has(k) ? store.get(k) : ''),
    setStorageSync: (k, v) => store.set(k, v),
    removeStorageSync: k => store.delete(k)
  };
  t.after(() => { delete global.wx; });
  const privacy = freshPrivacy();
  assert.equal(privacy.agreed(), false);
  privacy.agree();
  assert.equal(privacy.agreed(), true);
  privacy.reset();
  assert.equal(privacy.agreed(), false);
});

test('官方隐私接口回调按用户选择放行或拒绝', t => {
  const store = new Map();
  let handler = null;
  global.wx = {
    getStorageSync: k => (store.has(k) ? store.get(k) : ''),
    setStorageSync: (k, v) => store.set(k, v),
    removeStorageSync: k => store.delete(k),
    onNeedPrivacyAuthorization: cb => { handler = cb; }
  };
  t.after(() => { delete global.wx; });
  const privacy = freshPrivacy();
  privacy.setup();
  assert.equal(typeof handler, 'function');

  let result = null;
  handler(r => { result = r; });
  assert.equal(result, null, '未同意时先挂起，等页面弹窗');
  privacy.agree();
  privacy.settle(true);
  assert.deepEqual(result, { event: 'agree' });

  privacy.reset();
  let denied = null;
  handler(r => { denied = r; });
  privacy.settle(false);
  assert.deepEqual(denied, { event: 'disagree' });
});

test('协议与隐私政策页面已注册且文件齐全', async () => {
  const app = JSON.parse(await fs.readFile(mp('app.json'), 'utf8'));
  for (const page of ['pages/agreement/agreement', 'pages/privacy/privacy']) {
    assert.ok(app.pages.includes(page), page + ' 未注册到 app.json');
    for (const ext of ['js', 'json', 'wxml', 'wxss']) {
      await fs.access(mp(page + '.' + ext));
    }
  }
});

test('收集个人信息的页面挂载了隐私授权弹窗，未同意时拦截提交', async () => {
  for (const page of ['pages/index/index', 'pages/mine/mine', 'pages/address-edit/address-edit', 'pages/checkout/checkout']) {
    const conf = JSON.parse(await fs.readFile(mp(page + '.json'), 'utf8'));
    assert.equal(conf.usingComponents['privacy-popup'], '/components/privacy-popup/index', page + ' 未引入隐私弹窗');
    const wxml = await fs.readFile(mp(page + '.wxml'), 'utf8');
    assert.match(wxml, /<privacy-popup\s/, page + ' 未渲染隐私弹窗');
  }

  const addressJs = await fs.readFile(mp('pages/address-edit/address-edit.js'), 'utf8');
  assert.match(addressJs, /if \(!privacy\.agreed\(\)\)/, '收货地址保存前缺少授权校验');
  const checkoutJs = await fs.readFile(mp('pages/checkout/checkout.js'), 'utf8');
  assert.match(checkoutJs, /if \(!privacy\.agreed\(\)\)/, '提交订单前缺少授权校验');
});

test('协议与隐私政策文本内容完整', () => {
  const legal = require('../miniprogram/utils/legal');
  assert.ok(legal.META.appName);
  assert.ok(legal.AGREEMENT_SECTIONS.length >= 10);
  assert.ok(legal.PRIVACY_ITEMS.length >= 5);
  assert.ok(legal.PRIVACY_SECTIONS.length >= 8);
  for (const item of legal.PRIVACY_ITEMS) {
    assert.ok(item.name && item.purpose && item.need);
  }
  const text = legal.PRIVACY_SECTIONS.flatMap(s => s.ps).join('');
  assert.match(text, /撤回同意/);
  assert.match(text, /保存期限|保存至/);
});

test('协议如实披露自填头像与昵称（不读取微信头像昵称）', () => {
  const legal = require('../miniprogram/utils/legal');
  const privacy = require('../miniprogram/utils/privacy');
  const items = legal.PRIVACY_ITEMS.map(i => i.name).join('|');
  assert.match(items, /昵称/, '隐私政策信息清单缺少昵称');
  assert.match(items, /头像/, '隐私政策信息清单缺少头像');
  const text = legal.PRIVACY_SECTIONS.flatMap(s => s.ps).join('');
  assert.match(text, /主动填写资料/, '缺少自填头像昵称的收集说明');
  assert.doesNotMatch(text, /不获取你的微信昵称、头像/, '旧表述与当前实现不符');
  const agreement = legal.AGREEMENT_SECTIONS.flatMap(s => s.ps).join('');
  assert.doesNotMatch(agreement, /我们不会读取你的微信昵称、头像、手机号等资料，除非你主动填写。/, '旧表述已更新');
  assert.match(agreement, /主动选择头像/, '服务协议未说明头像由用户主动选择');
  assert.equal(privacy.VERSION, '2026-11-29', '协议改动后必须升版以重新征求同意');
});
