// 物流详情：GET /api/orders/:id/logistics（未发货时服务端返回 404）
const api = require('../../utils/api');
const site = require('../../utils/site');

Page({
  data: {
    id: '',
    loading: true,
    fail: '',
    notShipped: false,
    info: null,
    traces: [],
    order: null,
    s: {}
  },

  onLoad(opt) {
    this.setData({ id: (opt && opt.id) || '' });
    this.applySite();
    site.load().then(() => this.applySite()).catch(() => {});
    this.loadOrder();
    this.load();
  },

  onPullDownRefresh() {
    this.load();
    wx.stopPullDownRefresh();
  },

  applySite() {
    this.setData({ s: site.snapshot() });
  },

  loadOrder() {
    const id = this.data.id;
    if (!id) return;
    api.getMyOrder(id).then(order => {
      this.setData({ order });
    }).catch(() => {});
  },

  load() {
    const id = this.data.id;
    if (!id) {
      this.setData({ loading: false, fail: '缺少订单号' });
      return;
    }
    this.setData({ loading: true, fail: '', notShipped: false });
    api.getLogistics(id).then(info => {
      const traces = (info.traces || []).map((t, i) => ({
        key: i,
        time: t.time || '',
        text: t.text || '',
        on: i === 0
      }));
      const empty = !info.company && !info.no && !traces.length;
      this.setData({
        loading: false,
        info: { company: info.company || '', no: info.no || '', updatedAt: info.updatedAt || '' },
        traces,
        notShipped: empty
      });
    }).catch(err => {
      if (err.statusCode === 404) {
        this.setData({ loading: false, notShipped: true, info: null, traces: [] });
        return;
      }
      this.setData({ loading: false, fail: err.message || '物流信息加载失败' });
    });
  },

  copyNo() {
    const no = this.data.info && this.data.info.no;
    if (!no) {
      wx.showToast({ title: '暂无运单号', icon: 'none' });
      return;
    }
    wx.setClipboardData({
      data: no,
      success: () => wx.showToast({ title: '运单号已复制', icon: 'none' })
    });
  },

  copyOrderNo() {
    const id = this.data.id;
    if (!id) return;
    wx.setClipboardData({
      data: id,
      success: () => wx.showToast({ title: '订单号已复制', icon: 'none' })
    });
  },

  goOrders() {
    wx.redirectTo({ url: '/pages/orders/orders?tab=shipped' });
  },

  goHome() {
    wx.switchTab({ url: '/pages/index/index' });
  }
});
