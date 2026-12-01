const api = require('../../utils/api');
const site = require('../../utils/site');
const money = n => Number(n).toFixed(2);

Page({
  data: { items: [], total: '0.00', checkedCount: 0, all: false, manage: false, s: {} },

  onShow() {
    this.applySite();
    site.load().then(() => this.applySite());
    this.sync();
    this.refreshBadge();
    this.syncWithServer();
  },

  // 与服务端商品库对齐：剔除已下架/已删除的商品，并用最新价格与库存覆盖本地缓存
  syncWithServer() {
    return api.getGoods().then(list => {
      const map = new Map((list || []).map(g => [g.id, g]));
      const app = getApp();
      const cart = app.globalData.cart || [];
      let changed = false;
      const next = [];
      cart.forEach(it => {
        const g = map.get(it.id);
        if (!g) { changed = true; return; }
        // 有规格的商品：价格 / 库存跟着型号走，型号被删掉就把这行移除
        const specs = Array.isArray(g.specs) ? g.specs : [];
        const spec = it.specId ? specs.find(s => s.id === it.specId) : null;
        if (specs.length && !spec) { changed = true; return; }
        const src = spec || g;
        const price = Number(src.price);
        const stock = Number(src.stock) || 0;
        const specName = spec ? spec.name : '';
        const weight = src.weight === '' || src.weight == null ? '' : Number(src.weight);
        if (it.price !== price || it.stock !== stock || it.name !== g.name
          || String(it.specName || '') !== specName || it.weight !== weight) {
          next.push(Object.assign({}, it, {
            name: g.name, price, stock, em: g.em, bg: g.bg, image: g.image || '', specName, weight,
            count: Math.max(1, Math.min(it.count, Math.max(stock, 1)))
          }));
          changed = true;
          return;
        }
        next.push(it);
      });
      if (!changed) return;
      const removed = cart.length - next.length;
      app.globalData.cart = next;
      app.saveCart();
      this.sync();
      this.refreshBadge();
      wx.showToast({ title: removed > 0 ? removed + ' 件商品已下架，已从购物车移除' : '购物车商品已更新', icon: 'none', duration: 2500 });
    }).catch(() => {});
  },

  // 应用商家后台配置的文案与图片
  applySite() {
    this.setData({ s: site.snapshot() });
  },

  refreshBadge() {
    const n = getApp().cartCount();
    if (n > 0) wx.setTabBarBadge({ index: 2, text: String(n), fail: () => {} });
    else wx.removeTabBarBadge({ index: 2, fail: () => {} });
  },

  sync() {
    const app = getApp();
    app.saveCart();
    const cart = app.globalData.cart;
    // 同一商品的不同型号是两行，wx:key 用「商品 + 型号」
    const items = cart.map(i => Object.assign({}, i, {
      priceText: money(i.price),
      key: String(i.id) + '|' + String(i.specId || '')
    }));
    const checked = cart.filter(i => i.checked);
    const total = checked.reduce((s, i) => s + i.price * i.count, 0);
    this.setData({
      items,
      total: total.toFixed(2),
      checkedCount: checked.reduce((s, i) => s + i.count, 0),
      all: cart.length > 0 && cart.every(i => i.checked)
    });
  },

  toggleItem(e) {
    const it = getApp().globalData.cart[e.currentTarget.dataset.i];
    it.checked = !it.checked;
    this.sync();
  },

  toggleAll() {
    const cart = getApp().globalData.cart;
    const target = !cart.every(i => i.checked);
    cart.forEach(i => { i.checked = target; });
    this.sync();
  },

  add(e) {
    const it = getApp().globalData.cart[e.currentTarget.dataset.i];
    if (it.count >= it.stock) { wx.showToast({ title: '已达库存上限', icon: 'none' }); return; }
    it.count += 1;
    this.sync();
  },

  sub(e) {
    const it = getApp().globalData.cart[e.currentTarget.dataset.i];
    if (it.count > 1) { it.count -= 1; this.sync(); }
  },

  remove(e) {
    const i = e.currentTarget.dataset.i;
    wx.showModal({
      title: '移出购物车', content: site.get('cart.removeConfirm'),
      success: res => {
        if (res.confirm) {
          getApp().globalData.cart.splice(i, 1);
          this.sync();
          this.refreshBadge();
        }
      }
    });
  },

  toggleManage() { this.setData({ manage: !this.data.manage }); },

  settle() {
    if (!this.data.checkedCount) { wx.showToast({ title: '请先勾选商品', icon: 'none' }); return; }
    wx.setStorageSync('settle', { type: 'cart' });
    wx.navigateTo({ url: '/pages/checkout/checkout' });
  },

  goHome() { wx.switchTab({ url: '/pages/index/index' }); },

  onShareAppMessage() { return { title: site.get('home.shareTitle'), path: '/pages/index/index' }; }
});

