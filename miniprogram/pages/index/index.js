const api = require('../../utils/api');
const privacy = require('../../utils/privacy');
const site = require('../../utils/site');
const money = n => Number(n).toFixed(2);

function fmt(list) {
  return list.map(g => Object.assign({}, g, {
    priceText: money(g.price),
    oldText: g.old ? money(g.old) : ''
  }));
}

Page({
  data: { cats: [], hot: [], kw: '', showPrivacy: false, s: {} },

  onLoad() {
    this.applySite();
    site.load().then(() => this.applySite());
    api.getCategories().then(cats => this.setData({ cats }));
    api.getGoods({ hot: true }).then(list => this.setData({ hot: fmt(list) }));
  },

  // 应用商家后台配置的文案与图片
  applySite() {
    this.setData({ s: site.snapshot() });
  },

  onShow() {
    this.refreshBadge();
    // 首次进入或协议版本更新后，主动提示阅读《用户服务协议》《隐私政策》
    if (!privacy.agreed()) this.setData({ showPrivacy: true });
  },

  onPrivacyAgree() { this.setData({ showPrivacy: false }); },
  onPrivacyDisagree() {
    this.setData({ showPrivacy: false });
    wx.showToast({ title: '仅可浏览，下单需先同意协议', icon: 'none' });
  },

  refreshBadge() {
    const n = getApp().cartCount();
    if (n > 0) wx.setTabBarBadge({ index: 2, text: String(n), fail: () => {} });
    else wx.removeTabBarBadge({ index: 2, fail: () => {} });
  },

  onShareAppMessage() { return { title: site.get('home.shareTitle'), path: '/pages/index/index' }; },

  goSearch() { wx.navigateTo({ url: '/pages/search/search' }); },

  goCat(e) {
    wx.setStorageSync('gotoCat', e.currentTarget.dataset.key);
    wx.switchTab({ url: '/pages/category/category' });
  },

  goMore() { wx.switchTab({ url: '/pages/category/category' }); },

  goGoods(e) {
    wx.navigateTo({ url: '/pages/goods-detail/goods-detail?id=' + e.currentTarget.dataset.id });
  },

  quickAdd(e) {
    const g = e.currentTarget.dataset.item;
    if (g.stock <= 0) { wx.showToast({ title: '暂时缺货', icon: 'none' }); return; }
    const app = getApp();
    const it = app.globalData.cart.find(x => x.id === g.id);
    if (it) it.count += 1;
    else app.globalData.cart.push({
      id: g.id, name: g.name, price: g.price, count: 1, checked: true,
      em: g.em, bg: g.bg, image: g.image || '', stock: g.stock
    });
    app.saveCart();
    wx.showToast({ title: '已加入购物车', icon: 'success' });
    this.refreshBadge();
  }
});

