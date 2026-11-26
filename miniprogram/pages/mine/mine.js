const api = require('../../utils/api');
const privacy = require('../../utils/privacy');
const site = require('../../utils/site');
const service = require('../../utils/service');

Page({
  data: {
    entries: [
      { k: 'pending', t: '待付款', em: '💳', n: 0 },
      { k: 'paid', t: '待发货', em: '📦', n: 0 },
      { k: 'shipped', t: '待收货', em: '🚚', n: 0 },
      { k: 'done', t: '已完成', em: '✅', n: 0 }
    ],
    consentText: '',
    couponText: '',
    afterSaleText: '',
    servicePhone: '',
    showPrivacy: false,
    s: {}
  },

  onShow() {
    this.applySite();
    site.load().then(() => this.applySite()).catch(() => {});
    this.refreshConsent();
    const n = getApp().cartCount();
    if (n > 0) wx.setTabBarBadge({ index: 2, text: String(n), fail: () => {} });
    else wx.removeTabBarBadge({ index: 2, fail: () => {} });

    api.getOrders().then(list => {
      const c = { pending: 0, paid: 0, shipped: 0, done: 0 };
      list.forEach(o => { if (c[o.status] !== undefined) c[o.status] += 1; });
      const entries = this.data.entries.map(e => Object.assign({}, e, { n: c[e.k] }));
      this.setData({ entries });
    }).catch(() => {});

    this.refreshCoupons();
    this.refreshAfterSales();
  },

  // 售后入口展示进行中的售后单数
  refreshAfterSales() {
    api.listAfterSales().then(list => {
      const open = (list || []).filter(r => ['applied', 'returning', 'received', 'processing'].includes(r.state)).length;
      this.setData({ afterSaleText: open > 0 ? (open > 99 ? '99+' : open) + ' 个处理中' : '' });
    }).catch(() => {});
  },

  // 优惠券入口展示服务端真实可用张数
  refreshCoupons() {
    api.listMyCoupons('unused').then(list => {
      const n = (list || []).length;
      this.setData({ couponText: n > 0 ? (n > 99 ? '99+' : n) + ' 张可用' : site.get('mine.couponTip') });
    }).catch(() => {
      this.setData({ couponText: site.get('mine.couponTip') });
    });
  },

  // 应用商家后台配置的文案与图片
  applySite() {
    const entries = this.data.entries.map(e => Object.assign({}, e, { t: site.get('status.' + e.k) || e.t }));
    this.setData({
      s: site.snapshot(),
      entries,
      servicePhone: service.phone(),
      couponText: this.data.couponText || site.get('mine.couponTip')
    });
  },

  refreshConsent() {
    this.setData({
      consentText: privacy.agreed()
        ? '已同意《用户服务协议》与《隐私政策》'
        : '尚未同意协议，仅可浏览商品'
    });
  },

  goOrders(e) {
    wx.navigateTo({ url: '/pages/orders/orders?tab=' + e.currentTarget.dataset.k });
  },

  afterSales() {
    wx.navigateTo({ url: '/pages/after-sales/after-sales' });
  },

  favorite() {
    wx.navigateTo({ url: '/pages/favorites/favorites' });
  },

  addr() {
    if (!privacy.agreed()) {
      this.setData({ showPrivacy: true });
      return;
    }
    wx.navigateTo({ url: '/pages/address-edit/address-edit?pick=1' });
  },

  coupon() {
    wx.navigateTo({ url: '/pages/coupons/coupons' });
  },

  // 客服只保留电话入口，号码由商家后台「客服」分组配置（shop.servicePhone）
  callService() {
    service.call();
  },

  about() {
    wx.showModal({
      title: site.get('mine.aboutTitle'),
      content: site.get('mine.aboutText') + '\n' + site.get('mine.version'),
      showCancel: false
    });
  },

  settings() {
    wx.navigateTo({ url: '/pages/settings/settings' });
  },

  /* ---- 合规：协议与个人信息管理 ---- */
  onPrivacyAgree() {
    this.setData({ showPrivacy: false });
    this.refreshConsent();
    wx.navigateTo({ url: '/pages/address-edit/address-edit?pick=1' });
  },
  onPrivacyDisagree() {
    this.setData({ showPrivacy: false });
    wx.showToast({ title: '未同意协议，暂不能添加收货地址', icon: 'none' });
  },

  agreement() { wx.navigateTo({ url: '/pages/agreement/agreement' }); },
  privacyDoc() { wx.navigateTo({ url: '/pages/privacy/privacy' }); },

  personalData() {
    const state = privacy.agreed() ? '当前状态：已同意《用户服务协议》与《隐私政策》。' : '当前状态：尚未同意《用户服务协议》与《隐私政策》，仅可浏览商品。';
    wx.showModal({
      title: '个人信息管理',
      content: state + '\n可查看、更正或删除本机保存的收货地址，也可以清除授权记录（撤回同意）。清除后下单需重新填写并再次同意。',
      confirmText: '清除本机信息',
      cancelText: '关闭',
      success: res => {
        if (!res.confirm) return;
        getApp().clearPersonalInfo();
        this.refreshConsent();
        wx.showToast({ title: '已清除本机信息', icon: 'success' });
      }
    });
  },

  noop() {}
});
