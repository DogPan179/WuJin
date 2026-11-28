
const assert = require('node:assert/strict');
const { test } = require('node:test');
const api = require('../miniprogram/utils/api');
const config = require('../miniprogram/utils/config');

test('网络异常：请求失败被标记为 network 并能翻译成中文提示', async t => {
  const store = new Map();
  t.after(() => { delete global.wx; });
  global.wx = {
    getStorageSync: k => store.get(k),
    setStorageSync: (k, v) => store.set(k, v),
    request({ fail }) { queueMicrotask(() => fail({ errMsg: 'request:fail net::ERR_INTERNET_DISCONNECTED' })); }
  };
  Object.assign(config, { useMock: false, apiBase: 'http://127.0.0.1:1' });
  const err = await api.getCategories().then(() => assert.fail('断网时不应 resolve'), e => e);
  assert.equal(api.isNetworkError(err), true);
  assert.equal(err.network, true);
  assert.equal(err.message, '网络未连接，请检查网络后重试');
  assert.equal(err.errMsg, 'request:fail net::ERR_INTERNET_DISCONNECTED');
  assert.equal(api.isNetworkError(new Error('请求失败 500')), false);
});

test('网络异常：超时与未知 errMsg 各自的提示文案', () => {
  assert.equal(api.networkErrorText({ errMsg: 'request:fail timeout' }), '网络较慢，请求超时了，请重试');
  assert.equal(api.networkErrorText({ errMsg: 'request:fail net::ERR_NAME_NOT_RESOLVED' }), '网络未连接，请检查网络后重试');
  assert.equal(api.networkErrorText({ errMsg: 'request:fail ssl hand shake error' }), 'request:fail ssl hand shake error');
  assert.equal(api.networkErrorText({}), '网络异常，请稍后重试');
  assert.equal(api.networkErrorText(null), '网络异常，请稍后重试');
});

test('网络异常：wx.request 带上了超时时间', async t => {
  let options = null;
  t.after(() => { delete global.wx; });
  global.wx = {
    getStorageSync: () => undefined,
    setStorageSync: () => {},
    request(o) { options = o; queueMicrotask(() => o.success({ statusCode: 200, data: { ok: true, data: [] } })); }
  };
  Object.assign(config, { useMock: false, apiBase: 'http://127.0.0.1:1' });
  await api.getCategories();
  assert.ok(options, '应当发起了请求');
  assert.equal(options.timeout, 15000);
});
