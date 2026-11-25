const api = require('../../utils/api');
const site = require('../../utils/site');
const successful = status => ['paid', 'shipped', 'done'].includes(status);

Page({
  data: {
    ok: false, id: '', total: '0.00', order: null, checking: true, confirming: false,
    awaiting: false, payMode: '', payModeKey: '', paying: false, s: {}
  },

  onLoad(opt) {
    this.applySite();
    site.load().then(() => this.applySite());
    // paid=1：刚从小程序收银台返回，微信支付回调可能稍晚到账，需要轮询确认
    this.setData({
      id: (opt && opt.id) || '',
      awaiting: !!(opt && opt.paid)
    });
    if (opt && opt.cancel) wx.showToast({ title: '已取消支付', icon: 'none' });
    this.refresh();
  },

  // 应用商家后台配置的文案与图片
  applySite() {
    const patch = { s: site.snapshot() };
    if (this.data.payModeKey) patch.payMode = this.noteFor(this.data.payModeKey);
    this.setData(patch);
  },

  noteFor(key) { return site.get('pay.' + key + 'Note'); },

  refresh() {
    const id = this.data.id;
    if (!id) { this.setData({ checking: false }); return Promise.resolve(); }
    this.setData({ checking: true });
    return Promise.all([api.getMyOrder(id), api.getPayMode()]).then(([order, mode]) => {
      const mock = order.mode === 'mock' || mode === 'mock';
      const payModeKey = mock ? 'mock' : (mode === 'real' ? 'real' : 'disabled');
      this.setData({ order, total: Number(order.total).toFixed(2), ok: successful(order.status),
        payModeKey, payMode: this.noteFor(payModeKey), checking: false });
      // 真实微信支付：等待服务端收到支付回调后再展示结果
      if (this.data.awaiting && payModeKey === 'real' && !successful(order.status)) return this.confirmPaid(id);
    }).catch(err => wx.showToast({ title: err.message || '订单查询失败', icon: 'none' }))
      .finally(() => this.setData({ checking: false }));
  },

  // 轮询订单直到微信支付回调到账（约 12 秒）
  confirmPaid(id) {
    this.setData({ confirming: true });
    return api.waitForPaid(id, 8, 1500).then(order => {
      this.setData({
        confirming: false, awaiting: false, order,
        total: Number(order.total).toFixed(2), ok: successful(order.status)
      });
      if (!successful(order.status)) {
        wx.showToast({ title: '尚未收到支付结果，可稍后刷新', icon: 'none' });
      }
    }).catch(err => {
      this.setData({ confirming: false, awaiting: false });
      wx.showToast({ title: (err && err.message) || '支付结果确认失败', icon: 'none' });
    });
  },

  // 手动刷新（未收到回调时的兜底）
  manualRefresh() {
    if (this.data.checking || this.data.confirming) return;
    this.setData({ awaiting: false });
    this.refresh();
  },

  retry() {
    const { order, paying } = this.data;
    if (!order || order.status !== 'pending' || paying) return;
    this.setData({ paying: true });
    let real = false;
    wx.showLoading({ title: '发起支付…', mask: true });
    api.payOrder(order, { beforePay: () => { wx.hideLoading(); real = true; } })
      .then(() => { wx.hideLoading(); this.setData({ awaiting: real }); return this.refresh(); })
      .catch(err => {
        wx.hideLoading();
        wx.showToast({ title: (err && err.message) || '支付未完成', icon: 'none' });
      })
      .finally(() => { this.setData({ paying: false }); wx.hideLoading(); });
  },

  goHome() { wx.switchTab({ url: '/pages/index/index' }); },
  goOrders() { wx.redirectTo({ url: '/pages/orders/orders' }); }
});
