const api = require('../../utils/api');
const site = require('../../utils/site');
const money = n => Number(n).toFixed(2);

function fmt(list) {
  return list.map(g => Object.assign({}, g, {
    priceText: money(g.price),
    oldText: g.old ? money(g.old) : ''
  }));
}

Page({
  data: {
    cats: [], activeKey: '', activeName: '', activeIcon: '', activeBg: '#FFF1E6',
    goods: [], all: [], chips: ['全部'], activeChip: '全部', s: {},
    loading: false, failed: false, failText: ''
  },

  onLoad() {
    this.applySite();
    site.load().then(() => this.applySite());
    this.loadCats();
  },

  // 分类列表：断网或超时时整屏提示并可重试（原实现失败后页面全空，无任何反馈）
  loadCats() {
    this.setData({ failed: false });
    return api.getCategories().then(cats => {
      this.setData({ cats });
      const goto = wx.getStorageSync('gotoCat');
      wx.removeStorageSync('gotoCat');
      const key = (goto && cats.some(c => c.key === goto)) ? goto : (cats[0] && cats[0].key);
      if (key) return this.loadCat(key);
    }).catch(err => {
      this.setData({
        failed: true,
        failText: api.isNetworkError(err) ? '网络未连接，请检查网络后重试' : ((err && err.message) || '加载失败')
      });
    });
  },

  retryLoad() { this.loadCats(); },

  onShow() {
    const n = getApp().cartCount();
    if (n > 0) wx.setTabBarBadge({ index: 2, text: String(n), fail: () => {} });
    else wx.removeTabBarBadge({ index: 2, fail: () => {} });
  },

  // 应用商家后台配置的文案与图片
  applySite() {
    this.setData({ s: site.snapshot() });
  },

  pickCat(e) { this.loadCat(e.currentTarget.dataset.key); },

  loadCat(key) {
    const c = this.data.cats.find(x => x.key === key) || {};
    this.setData({
      activeKey: key, activeName: c.name || '', activeIcon: c.icon || '📦',
      activeBg: c.bg || '#FFF1E6', activeChip: '全部', chips: ['全部'],
      goods: [], all: [], loading: true, failed: false
    });
    return api.getGoods({ cat: key }).then(list => {
      const goods = fmt(list);
      const tags = [];
      goods.forEach(g => (g.tags || []).forEach(t => { if (tags.indexOf(t) < 0) tags.push(t); }));
      this.setData({ all: goods, goods, chips: ['全部'].concat(tags), loading: false });
    }).catch(err => {
      // 切换分类时保持左栏可点，右栏给出重试，而不是停在空白
      this.setData({
        loading: false,
        failed: true,
        failText: api.isNetworkError(err) ? '网络未连接，请检查网络后重试' : ((err && err.message) || '加载失败')
      });
    });
  },

  retryCat() { if (this.data.activeKey) this.loadCat(this.data.activeKey); },

  pickChip(e) {
    const t = e.currentTarget.dataset.t;
    this.setData({
      activeChip: t,
      goods: t === '全部' ? this.data.all : this.data.all.filter(g => (g.tags || []).indexOf(t) >= 0)
    });
  },

  goGoods(e) {
    wx.navigateTo({ url: '/pages/goods-detail/goods-detail?id=' + e.currentTarget.dataset.id });
  }
});

