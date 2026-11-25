// 写评价：仅已完成订单可评价；星级 1-5、文字 ≤500、图片 ≤6（走 /api/upload）
const api = require('../../utils/api');
const site = require('../../utils/site');

const MAX_CONTENT = 500;
const MAX_IMAGES = 6;
const RATING_TEXT = { 1: '很不满意', 2: '不太满意', 3: '一般', 4: '满意', 5: '非常满意' };

function money(n) { return Number(n || 0).toFixed(2); }

Page({
  data: {
    orderId: '',
    order: null,
    loading: true,
    fail: '',
    stars: [1, 2, 3, 4, 5],
    rating: 5,
    ratingText: RATING_TEXT[5],
    content: '',
    contentLen: 0,
    maxContent: MAX_CONTENT,
    images: [],
    maxImages: MAX_IMAGES,
    anonymous: false,
    submitting: false,
    s: {}
  },

  onLoad(opt) {
    const orderId = (opt && opt.id) || '';
    this.setData({ orderId });
    this.applySite();
    site.load().then(() => this.applySite()).catch(() => {});
    this.loadOrder();
  },

  applySite() {
    this.setData({ s: site.snapshot() });
  },

  loadOrder() {
    if (!this.data.orderId) {
      this.setData({ loading: false, fail: '缺少订单号' });
      return;
    }
    this.setData({ loading: true, fail: '' });
    api.getMyOrder(this.data.orderId).then(order => {
      const items = (order.items || []).map(i => Object.assign({}, i, { priceText: money(i.price) }));
      const count = items.reduce((s, i) => s + (Number(i.count) || 0), 0);
      const base = { order: Object.assign({}, order, { items, count }), loading: false };
      if (order.status !== 'done') {
        this.setData(Object.assign(base, { fail: '订单完成后才能评价' }));
        return;
      }
      if (order.reviewed) {
        this.setData(Object.assign(base, { fail: '该订单已评价，感谢支持' }));
        return;
      }
      this.setData(base);
    }).catch(err => {
      this.setData({ loading: false, order: null, fail: err.message || '订单加载失败' });
    });
  },

  pickStar(e) {
    const rating = Number(e.currentTarget.dataset.v) || 5;
    this.setData({ rating, ratingText: RATING_TEXT[rating] || '' });
  },

  onContent(e) {
    const content = e.detail.value || '';
    this.setData({ content, contentLen: content.length });
  },

  chooseImage() {
    const left = MAX_IMAGES - this.data.images.length;
    if (left <= 0) {
      wx.showToast({ title: '最多上传 ' + MAX_IMAGES + ' 张图片', icon: 'none' });
      return;
    }
    wx.chooseMedia({
      count: left,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: res => {
        const files = (res.tempFiles || []).map(f => ({ url: f.tempFilePath, size: f.size || 0, uploading: true }));
        if (!files.length) return;
        this.setData({ images: this.data.images.concat(files) });
        this.uploadNext();
      }
    });
  },

  // 逐张上传，避免并发过多导致超时
  uploadNext() {
    let idx = -1;
    for (let i = 0; i < this.data.images.length; i++) {
      if (this.data.images[i].uploading) { idx = i; break; }
    }
    if (idx < 0) return;
    const item = this.data.images[idx];
    api.uploadImage(item.url, item.size).then(url => {
      const images = this.data.images.slice();
      images[idx] = { url, uploading: false };
      this.setData({ images });
      this.uploadNext();
    }).catch(err => {
      const images = this.data.images.slice();
      images.splice(idx, 1);
      this.setData({ images });
      wx.showToast({ title: err.message || '图片上传失败', icon: 'none' });
      this.uploadNext();
    });
  },

  removeImage(e) {
    const idx = Number(e.currentTarget.dataset.i);
    const images = this.data.images.slice();
    images.splice(idx, 1);
    this.setData({ images });
  },

  previewImage(e) {
    const idx = Number(e.currentTarget.dataset.i);
    const urls = this.data.images.map(i => i.url);
    wx.previewImage({ current: urls[idx], urls });
  },

  toggleAnon() {
    this.setData({ anonymous: !this.data.anonymous });
  },

  submit() {
    if (this.data.submitting) return;
    if (this.data.loading || !this.data.order || this.data.fail) return;
    if (this.data.images.some(i => i.uploading)) {
      wx.showToast({ title: '图片上传中，请稍候', icon: 'none' });
      return;
    }
    const content = String(this.data.content || '').trim();
    if (content.length > MAX_CONTENT) {
      wx.showToast({ title: '评价内容最多 ' + MAX_CONTENT + ' 字', icon: 'none' });
      return;
    }
    this.setData({ submitting: true });
    wx.showLoading({ title: '提交中', mask: true });
    api.submitReview(this.data.orderId, {
      rating: this.data.rating,
      content,
      images: this.data.images.map(i => i.url),
      anonymous: this.data.anonymous
    }).then(() => {
      wx.hideLoading();
      wx.showToast({ title: '评价成功', icon: 'success' });
      setTimeout(() => { wx.navigateBack(); }, 800);
    }).catch(err => {
      wx.hideLoading();
      this.setData({ submitting: false });
      wx.showToast({ title: err.message || '提交失败', icon: 'none' });
    });
  },

  goOrders() {
    wx.redirectTo({ url: '/pages/orders/orders' });
  }
});
