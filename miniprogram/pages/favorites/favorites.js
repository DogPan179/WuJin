// 我的收藏：服务端 /api/favorites（下架商品 goods 为 null，展示为不可点击）
const api = require('../../utils/api');
const site = require('../../utils/site');

function money(n) { return Number(n || 0).toFixed(2); }

Page({
  data: {
    loading: true,
    list: [],
    s: {}
  },

  onLoad() {
    this.applySite();
    site.load().then(() => this.applySite()).catch(() => {});
  },

  onShow() {
    this.load();
  },

  applySite() {
    this.setData({ s: site.snapshot() });
  },

  load() {
    this.setData({ loading: true });
    api.listFavorites().then(list => {
      const rows = (list || []).map(f => {
        const g = f.goods;
        return {
          goodsId: f.goodsId,
          name: g ? g.name : '商品已下架',
          image: g && g.image ? g.image : '',
          em: (g && g.em) || '🧰',
          bg: (g && g.bg) || '#F5F6F8',
          priceText: g ? money(g.price) : '',
          at: f.at || '',
          off: !g
        };
      });
      this.setData({ loading: false, list: rows });
    }).catch(err => {
      this.setData({ loading: false, list: [] });
      wx.showToast({ title: err.message || '收藏加载失败', icon: 'none' });
    });
  },

  goGoods(e) {
    const { id, off } = e.currentTarget.dataset;
    if (off) {
      wx.showToast({ title: '商品已下架', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: '/pages/goods-detail/goods-detail?id=' + encodeURIComponent(id) });
  },

  unfav(e) {
    const id = e.currentTarget.dataset.id;
    wx.showModal({
      title: '取消收藏',
      content: '确定不再收藏该商品吗？',
      success: res => {
        if (!res.confirm) return;
        wx.showLoading({ title: '处理中', mask: true });
        api.removeFavorite(id).then(() => {
          wx.hideLoading();
          wx.showToast({ title: '已取消收藏', icon: 'none' });
          this.load();
        }).catch(err => {
          wx.hideLoading();
          wx.showToast({ title: err.message || '操作失败', icon: 'none' });
        });
      }
    });
  },

  goHome() {
    wx.switchTab({ url: '/pages/index/index' });
  },

  onPullDownRefresh() {
    this.load();
    wx.stopPullDownRefresh();
  }
});
