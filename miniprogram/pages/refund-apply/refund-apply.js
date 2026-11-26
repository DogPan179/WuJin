const api = require('../../utils/api');
const money = n => Number(n || 0).toFixed(2);

Page({
  data: {
    id: '',
    loading: true,
    error: '',
    order: null,
    types: api.AFTER_SALE_TYPES,
    type: 'refund',
    typeTip: '',
    reason: '',
    note: '',
    images: [],
    submitting: false
  },

  onLoad(opt) {
    const id = opt.id;
    if (!id) {
      this.setData({ loading: false, error: '缺少订单号' });
      return;
    }
    this.setData({ id });
    this.pickTypeByKey(opt.type || 'refund');
    this.load();
  },

  typeTipOf(key) {
    const hit = api.AFTER_SALE_TYPES.find(t => t.key === key);
    return hit ? hit.tip : '';
  },

  pickTypeByKey(key) {
    const exists = api.AFTER_SALE_TYPES.some(t => t.key === key);
    const type = exists ? key : 'refund';
    this.setData({ type, typeTip: this.typeTipOf(type) });
  },

  pickType(e) {
    this.pickTypeByKey(e.currentTarget.dataset.key);
  },

  load() {
    this.setData({ loading: true, error: '' });
    api.getMyOrder(this.data.id).then(o => {
      const items = (o.items || []).map(i => Object.assign({}, i, {
        priceText: money(i.price)
      }));
      this.setData({
        loading: false,
        order: Object.assign({}, o, {
          items,
          totalText: money(o.total)
        })
      });
    }).catch(err => {
      this.setData({ loading: false, error: err.message || '加载订单失败' });
    });
  },

  pickReason() {
    wx.showActionSheet({
      itemList: api.REFUND_REASONS,
      success: res => {
        this.setData({ reason: api.REFUND_REASONS[res.tapIndex] });
      }
    });
  },

  onNote(e) {
    this.setData({ note: e.detail.value });
  },

  chooseImage() {
    wx.chooseMedia({
      count: 6 - this.data.images.length,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: res => {
        const files = res.tempFiles;
        const newImgs = files.map(f => ({ url: f.tempFilePath, uploading: true }));
        const startIdx = this.data.images.length;
        this.setData({ images: this.data.images.concat(newImgs) });

        newImgs.forEach((img, i) => {
          api.uploadImage(img.url, files[i].size).then(url => {
            const key = `images[${startIdx + i}]`;
            this.setData({ [key]: { url, uploading: false } });
          }).catch(err => {
            wx.showToast({ title: '图片上传失败', icon: 'none' });
            const filtered = this.data.images.filter((_, idx) => idx !== (startIdx + i));
            this.setData({ images: filtered });
          });
        });
      }
    });
  },

  removeImage(e) {
    const idx = e.currentTarget.dataset.i;
    const images = this.data.images.slice();
    images.splice(idx, 1);
    this.setData({ images });
  },

  previewImage(e) {
    const idx = e.currentTarget.dataset.i;
    wx.previewImage({
      current: this.data.images[idx].url,
      urls: this.data.images.map(img => img.url)
    });
  },

  submit() {
    if (!this.data.reason) {
      wx.showToast({ title: '请选择售后原因', icon: 'none' });
      return;
    }
    if (this.data.images.some(img => img.uploading)) {
      wx.showToast({ title: '图片正在上传中', icon: 'none' });
      return;
    }

    this.setData({ submitting: true });
    const payload = {
      type: this.data.type,
      reason: this.data.reason,
      note: this.data.note,
      images: this.data.images.map(img => img.url)
    };

    api.applyAfterSale(this.data.id, payload).then(() => {
      this.setData({ submitting: false });
      wx.showToast({ title: '申请已提交', icon: 'success' });
      setTimeout(() => {
        wx.navigateBack();
      }, 1500);
    }).catch(err => {
      this.setData({ submitting: false });
      wx.showToast({ title: err.message || '提交失败', icon: 'none' });
    });
  },

  goBack() {
    wx.navigateBack();
  }
});
