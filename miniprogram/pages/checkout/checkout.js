const api = require('../../utils/api');
const privacy = require('../../utils/privacy');
const site = require('../../utils/site');
const money = n => Number(n || 0).toFixed(2);

// 运费以服务端为准：这里按「站点默认运费 / 商品自定义运费 + 包邮门槛」预估，下单后立即用服务端返回的金额覆盖
const shipCents = n => {
  const v = Math.round(Number(n) * 100);
  return Number.isFinite(v) && v >= 0 ? Math.min(v, 1000000) : 0;
};
const siteCents = (key, fallback) => {
  const raw = site.get(key);
  return /^\d+(?:\.\d{1,2})?$/.test(String(raw)) ? shipCents(raw) : fallback;
};

Page({
  data: {
    addr: null, items: [], count: 0,
    subText: '0.00', fee: 0, feeText: '0.00', freeShip: false,
    discount: 0, discountText: '0.00', total: '0.00',
    coupon: null, couponId: '', couponText: '', coupons: [], showCoupon: false,
    feeLabel: '', feeFreeLabel: '',
    remark: '', submitting: false, showPrivacy: false, payStatus: 'unknown', s: {}
  },

  onShow() {
    this.applySite();
    site.load().then(() => this.applySite()).catch(() => {});
    this.checkPay();
    this.resolveItems();
    this.refresh();
    this.validateItems();
  },

  // 查询服务端支付能力：real=真实微信支付、mock=模拟支付、disabled=未启用、unconfigured=配置不完整
  checkPay() {
    return api.getPayMode().then(mode => {
      const payStatus = mode === 'real' || mode === 'mock' ? mode
        : (mode === 'unconfigured' ? 'unconfigured' : 'disabled');
      this.setData({ payStatus });
    }).catch(() => this.setData({ payStatus: 'unknown' }));
  },

  // 应用商家后台配置的文案与图片
  applySite() {
    const patch = { s: site.snapshot() };
    if (this.data.items.length) Object.assign(patch, this.feeLabels(this.data.feeText));
    this.setData(patch);
  },

  feeLabels(feeText) {
    const note = site.get('checkout.freeShippingNote');
    const line = siteCents('shipping.freeThreshold', 9900);
    // 包邮门槛为 0 表示不设包邮，此时不展示「满 x 包邮」
    const tip = line > 0 ? ('满 ' + money(line / 100) + ' 包邮') : '按件计费';
    return { feeLabel: '¥' + feeText + '（' + tip + '）', feeFreeLabel: '¥0.00（' + note + '）' };
  },

  // 订单地址：优先本次选择，其次默认地址；未同意隐私政策时不读取地址簿
  refresh() {
    const app = getApp();
    const ready = privacy.agreed() ? app.loadAddresses() : Promise.resolve([]);
    ready.then(() => {
      this.setData({ addr: app.pickAddress ? app.pickAddress() : null });
      this.loadCoupons();
    }).catch(() => {
      this.setData({ addr: app.pickAddress ? app.pickAddress() : null });
      this.loadCoupons();
    });
  },

  resolveItems() {
    const settle = wx.getStorageSync('settle');
    let items = [];
    if (settle && settle.type === 'buyNow') {
      items = settle.items || [];
    } else {
      items = getApp().globalData.cart.filter(i => i.checked).map(i => Object.assign({}, i));
    }
    const defFee = siteCents('shipping.defaultFee', 800);
    items = items.map(i => {
      // 商品自定义运费优先，留空跟随默认运费；同一商品多件只收一次
      const own = i.ship === '' || i.ship == null ? defFee : shipCents(i.ship);
      return Object.assign({}, i, { priceText: money(i.price), shipCents: own, shipText: money(own / 100) });
    });
    const sub = items.reduce((s, i) => s + i.price * i.count, 0);
    const shipTotal = items.reduce((s, i) => s + i.shipCents, 0);
    const freeLine = siteCents('shipping.freeThreshold', 9900);
    const subCents = Math.round(sub * 100);
    const fee = items.length === 0 ? 0 : (freeLine > 0 && subCents >= freeLine ? 0 : shipTotal) / 100;
    this._sub = Math.round(sub * 100) / 100;
    const patch = Object.assign({
      items,
      count: items.reduce((s, i) => s + i.count, 0),
      subText: money(sub),
      freeShip: items.length > 0 && shipTotal > 0 && fee === 0,
      fee, feeText: money(fee)
    }, this.feeLabels(money(fee)));
    this.setData(patch);
    this.compute();
  },

  // 与服务器商品库对齐：剔除已删除/已下架的商品，避免提交订单被服务端 400 拒绝
  validateItems() {
    return api.getGoods().then(list => {
      const ids = new Set((list || []).map(g => g.id));
      const settle = wx.getStorageSync('settle');
      if (settle && settle.type === 'buyNow') {
        const items = settle.items || [];
        const keep = items.filter(i => ids.has(i.id));
        if (keep.length === items.length) return;
        if (keep.length) wx.setStorageSync('settle', Object.assign({}, settle, { items: keep }));
        else wx.removeStorageSync('settle');
        this.resolveItems();
        wx.showToast({ title: keep.length ? '部分商品已下架，已从结算中移除' : '商品已下架', icon: 'none', duration: 2500 });
        return;
      }
      const app = getApp();
      const cart = app.globalData.cart || [];
      const keep = cart.filter(i => ids.has(i.id));
      if (keep.length === cart.length) return;
      app.globalData.cart = keep;
      if (typeof app.saveCart === 'function') app.saveCart();
      this.resolveItems();
      wx.showToast({ title: '部分商品已下架，已从结算中移除', icon: 'none', duration: 2500 });
    }).catch(() => {});
  },

  // 可用券：未使用且满足门槛（服务端下单时会再校验一次）
  loadCoupons() {
    if (!privacy.agreed() || !this._sub) {
      this.setData({ coupons: [], coupon: null, couponId: '', couponText: '暂无可用优惠券' });
      this.compute();
      return Promise.resolve();
    }
    const sub = this._sub;
    return api.listMyCoupons('unused').then(list => {
      const coupons = (list || []).map(c => {
        const threshold = Number(c.threshold) || 0;
        return Object.assign({}, c, {
          faceText: c.type === 'percent' ? ('减' + (Number(c.percent) || 0) + '%') : '¥' + money(c.amount),
          ruleText: threshold > 0 ? '满 ' + money(threshold) + ' 元可用' : '无门槛',
          usable: sub >= threshold,
          reason: sub >= threshold ? '' : ('还差 ¥' + money(threshold - sub)),
          endText: c.endAt ? ('有效期至 ' + c.endAt) : '长期有效'
        });
      });
      let coupon = null;
      let couponId = '';
      if (this.data.couponId) {
        const found = coupons.find(c => c.id === this.data.couponId && c.usable);
        if (found) { coupon = found; couponId = found.id; }
      }
      this.setData({ coupons, coupon, couponId });
      this.compute();
    }).catch(err => {
      this.setData({ coupons: [], coupon: null, couponId: '', couponText: '优惠券加载失败' });
      this.compute();
      wx.showToast({ title: err.message || '优惠券加载失败', icon: 'none' });
    });
  },

  // 优惠金额（分）：满减直接减，折扣按比例；与 server/index.js couponDiscountCents 一致
  discountCents(c, subCents) {
    if (!c) return 0;
    if (c.type === 'percent') {
      const pct = Math.min(90, Math.max(1, Math.round(Number(c.percent) || 0)));
      return Math.floor(subCents * pct / 100);
    }
    const amount = Math.round((Number(c.amount) || 0) * 100);
    return amount > 0 ? amount : 0;
  },

  compute() {
    const sub = this._sub || 0;
    const fee = Number(this.data.fee) || 0;
    const subCents = Math.round(sub * 100);
    const feeCents = Math.round(fee * 100);
    const coupon = this.data.coupon;
    let dCents = 0;
    if (coupon && subCents > 0) {
      // 服务端封顶：优惠不超过 应付 - 0.01 元
      dCents = Math.min(this.discountCents(coupon, subCents), subCents + feeCents - 1);
      if (dCents < 0) dCents = 0;
    }
    const totalCents = subCents > 0 ? subCents + feeCents - dCents : 0;
    const usable = this.data.coupons.filter(c => c.usable).length;
    const couponText = dCents > 0
      ? ('-¥' + money(dCents / 100))
      : (usable > 0 ? (usable + ' 张可用') : '暂无可用优惠券');
    this.setData({
      discount: dCents / 100,
      discountText: money(dCents / 100),
      total: money(totalCents / 100),
      couponText
    });
  },

  openCoupon() {
    if (!this.data.coupons.length && !this.data.couponId) {
      wx.showToast({ title: '暂无可用优惠券', icon: 'none' });
      return;
    }
    this.setData({ showCoupon: true });
  },
  closeCoupon() { this.setData({ showCoupon: false }); },
  noop() {},

  chooseCoupon(e) {
    const id = e.currentTarget.dataset.id;
    const found = id ? this.data.coupons.find(c => c.id === id) : null;
    if (id && !found) return;
    if (found && !found.usable) {
      wx.showToast({ title: found.reason || '该券暂不可用', icon: 'none' });
      return;
    }
    this.setData({ coupon: found || null, couponId: found ? found.id : '', showCoupon: false });
    this.compute();
  },

  pickAddr() { wx.navigateTo({ url: '/pages/address-edit/address-edit?pick=1' }); },
  onRemark(e) { this.setData({ remark: e.detail.value }); },

  openAgreement() { wx.navigateTo({ url: '/pages/agreement/agreement' }); },
  openPrivacy() { wx.navigateTo({ url: '/pages/privacy/privacy' }); },
  onPrivacyAgree() { this.setData({ showPrivacy: false }); this.refresh(); },
  onPrivacyDisagree() { this.setData({ showPrivacy: false }); },

  submit() {
    const { addr, items, total, fee, remark, submitting, payStatus, couponId } = this.data;
    if (submitting) return;
    if (!addr) {
      // 没有地址时不要只把按钮置灰（真机上会像“点不动”），直接引导去新增
      wx.showToast({ title: '请先填写收货地址', icon: 'none' });
      setTimeout(() => { this.pickAddr(); }, 600);
      return;
    }
    if (!privacy.agreed()) {
      this.setData({ showPrivacy: true });
      wx.showToast({ title: '请先阅读并同意协议与隐私政策', icon: 'none' });
      return;
    }
    if (!items.length) { wx.showToast({ title: '没有待结算商品', icon: 'none' }); return; }
    if (!/^1\d{10}$/.test(addr.phone)) { wx.showToast({ title: '收货手机号格式不正确', icon: 'none' }); return; }
    if (payStatus === 'disabled' || payStatus === 'unconfigured') {
      wx.showToast({ title: '在线支付暂未开通，请联系商家', icon: 'none' });
      return;
    }
    for (const it of items) {
      if (it.count > it.stock) { wx.showToast({ title: it.name.slice(0, 8) + ' 库存不足', icon: 'none' }); return; }
    }

    this.setData({ submitting: true });
    const payload = {
      items: items.map(i => ({ id: i.id, name: i.name, price: i.price, count: i.count, em: i.em, bg: i.bg, image: i.image || '' })),
      fee, total: Number(total), remark,
      address: { name: addr.name, phone: addr.phone, text: addr.region.join('') + ' ' + addr.detail }
    };
    // 用户券（userCoupons.id）：服务端校验归属/未使用/未过期/门槛并计算优惠
    if (couponId) payload.couponId = couponId;

    wx.showLoading({ title: '提交订单…', mask: true });
    let created;
    let realMode = false;
    api.createOrder(payload).then(order => {
      created = order;
      this.clearSettled();
      wx.hideLoading();
      // 真实微信支付会拉起原生收银台，先收起 loading 遮罩再调起
      return api.payOrder(order, { beforePay: () => { wx.hideLoading(); realMode = true; } });
    }).then(res => {
      const paid = res && res.mode === 'real' ? '&paid=1' : '';
      wx.redirectTo({ url: '/pages/pay-result/pay-result?id=' + encodeURIComponent(created.id) + paid });
    }).catch(err => {
      if (created) {
        // 订单已创建：交给支付结果页展示状态，并可重新支付
        const cancel = err && err.cancelled ? '&cancel=1' : '';
        wx.redirectTo({ url: '/pages/pay-result/pay-result?id=' + encodeURIComponent(created.id) + cancel });
      } else {
        // 只记录失败原因，统一在收尾的 then 里提示：微信的 showToast 与 showLoading 共用同一个浮层，
        // 先弹提示再调 wx.hideLoading() 会被立刻关掉，用户表现为“点了没反应”。
        const text = (err && err.message) || '下单失败';
        this._fail = { text, stale: text.indexOf('下架') >= 0 || text.indexOf('不存在') >= 0 };
      }
    }).then(() => {
      wx.hideLoading();
      this.setData({ submitting: false });
      const fail = this._fail;
      this._fail = null;
      if (fail && fail.stale) {
        wx.showToast({ title: '部分商品已下架，已为你移除', icon: 'none', duration: 2500 });
        this.validateItems();
      } else if (fail) {
        wx.showToast({ title: fail.text, icon: 'none', duration: 2500 });
      }
    });
  },

  clearSettled() {
    const settle = wx.getStorageSync('settle');
    wx.removeStorageSync('settle');
    const app = getApp();
    if (settle && settle.type === 'cart') {
      app.globalData.cart = app.globalData.cart.filter(i => !i.checked);
      app.saveCart();
    }
  }
});
