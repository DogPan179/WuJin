const api = require('../../utils/api');
const after = require('../../utils/aftersale');
const money = n => Number(n || 0).toFixed(2);

Page({
  data: {
    groups: after.GROUPS,
    group: 'all',
    loading: true,
    error: '',
    list: [],
    shown: []
  },

  onLoad(opt) {
    if (opt && opt.group) this.setData({ group: opt.group });
  },

  onShow() {
    this.load();
  },

  load() {
    this.setData({ loading: true, error: '' });
    api.listAfterSales().then(rows => {
      const list = (rows || []).map(r => Object.assign({}, r, {
        stateText: r.stateText || after.stateText(r.state),
        amountText: money(r.amount),
        tone: after.tone(r.state),
        canReturn: r.returnNeeded && r.state === 'returning',
        canCancel: after.canCancel(r.state)
      }));
      this.setData({ loading: false, list }, () => this.applyFilter());
    }).catch(err => {
      this.setData({ loading: false, error: err.message || '加载售后记录失败' });
    });
  },

  applyFilter() {
    const group = this.data.group;
    this.setData({ shown: this.data.list.filter(r => after.matchGroup(group, r.state)) });
  },

  pickGroup(e) {
    this.setData({ group: e.currentTarget.dataset.k }, () => this.applyFilter());
  },

  openOrder(e) {
    wx.navigateTo({ url: '/pages/order-detail/order-detail?id=' + e.currentTarget.dataset.id });
  },

  returnBack(e) {
    const id = e.currentTarget.dataset.id;
    after.askReturnInfo(info => {
      wx.showLoading({ title: '提交中', mask: true });
      api.afterSaleAction(id, 'return', info).then(() => {
        wx.hideLoading();
        wx.showToast({ title: '已提交寄回信息', icon: 'success' });
        this.load();
      }).catch(err => {
        wx.hideLoading();
        wx.showToast({ title: err.message || '提交失败', icon: 'none' });
      });
    });
  },

  cancel(e) {
    const id = e.currentTarget.dataset.id;
    wx.showModal({
      title: '取消售后申请',
      content: '取消后订单会恢复到申请前的状态，确定取消吗？',
      success: res => {
        if (!res.confirm) return;
        api.afterSaleAction(id, 'cancel').then(() => {
          wx.showToast({ title: '已取消申请', icon: 'success' });
          this.load();
        }).catch(err => {
          wx.showToast({ title: err.message || '取消失败', icon: 'none' });
        });
      }
    });
  },

  goShopping() {
    wx.switchTab({ url: '/pages/index/index' });
  }
});
