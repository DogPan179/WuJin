// 隐私合规：用户授权状态（本地存储）+ 微信官方隐私接口的兜底处理。
// 版本号变化（协议内容更新）后需要用户重新同意。
const VERSION = '2026-12-02';
const KEY = 'privacyConsentVersion';

let pendingResolve = null;

// 是否已同意《用户服务协议》与《隐私政策》（当前版本）
function agreed() {
  try {
    return wx.getStorageSync(KEY) === VERSION;
  } catch (e) {
    return false;
  }
}

// 记录同意
function agree() {
  try {
    wx.setStorageSync(KEY, VERSION);
  } catch (e) { /* 存储不可用时按未同意处理 */ }
}

// 撤回同意 / 清除授权记录
function reset() {
  try {
    wx.removeStorageSync(KEY);
  } catch (e) {}
}

// 回应微信官方隐私弹窗回调（基础库 2.32.3+ 才存在该接口）
function settle(ok) {
  const resolve = pendingResolve;
  pendingResolve = null;
  if (typeof resolve === 'function') resolve({ event: ok ? 'agree' : 'disagree' });
}

// 注册官方隐私接口回调：已同意直接放行，未同意时由页面弹窗询问后再 settle
function setup() {
  if (typeof wx.onNeedPrivacyAuthorization !== 'function') return;
  wx.onNeedPrivacyAuthorization(resolve => {
    if (agreed()) {
      resolve({ event: 'agree' });
      return;
    }
    pendingResolve = resolve;
  });
}

module.exports = { VERSION, agreed, agree, reset, settle, setup };
