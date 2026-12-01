const api = require('../../utils/api');
const site = require('../../utils/site');
const after = require('../../utils/aftersale');
const money = n => Number(n || 0).toFixed(2);

// 微信订单中心/账单跳过来时参数可能已被编码，安全解码
function decode(v) {
  if (typeof v !== 'string' || !v) return '';
  try { return decodeURIComponent(v); } catch (e) { return v; }
}

const HINTS = {
  pending: '请尽快完成支付，超时订单会自动关闭',
  paid: '商家将在 48 小时内发货',
  shipped: '商品已发出，请注意查收',
  done: '订单已完成，感谢你的支持',
  refunding: '售后申请已提交，商家会尽快处理，可在下方查看进度',
  refunded: '售后已完成，款项将按原支付方式退回',
  closed: '订单已取消'
};

// 售后单状态（服务端 refund.state，与 api.AFTER_SALE_STATE_TEXT 同口径）
const REFUND_STATE_TEXT = api.AFTER_SALE_STATE_TEXT;

// 订单详情页：同时作为微信「订单管理-订单信息」登记的「小程序商品订单详情 path」落地页，
// 录入值形如 pages/order-detail/order-detail?out_trade_no=${商品订单号}，
// 微信会把 ${商品订单号} 替换成支付预下单时的 out_trade_no（即本站订单号）。
Page({
  data: { id: '', loading: true, error: '', order: null, statusHint: '', s: {} },

  onLoad(opt) {
    this.applySite();
    site.load().then(() => this.applySite()).catch(() => {});
    const o = opt || {};
    const id = decode(o.out_trade_no || o.id || o.orderId || o.order_no || '');
    this.setData({ id });
    if (id) this.load();
    else this.setData({ loading: false, error: '缺少订单号，无法查看订单' });
  },

  onPullDownRefresh() {
    this.load();
    wx.stopPullDownRefresh();
  },

  // 应用商家后台配置的文案与图片（含订单状态文字）
  applySite() {
    this.setData({ s: site.snapshot() }, () => {
      if (this.raw) this.render(this.raw);
    });
  },

  load(retried) {
    if (!this.data.id) return;
    this.setData({ loading: true, error: '' });
    api.getMyOrder(this.data.id).then(o => { this.raw = o; this.render(o); }).catch(err => {
      // 首次进入（例如刚从支付接口返回）偶发登录态抖动：自动重试一次再报错
      if (!retried) {
        setTimeout(() => this.load(true), 600);
        return;
      }
      const notFound = err && (err.statusCode === 404 || /不存在/.test(err.message || ''));
      this.setData({ loading: false, error: notFound ? '订单不存在或无权查看' : (err.message || '订单加载失败') });
    });
  },

  render(o) {
    const items = (o.items || []).map(i => Object.assign({}, i, {
      priceText: money(i.price),
      subText: money(Number(i.price) * Number(i.count || 0)),
      key: String(i.id) + '|' + String(i.specId || '')
    }));
    const fee = Number(o.fee) || 0;
    const discount = Number(o.discount) || 0;
    const rf = o.refund && typeof o.refund === 'object' ? Object.assign({}, o.refund, {
      typeText: o.refund.typeText || '仅退款',
      returnNeeded: o.refund.returnNeeded === true,
      stateText: REFUND_STATE_TEXT[o.refund.state] || o.refund.stateText || '处理中',
      tone: after.tone(o.refund.state),
      amountText: money(o.refund.amount),
      channelText: o.refund.channel === 'offline' ? '商家线下退款' : '微信原路退回',
      images: (o.refund.images || []).map(api.imageUrl),
      canReturn: o.refund.returnNeeded === true && o.refund.state === 'returning',
      canCancel: after.canCancel(o.refund.state)
    }) : null;
    this.setData({
      loading: false,
      error: '',
      statusHint: o.status === 'paid' && o.delivery === 'pickup'
        ? '商家备货完成后可到店提货，拿到商品后点「确认提货」'
        : (HINTS[o.status] || ''),
      order: Object.assign({}, o, {
        items,
        count: items.reduce((s, i) => s + Number(i.count || 0), 0),
        goodsText: money(items.reduce((s, i) => s + Number(i.price) * Number(i.count || 0), 0)),
        totalText: money(o.total),
        feeText: fee > 0 ? money(fee) : '',
        discountText: discount > 0 ? money(discount) : '',
        statusText: site.get('status.' + o.status) || api.STATUS_TEXT[o.status] || o.status,
        shippingNo: (o.shipping && o.shipping.no) || '',
        pickup: o.delivery === 'pickup',
        deliveryText: o.delivery === 'pickup' ? '到店自提（免运费）' : '快递配送',
        refund: rf,
        refundable: (o.afterSaleOpen === true || o.refundable === true)
          && (!rf || rf.state === 'rejected' || rf.state === 'failed' || rf.state === 'cancelled' || rf.state === 'abnormal')
      })
    });
  },

  /* wxml 里不能直接绑定 load：load 的第一个参数会被当成 retried 事件对象 */
  refresh() { this.load(); },

  /* 申请售后：跳转至申请页，由用户选类型、填原因并上传图片 */
  refund(e) {
    const id = this.data.id;
    if (!id) return;
    const o = this.data.order;
    if (o && (o.status === 'refunding' || o.status === 'refunded')) {
      wx.showToast({ title: '该订单已在售后流程中', icon: 'none' });
      return;
    }
    const type = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.type) || '';
    const q = '?id=' + encodeURIComponent(id) + (type ? '&type=' + encodeURIComponent(type) : '');
    wx.navigateTo({ url: '/pages/refund-apply/refund-apply' + q });
  },

  previewRefundImage(e) {
    const src = e.currentTarget.dataset.src;
    wx.previewImage({ current: src, urls: this.data.order.refund.images });
  },

  /* 退货/换货：把商品寄回后填写快递公司与单号 */
  returnBack() {
    after.askReturnInfo(info => {
      wx.showLoading({ title: '提交中', mask: true });
      api.afterSaleAction(this.data.id, 'return', info).then(() => {
        wx.hideLoading();
        wx.showToast({ title: '已提交寄回信息', icon: 'success' });
        this.load();
      }).catch(err => {
        wx.hideLoading();
        wx.showToast({ title: (err && err.message) || '提交失败', icon: 'none' });
      });
    });
  },

  /* 取消售后申请：订单回到申请前状态 */
  cancelAfterSale() {
    wx.showModal({
      title: '取消售后申请',
      content: '取消后订单会恢复到申请前的状态，确定取消吗？',
      success: res => {
        if (!res.confirm) return;
        api.afterSaleAction(this.data.id, 'cancel').then(() => {
          wx.showToast({ title: '已取消申请', icon: 'success' });
          this.load();
        }).catch(err => wx.showToast({ title: (err && err.message) || '取消失败', icon: 'none' }));
      }
    });
  },

  pay() {
    const id = this.data.id;
    wx.showLoading({ title: '发起支付…', mask: true });
    api.payOrder({ id }).then(() => {
      wx.hideLoading();
      wx.navigateTo({ url: '/pages/pay-result/pay-result?id=' + encodeURIComponent(id) });
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: (err && err.message) || '支付未完成', icon: 'none' });
    });
  },

  cancel() {
    wx.showModal({
      title: '取消订单', content: '确定取消该订单吗？取消后使用的优惠券会退回。',
      success: res => {
        if (!res.confirm) return;
        api.cancelOrder(this.data.id).then(() => {
          wx.showToast({ title: '已取消', icon: 'none' });
          this.load();
        }).catch(err => wx.showToast({ title: (err && err.message) || '取消失败', icon: 'none' }));
      }
    });
  },

  confirm() {
    const pickup = this.data.order && this.data.order.pickup;
    api.confirmOrder(this.data.id).then(() => {
      wx.showToast({ title: pickup ? '已确认提货' : '已确认收货', icon: 'success' });
      this.load();
    }).catch(err => wx.showToast({ title: (err && err.message) || '操作失败', icon: 'none' }));
  },

  remind() {
    wx.showLoading({ title: '发送中', mask: true });
    api.remindShip(this.data.id).then(() => {
      wx.hideLoading();
      wx.showToast({ title: '已提醒商家发货', icon: 'none' });
      this.load();
    }).catch(err => {
      wx.hideLoading();
      const title = err && err.statusCode === 429 ? '已提醒过，请稍后再试' : ((err && err.message) || '提醒失败');
      wx.showToast({ title, icon: 'none' });
    });
  },

  logistics() {
    const o = this.data.order;
    if (!o || (o.status !== 'shipped' && o.status !== 'done')) {
      wx.showToast({ title: '订单还未发货', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: '/pages/logistics/logistics?id=' + encodeURIComponent(this.data.id) });
  },

  review() {
    const o = this.data.order;
    if (!o) return;
    if (o.status !== 'done') { wx.showToast({ title: '订单完成后才能评价', icon: 'none' }); return; }
    if (o.reviewed) { wx.showToast({ title: '该订单已评价', icon: 'none' }); return; }
    wx.navigateTo({ url: '/pages/review-edit/review-edit?id=' + encodeURIComponent(this.data.id) });
  },

  again() {
    const first = ((this.data.order && this.data.order.items) || [])[0];
    if (!first) return;
    api.getGoodsById(first.id).then(g => {
      // 有规格的商品没法直接再来一单（原单选的是哪个型号要重新选），跳详情页
      if (g.specs && g.specs.length) { wx.navigateTo({ url: '/pages/goods-detail/goods-detail?id=' + g.id }); return; }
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
      setTimeout(() => wx.switchTab({ url: '/pages/cart/cart' }), 700);
    }).catch(() => wx.showToast({ title: '商品已下架', icon: 'none' }));
  },

  copyId() {
    wx.setClipboardData({ data: this.data.id, success: () => wx.showToast({ title: '订单号已复制', icon: 'none' }) });
  },

  goOrders() { wx.redirectTo({ url: '/pages/orders/orders' }); },

  goHome() { wx.switchTab({ url: '/pages/index/index' }); },

  noop() {}
});
