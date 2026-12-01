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
  data: { kw: '', lastKw: '', results: [], hot: [], history: [], searched: false, countText: '', s: {}, failed: false, failText: '', searching: false },

  onLoad(opt) {
    this.applySite();
    site.load().then(() => this.applySite());
    // 热搜只是辅助信息，加载失败时静默跳过，不影响搜索本身
    api.getGoods({}).then(list => {
      const hot = list.slice().sort((a, b) => b.sales - a.sales).slice(0, 5);
      this.setData({ hot });
    }).catch(() => {});
    const history = wx.getStorageSync('searchHistory') || [];
    this.setData({ history });
    if (opt && opt.kw) this.doSearch(opt.kw);
  },

  // 应用商家后台配置的文案与图片
  applySite() {
    this.setData({ s: site.snapshot(), countText: this.countText() });
  },

  countText() {
    if (!this.data.searched) return '';
    return site.get('search.countText').replace('{kw}', this.data.lastKw).replace('{n}', String(this.data.results.length));
  },

  onInput(e) { this.setData({ kw: e.detail.value }); },
  clearKw() { this.setData({ kw: '', searched: false, results: [], countText: '' }); },
  onConfirm() { this.doSearch(this.data.kw); },
  tapWord(e) { const w = e.currentTarget.dataset.w; this.setData({ kw: w }); this.doSearch(w); },

  doSearch(kw) {
    kw = String(kw || '').trim();
    if (!kw) { this.setData({ searched: false, results: [], countText: '' }); return; }
    let history = (wx.getStorageSync('searchHistory') || []).filter(x => x !== kw);
    history.unshift(kw);
    history = history.slice(0, 8);
    wx.setStorageSync('searchHistory', history);
    this.setData({ searching: true, failed: false, searched: true, lastKw: kw, history });
    return api.getGoods({ kw }).then(list => {
      const results = fmt(list);
      this.setData({
        results, searching: false,
        countText: site.get('search.countText').replace('{kw}', kw).replace('{n}', String(results.length))
      });
    }).catch(err => {
      // 搜索失败时不要把「网络没通」显示成「没有找到相关商品」
      this.setData({
        searching: false, results: [], countText: '',
        failed: true,
        failText: api.isNetworkError(err) ? '网络未连接，请检查网络后重试' : ((err && err.message) || '搜索失败')
      });
    });
  },

  retrySearch() { if (this.data.lastKw) this.doSearch(this.data.lastKw); },

  clearHistory() {
    wx.removeStorageSync('searchHistory');
    this.setData({ history: [] });
    wx.showToast({ title: '已清空', icon: 'none' });
  },

  quickAdd(e) {
    const g = e.currentTarget.dataset.item;
    // 有规格的商品必须到详情页选型号，列表里的「加购」只在单规格时可用
    if (g.specs && g.specs.length) { wx.navigateTo({ url: '/pages/goods-detail/goods-detail?id=' + g.id }); return; }
    if (g.stock <= 0) { wx.showToast({ title: '暂时缺货', icon: 'none' }); return; }
    const app = getApp();
    const it = app.globalData.cart.find(x => x.id === g.id);
    if (it) it.count += 1;
    else app.globalData.cart.push({
      id: g.id, name: g.name, price: g.price, count: 1, checked: true,
      em: g.em, bg: g.bg, image: g.image || '', stock: g.stock,
      weight: g.weight === '' || g.weight == null ? '' : Number(g.weight)
    });
    app.saveCart();
    wx.showToast({ title: '已加入购物车', icon: 'success' });
  },

  goGoods(e) {
    wx.navigateTo({ url: '/pages/goods-detail/goods-detail?id=' + e.currentTarget.dataset.id });
  }
});

