const api = require('../../utils/api');
const privacy = require('../../utils/privacy');
const site = require('../../utils/site');
const shipping = require('../../utils/shipping');
const money = n => Number(n || 0).toFixed(2);
const num = n => { const v = Number(n); return Number.isFinite(v) ? v : 0; };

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
    remark: '', submitting: false, showPrivacy: false, payStatus: 'unknown', s: {},
    distanceMode: false, distanceKm: 0, distanceSource: '', manualKm: '', locating: false, feePending: false,
    pointLat: 0, pointLng: 0, weightMode: false, weightText: '0',
    // 配送方式：快递 express / 到店自提 pickup；canPickDelivery 为假表示商家只开通了一种，不显示切换
    delivery: 'express', deliveryText: '', pickupMode: false, canPickDelivery: false
  },
  // 按公里计费时的站点配置（单位：公里 / 元）
  distanceCfg() {
    return {
      lng: site.get('shipping.originLng'), lat: site.get('shipping.originLat'),
      factor: site.get('shipping.distanceFactor'),
      tiers: site.get('shipping.tiers'), extraPerKm: site.get('shipping.extraPerKm'),
      maxFee: site.get('shipping.maxFee'), defaultFee: site.get('shipping.defaultFee')
    };
  },
  // 按重量计费时的站点配置（顺丰式首重 + 续重，单位：kg / 元）
  weightCfg() {
    return {
      weightBase: site.get('shipping.weightBase'), weightBaseFee: site.get('shipping.weightBaseFee'),
      weightStep: site.get('shipping.weightStep'), weightStepFee: site.get('shipping.weightStepFee'),
      maxFee: site.get('shipping.maxFee')
    };
  },
  // 单个商品的重量（kg）：商品自填优先，留空跟随「默认单件重量」
  itemWeight(it) {
    if (!it) return 0;
    const raw = it.weight;
    if (raw === '' || raw == null) return Math.max(0, num(site.get('shipping.defaultWeight')) || 1);
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 0;
  },
  isDistanceMode() { return site.get('shipping.chargeMode') === 'distance'; },
  isWeightMode() { return site.get('shipping.chargeMode') === 'weight'; },
  // 商家开通的配送方式：both=买家在结算页自选，express/pickup=只开通一种
  deliveryMode() {
    const raw = site.get('shipping.delivery');
    return raw === 'express' || raw === 'pickup' ? raw : 'both';
  },
  // 当前这单是不是自提（自提整单免运费，也不需要快递地址与公里数）
  isPickup() {
    return this.deliveryMode() === 'pickup' || (this.deliveryMode() === 'both' && this.data.delivery === 'pickup');
  },
  deliveryLabel() {
    return this.data.delivery === 'pickup' ? '到店自提' : site.get('checkout.delivery');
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
    const mode = this.deliveryMode();
    // 商家只开通一种时强制该种；两种都开通时保留买家已选的
    const delivery = mode === 'pickup' ? 'pickup' : mode === 'express' ? 'express'
      : (this.data.delivery === 'pickup' ? 'pickup' : 'express');
    const patch = {
      s: site.snapshot(),
      distanceMode: this.isDistanceMode(),
      weightMode: this.isWeightMode(),
      delivery,
      pickupMode: delivery === 'pickup',
      canPickDelivery: mode === 'both',
      deliveryText: delivery === 'pickup' ? '到店自提' : site.get('checkout.delivery')
    };
    if (this.data.items.length) Object.assign(patch, this.feeLabels(this.data.feeText));
    this.setData(patch);
    if (this.data.items.length) this.estimate();
  },

  // 结算页切换快递 / 自提：自提整单免运费
  chooseDelivery(e) {
    const value = e.currentTarget.dataset.v === 'pickup' ? 'pickup' : 'express';
    if (!this.data.canPickDelivery || value === this.data.delivery) return;
    this.setData({ delivery: value, pickupMode: value === 'pickup' });
    this.setData({ deliveryText: this.deliveryLabel() });
    this.estimate();
  },

  feeLabels(feeText) {
    const note = site.get('checkout.freeShippingNote');
    const line = siteCents('shipping.freeThreshold', 9900);
    // 自提没有运费，运费行固定显示免运费
    if (this.isPickup()) return { feeLabel: '¥0.00（到店自提免运费）', feeFreeLabel: '¥0.00（到店自提免运费）' };
    // 包邮门槛为 0 表示不设包邮，此时按当前计费方式提示
    const tip = line > 0 ? ('满 ' + money(line / 100) + ' 包邮')
      : (this.isDistanceMode() ? '按公里计费' : this.isWeightMode() ? '按重量计费' : '按件计费');
    return { feeLabel: '¥' + feeText + '（' + tip + '）', feeFreeLabel: '¥0.00（' + note + '）' };
  },

  // 订单地址：优先本次选择，其次默认地址；未同意隐私政策时不读取地址簿
  refresh() {
    const app = getApp();
    const ready = privacy.agreed() ? app.loadAddresses() : Promise.resolve([]);
    ready.then(() => {
      this.setData({ addr: app.pickAddress ? app.pickAddress() : null });
      this.autoLocate();
      this.loadCoupons();
    }).catch(() => {
      this.setData({ addr: app.pickAddress ? app.pickAddress() : null });
      this.autoLocate();
      this.loadCoupons();
    });
  },

  // 已选地址带经纬度时自动估算公里数（只读缓存坐标，不额外拉起定位弹窗）
  autoLocate() {
    if (!this.isDistanceMode() || this.isPickup()) return;
    const addr = this.data.addr;
    if (!addr || !addr.lat || !addr.lng || this.data.distanceSource === 'manual') return;
    const cfg = this.distanceCfg();
    const from = shipping.origin({ lng: cfg.lng, lat: cfg.lat });
    if (!from) return;
    const direct = shipping.haversineKm(from.lat, from.lng, Number(addr.lat), Number(addr.lng));
    const km = shipping.billableKm(direct, cfg.factor);
    if (Math.abs(km - num(this.data.distanceKm)) < 0.01 && this.data.distanceSource === 'gps') return;
    this.setData({ distanceKm: km, distanceSource: 'gps' });
    this.estimate();
  },

  resolveItems() {
    const settle = wx.getStorageSync('settle');
    let items = [];
    if (settle && settle.type === 'buyNow') {
      items = settle.items || [];
    } else {
      items = getApp().globalData.cart.filter(i => i.checked).map(i => Object.assign({}, i));
    }
    const distanceMode = this.isDistanceMode();
    const weightMode = this.isWeightMode();
    const defFee = siteCents('shipping.defaultFee', 800);
    items = items.map(i => {
      // 按公里/按重量计费都是整单一次性运费，不再按件累加；按件计费时商品自定义运费优先，留空跟随默认
      const own = distanceMode || weightMode ? 0 : (i.ship === '' || i.ship == null ? defFee : shipCents(i.ship));
      return Object.assign({}, i, { priceText: money(i.price), shipCents: own, shipText: money(own / 100) });
    });
    const sub = items.reduce((s, i) => s + i.price * i.count, 0);
    this._sub = Math.round(sub * 100) / 100;
    this.setData({
      items,
      count: items.reduce((s, i) => s + i.count, 0),
      subText: money(sub),
      weightText: this.totalWeightText(items)
    });
    this.estimate();
  },

  // 整单总重量（kg，保留三位小数），按重量计费时用于展示与预估
  totalWeight(items) {
    const kg = (items || []).reduce((s, i) => s + this.itemWeight(i) * i.count, 0);
    return Math.round(kg * 1000) / 1000;
  },
  totalWeightText(items) {
    return String(Math.round(this.totalWeight(items) * 1000) / 1000);
  },

  // 商品数量增减（结算页可直接改数量）：按库存与 1–999 夹取，改完同步回购物车 / 立即购买清单
  stepCount(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const step = Number(e.currentTarget.dataset.step) || 0;
    const items = (this.data.items || []).slice();
    const it = items[idx];
    if (!it || !step) return;
    // 库存未知（老购物车数据）时不限制上限；库存为 0 时不允许再加
    const stockRaw = it.stock;
    const stock = stockRaw === '' || stockRaw == null ? 999 : Math.max(0, Math.min(999, num(stockRaw)));
    const next = Math.max(1, Math.min(stock || 1, (num(it.count) || 1) + step));
    if (next === it.count) {
      if (step > 0 && stock && next >= stock) wx.showToast({ title: '已达库存上限', icon: 'none' });
      return;
    }
    it.count = next;
    this._sub = Math.round(items.reduce((s, i) => s + i.price * i.count, 0) * 100) / 100;
    this.setData({
      items,
      count: items.reduce((s, i) => s + i.count, 0),
      subText: money(this._sub),
      weightText: this.totalWeightText(items)
    });
    this.syncSettle(items);
    this.estimate();
    if (this.data.coupons.length || this._sub > 0) this.loadCoupons();
  },

  // 把结算页改过的数量写回数据源（立即购买写 settle，购物车写 globalData.cart）
  syncSettle(items) {
    const counts = new Map(items.map(i => [i.id, i.count]));
    const settle = wx.getStorageSync('settle');
    if (settle && settle.type === 'buyNow') {
      const next = (settle.items || []).map(i => counts.has(i.id) ? Object.assign({}, i, { count: counts.get(i.id) }) : i);
      wx.setStorageSync('settle', Object.assign({}, settle, { items: next }));
      return;
    }
    const app = getApp();
    const cart = app.globalData.cart || [];
    cart.forEach(i => { if (counts.has(i.id)) i.count = counts.get(i.id); });
    if (typeof app.saveCart === 'function') app.saveCart();
  },

  // 根据计费方式 + 配送距离 + 包邮门槛计算运费并刷新金额
  estimate() {
    const items = this.data.items || [];
    const distanceMode = this.isDistanceMode();
    const subCents = Math.round((this._sub || 0) * 100);
    const freeLine = siteCents('shipping.freeThreshold', 9900);
    const km = num(this.data.distanceKm);
    const pickup = this.isPickup();
    let hadFee = false;
    let fee = 0;
    if (items.length === 0 || pickup) {
      fee = 0;
    } else if (distanceMode) {
      hadFee = km > 0;
      if (hadFee) fee = shipping.distanceFeeCents(km, this.distanceCfg()) / 100;
    } else if (this.isWeightMode()) {
      // 按重量计费：整单总重量套「首重 + 续重」，不是按商品种类收固定运费
      const kg = this.totalWeight(items);
      hadFee = kg > 0;
      if (hadFee) fee = shipping.weightFeeCents(kg, this.weightCfg()) / 100;
    } else {
      hadFee = items.reduce((s, i) => s + i.shipCents, 0) > 0;
      fee = items.reduce((s, i) => s + i.shipCents, 0) / 100;
    }
    if (!pickup && freeLine > 0 && subCents >= freeLine) fee = 0;
    // 按公里计费、还没取到距离且未达包邮门槛时不显示 ¥0.00，避免被误读成包邮
    const feePending = !pickup && distanceMode && items.length > 0 && !(km > 0) && !(freeLine > 0 && subCents >= freeLine);
    this.setData(Object.assign({
      fee,
      feeText: money(fee),
      feePending,
      freeShip: items.length > 0 && (pickup || (hadFee && fee === 0))
    }, this.feeLabels(money(fee))));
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

  /* ---- 按公里计费：取收货点位置，换算计费里程 ---- */
  // 打开地图选点（用户可在微信地图里拖动/搜索），拿到经纬度后按直线距离 × 里程系数算公里数
  locate() {
    const cfg = this.distanceCfg();
    const from = shipping.origin({ lng: cfg.lng, lat: cfg.lat });
    if (!from) {
      wx.showToast({ title: '商家未设置发货地，请手动填写公里数', icon: 'none', duration: 2500 });
      return;
    }
    if (this.data.locating) return;
    this.setData({ locating: true });
    const done = res => {
      this.setData({ locating: false });
      if (!res || !res.latitude || !res.longitude) return;
      const direct = shipping.haversineKm(from.lat, from.lng, res.latitude, res.longitude);
      const km = shipping.billableKm(direct, cfg.factor);
      this.setData({ distanceKm: km, distanceSource: 'gps', pointLat: res.latitude, pointLng: res.longitude });
      this.estimate();
      wx.showToast({ title: '距发货地约 ' + km.toFixed(1) + ' 公里', icon: 'none' });
    };
    const fail = err => {
      this.setData({ locating: false });
      const msg = (err && err.errMsg) || '';
      if (msg.indexOf('cancel') >= 0) return;
      wx.showToast({ title: '定位失败，请手动填写公里数', icon: 'none', duration: 2500 });
    };
    if (typeof wx.chooseLocation === 'function') {
      wx.chooseLocation({ success: done, fail });
      return;
    }
    wx.getLocation({
      type: 'gcj02',
      success: loc => done({ latitude: loc.latitude, longitude: loc.longitude }),
      fail
    });
  },

  // 手动填写公里数（定位不可用、或用户想自己核对时用）
  onManualKm(e) {
    const raw = String(e.detail.value || '').replace(/[^\d.]/g, '');
    const km = Math.min(500, num(raw));
    this.setData({ manualKm: e.detail.value, distanceKm: km, distanceSource: raw ? 'manual' : '' });
    this.estimate();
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
    const pickup = this.isPickup();
    if (!addr) {
      // 没有地址时不要只把按钮置灰（真机上会像“点不动”），直接引导去新增
      wx.showToast({ title: pickup ? '请先选择或新增地址以填写联系人' : '请先填写收货地址', icon: 'none' });
      setTimeout(() => { this.pickAddr(); }, 600);
      return;
    }
    if (!privacy.agreed()) {
      this.setData({ showPrivacy: true });
      wx.showToast({ title: '请先阅读并同意协议与隐私政策', icon: 'none' });
      return;
    }
    if (!items.length) { wx.showToast({ title: '没有待结算商品', icon: 'none' }); return; }
    if (!pickup && this.isDistanceMode() && !(num(this.data.distanceKm) > 0)) {
      wx.showToast({ title: '请先点击「获取位置」或填写配送公里数', icon: 'none', duration: 2500 });
      return;
    }
    if (!/^1\d{10}$/.test(addr.phone)) { wx.showToast({ title: '收货手机号格式不正确', icon: 'none' }); return; }
    if (payStatus === 'disabled' || payStatus === 'unconfigured') {
      wx.showToast({ title: '在线支付暂未开通，请联系商家', icon: 'none' });
      return;
    }
    for (const it of items) {
      // 库存未知（老购物车数据没有 stock）时不拦，交给服务端最终校验
      if (it.stock != null && it.stock !== '' && it.count > it.stock) {
        wx.showToast({ title: it.name.slice(0, 8) + ' 库存不足', icon: 'none' });
        return;
      }
    }

    this.setData({ submitting: true });
    const payload = {
      items: items.map(i => ({ id: i.id, name: i.name, price: i.price, count: i.count, em: i.em, bg: i.bg, image: i.image || '' })),
      fee, total: Number(total), remark,
      // 自提不需要快递地址，服务端会按「到店自提」记账
      delivery: pickup ? 'pickup' : 'express',
      address: {
        name: addr.name, phone: addr.phone,
        text: pickup ? '到店自提' : (addr.region || []).join('') + ' ' + addr.detail
      }
    };
    // 按公里计费：位置可用时带上收货点经纬度（服务端自己算距离），否则带手填公里数
    if (!pickup && this.isDistanceMode()) {
      const km = num(this.data.distanceKm);
      // 结算页「获取位置」选的点优先，其次用地址簿里的坐标；两者都没有才送手填公里数
      const lat = num(this.data.pointLat) || num(addr.lat);
      const lng = num(this.data.pointLng) || num(addr.lng);
      if (this.data.distanceSource === 'gps' && lat && lng) {
        payload.address.lat = lat;
        payload.address.lng = lng;
      } else if (km > 0) {
        payload.distanceKm = km;
      }
    }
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
