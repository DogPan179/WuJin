const api = require('../../utils/api');
const site = require('../../utils/site');
const money = n => Number(n || 0).toFixed(2);

const TABS = [
  { k: 'all', t: '全部' },
  { k: 'pending', t: '待付款' },
  { k: 'paid', t: '待发货' },
  { k: 'shipped', t: '待收货' },
  { k: 'done', t: '已完成' },
  { k: 'refunding', t: '退款中' },
  { k: 'refunded', t: '已退款' }
];

const REMIND_TIP = '已提醒过，请稍后再试';

Page({
  data: {
    tabs: TABS, tab: 'all', tabText: '', orders: [], shown: [],
    emptyText: '', loading: true, s: {}
  },

  onLoad(opt) {
    // 兼容「订单中心/账单」直接带商品订单号进入（path 里 ${商品订单号} 已被替换）：直接去找详情页，
    // 新版本上线前，过渡期登记 pages/orders/orders?out_trade_no=${商品订单号} 也能正确落地。
    const orderId = (opt && (opt.out_trade_no || opt.orderId || opt.order_no)) || '';
    if (orderId) {
      wx.redirectTo({ url: '/pages/order-detail/order-detail?id=' + encodeURIComponent(orderId) });
      return;
    }
    this.applySite();
    site.load().then(() => this.applySite()).catch(() => {});
    if (opt && opt.tab && TABS.some(x => x.k === opt.tab)) this.setData({ tab: opt.tab });
  },
  onShow() { this.load(); },

  onPullDownRefresh() {
    this.load();
    wx.stopPullDownRefresh();
  },

  // 应用商家后台配置的文案与图片（含状态与标签文字）
  applySite() {
    const tabs = TABS.map(t => ({
      k: t.k,
      t: t.k === 'all' ? site.get('orders.tabAll') : site.get('status.' + t.k)
    }));
    this.setData({ s: site.snapshot(), tabs }, () => {
      // 文案请求可能比订单请求更晚返回：必须用回调执行时的最新数据重算，
      // 否则会把刚加载好的订单列表覆盖成创建这一刻的空数组（首屏「暂无订单」）。
      const orders = (this.data.orders || []).map(o => Object.assign({}, o, {
        statusText: site.get('status.' + o.status) || api.STATUS_TEXT[o.status] || o.status
      }));
      this.filter(this.data.tab, orders);
    });
  },

  load(retried) {
    this.setData({ loading: true });
    api.getOrders().then(list => {
      const orders = list.map(o => {
        const discount = Number(o.discount) || 0;
        const rf = o.refund;
        return Object.assign({}, o, {
          totalText: money(o.total),
          discountText: discount > 0 ? money(discount) : '',
          statusText: site.get('status.' + o.status) || api.STATUS_TEXT[o.status] || o.status,
          count: (o.items || []).reduce((s, i) => s + i.count, 0),
          items: (o.items || []).map(i => Object.assign({}, i, {
            priceText: money(i.price),
            key: String(i.id) + '|' + String(i.specId || '')
          })),
          reviewed: o.reviewed === true,
          shippingNo: (o.shipping && o.shipping.no) || '',
          refundable: (o.afterSaleOpen === true || o.refundable === true)
            && (!rf || rf.state === 'rejected' || rf.state === 'failed' || rf.state === 'cancelled'),
          refundText: rf ? (rf.typeText || '仅退款') + '·' + (rf.stateText || api.AFTER_SALE_STATE_TEXT[rf.state] || '处理中') : ''
        });
      });
      this.setData({ loading: false });
      this.filter(this.data.tab, orders);
    }).catch(err => {
      // 首次进入（例如刚从支付结果页回来）偶发登录态/网络抖动：自动重试一次再提示
      if (!retried) {
        setTimeout(() => this.load(true), 600);
        return;
      }
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '订单加载失败', icon: 'none' });
    });
  },

  switchTab(e) { this.filter(e.currentTarget.dataset.k, this.data.orders); },

  filter(tab, orders) {
    const shown = tab === 'all' ? orders : orders.filter(o => o.status === tab);
    const t = this.data.tabs.find(x => x.k === tab) || TABS.find(x => x.k === tab);
    const tabText = t ? t.t : '';
    this.setData({
      tab, tabText, orders, shown,
      emptyText: String(site.get('orders.emptyText') || '暂无{tab}订单').replace('{tab}', tabText)
    });
  },

  pay(e) {
    const order = e.currentTarget.dataset.o;
    wx.showLoading({ title: '发起支付…', mask: true });
    api.payOrder(order).then(() => {
      wx.hideLoading();
      wx.navigateTo({ url: '/pages/pay-result/pay-result?id=' + encodeURIComponent(order.id) });
    }).catch(err => { wx.hideLoading(); wx.showToast({ title: err.message || '支付未完成', icon: 'none' }); });
  },

  cancel(e) {
    const order = e.currentTarget.dataset.o;
    wx.showModal({
      title: '取消订单', content: '确定取消该订单吗？取消后使用的优惠券会退回。',
      success: res => {
        if (!res.confirm) return;
        api.cancelOrder(order.id).then(() => { wx.showToast({ title: '已取消', icon: 'none' }); this.load(); })
          .catch(err => wx.showToast({ title: err.message || '取消失败', icon: 'none' }));
      }
    });
  },

  confirm(e) {
    const order = e.currentTarget.dataset.o;
    api.confirmOrder(order.id).then(() => { wx.showToast({ title: '已确认收货', icon: 'success' }); this.load(); })
      .catch(err => wx.showToast({ title: err.message || '操作失败', icon: 'none' }));
  },

  // 提醒发货：服务端限制 10 分钟内不可重复提醒（429）
  remind(e) {
    const order = e.currentTarget.dataset.o;
    wx.showLoading({ title: '发送中', mask: true });
    api.remindShip(order.id).then(() => {
      wx.hideLoading();
      wx.showToast({ title: '已提醒商家发货', icon: 'none' });
      this.load();
    }).catch(err => {
      wx.hideLoading();
      const title = err.statusCode === 429 ? REMIND_TIP : (err.message || '提醒失败');
      wx.showToast({ title, icon: 'none' });
    });
  },

  // 查看物流：仅待收货/已完成订单
  logistics(e) {
    const order = e.currentTarget.dataset.o;
    if (order.status !== 'shipped' && order.status !== 'done') {
      wx.showToast({ title: '订单还未发货', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: '/pages/logistics/logistics?id=' + encodeURIComponent(order.id) });
  },

  // 写评价：仅已完成且未评价的订单
  review(e) {
    const order = e.currentTarget.dataset.o;
    if (order.status !== 'done') {
      wx.showToast({ title: '订单完成后才能评价', icon: 'none' });
      return;
    }
    if (order.reviewed) {
      wx.showToast({ title: '该订单已评价', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: '/pages/review-edit/review-edit?id=' + encodeURIComponent(order.id) });
  },

  again(e) {
    const order = e.currentTarget.dataset.o;
    const first = (order.items || [])[0];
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

  // 申请售后：仅待发货/待收货/确认收货 7 天内的订单（refundable/afterSaleOpen 由服务端给出）
  refund(e) {
    const order = e.currentTarget.dataset.o;
    if (!order || order.refundable !== true) {
      wx.showToast({ title: '该订单当前不可申请售后', icon: 'none' });
      return;
    }
    const type = (e.currentTarget.dataset && e.currentTarget.dataset.type) || '';
    const q = '?id=' + encodeURIComponent(order.id) + (type ? '&type=' + encodeURIComponent(type) : '');
    wx.navigateTo({ url: '/pages/refund-apply/refund-apply' + q });
  },

  // 售后记录：所有申请过的售后单汇总
  afterSales() { wx.navigateTo({ url: '/pages/after-sales/after-sales' }); },

  openDetail(e) {
    wx.navigateTo({ url: '/pages/order-detail/order-detail?id=' + encodeURIComponent(e.currentTarget.dataset.id) });
  },

  goHome() { wx.switchTab({ url: '/pages/index/index' }); },

  noop() {}
});
