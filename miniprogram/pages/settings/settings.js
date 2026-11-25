// 设置：版本号 / 清理缓存 / 隐私授权管理 / 联系客服 / 关于 / 退出登录
const api = require('../../utils/api');
const privacy = require('../../utils/privacy');
const site = require('../../utils/site');
const service = require('../../utils/service');

// 清理缓存时保留的键：购物车、隐私同意记录、已选地址
const CACHE_KEYS = ['siteContent', 'searchHistory'];

function appVersion(fallback) {
  try {
    const info = wx.getAccountInfoSync();
    const v = info && info.miniProgram && info.miniProgram.version;
    if (v) return v;
  } catch (e) { /* 开发工具下可能取不到 */ }
  return fallback;
}

Page({
  data: {
    version: '',
    cacheSize: '0 KB',
    agreed: false,
    consentText: '',
    cleared: false,
    clearing: false,
    s: {}
  },

  onLoad() {
    this.applySite();
    site.load().then(() => this.applySite()).catch(() => {});
  },

  onShow() {
    this.refreshVersion();
    this.refreshCache();
    this.refreshConsent();
  },

  applySite() {
    this.setData({ s: site.snapshot() });
    this.refreshVersion();
  },

  refreshVersion() {
    const fallback = site.get('mine.version') || 'v1.0.0';
    this.setData({ version: appVersion(fallback) });
  },

  refreshCache() {
    let size = '0 KB';
    try {
      const info = wx.getStorageInfoSync();
      const kb = Number(info && info.currentSize) || 0;
      size = kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb + ' KB';
    } catch (e) { /* 忽略 */ }
    this.setData({ cacheSize: size });
  },

  refreshConsent() {
    const ok = privacy.agreed();
    this.setData({
      agreed: ok,
      consentText: ok ? '已同意《用户服务协议》与《隐私政策》' : '尚未同意协议，仅可浏览商品'
    });
  },

  clearCache() {
    if (this.data.clearing) return;
    wx.showModal({
      title: '清理缓存',
      content: '将清除本地文案缓存与搜索历史，不会影响订单与隐私授权记录。',
      success: res => {
        if (!res.confirm) return;
        this.setData({ clearing: true });
        CACHE_KEYS.forEach(key => {
          try { wx.removeStorageSync(key); } catch (e) { /* 忽略 */ }
        });
        this.setData({ clearing: false, cleared: true });
        this.refreshCache();
        wx.showToast({ title: '已清理缓存', icon: 'success' });
        // 重新拉取服务端文案，避免清理后一直是旧缓存
        site.load(true).then(() => this.applySite()).catch(() => {});
      }
    });
  },

  viewAgreement() {
    wx.navigateTo({ url: '/pages/agreement/agreement' });
  },

  viewPrivacy() {
    wx.navigateTo({ url: '/pages/privacy/privacy' });
  },

  revokeConsent() {
    if (!this.data.agreed) {
      wx.showToast({ title: '当前还未同意隐私政策', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '撤回隐私授权',
      content: '撤回后需重新同意《用户服务协议》与《隐私政策》才能下单，是否继续？',
      success: res => {
        if (!res.confirm) return;
        privacy.reset();
        this.refreshConsent();
        wx.showToast({ title: '已撤回授权', icon: 'none' });
      }
    });
  },

  manageData() {
    wx.showModal({
      title: '清除本机个人数据',
      content: '将清除本机保存的收货信息缓存与隐私授权记录，服务端地址簿不受影响。',
      success: res => {
        if (!res.confirm) return;
        getApp().clearPersonalInfo();
        this.refreshConsent();
        wx.showToast({ title: '已清除', icon: 'success' });
      }
    });
  },

  callService() {
    service.call();
  },

  noop() {},

  about() {
    wx.showModal({
      title: site.get('mine.aboutTitle') || '关于五金商城',
      content: (site.get('mine.aboutText') || '') + '\n版本 ' + this.data.version,
      showCancel: false
    });
  },

  logout() {
    wx.showModal({
      title: '退出登录',
      content: '退出后将清除本机登录状态，下次进入需重新授权登录，是否继续？',
      success: res => {
        if (!res.confirm) return;
        wx.showLoading({ title: '退出中', mask: true });
        api.logout().then(() => {
          wx.hideLoading();
          wx.showToast({ title: '已退出登录', icon: 'success' });
        }).catch(() => {
          wx.hideLoading();
          wx.showToast({ title: '退出失败，请重试', icon: 'none' });
        });
      }
    });
  }
});
