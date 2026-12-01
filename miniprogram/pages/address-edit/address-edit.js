const api = require('../../utils/api');
const privacy = require('../../utils/privacy');

const TAGS = ['家', '公司', '工地'];

Page({
  data: {
    mode: 'form',
    loading: false,
    list: [],
    chosenId: '',
    tags: TAGS,
    form: { id: '', name: '', phone: '', region: null, detail: '', def: false, tag: '家', lat: 0, lng: 0 },
    locText: '',
    consented: false,
    showPrivacy: false
  },

  onLoad(opt) {
    if (opt && opt.pick) {
      this.setData({ mode: 'pick' });
      wx.setNavigationBarTitle({ title: '选择收货地址' });
      if (!privacy.agreed()) this.setData({ showPrivacy: true });
    } else {
      wx.setNavigationBarTitle({ title: opt && opt.id ? '编辑地址' : '新增地址' });
      // 收集手机号、地址前先取得授权同意
      const agreed = privacy.agreed();
      this.setData({ consented: agreed, showPrivacy: !agreed });
      if (opt && opt.id) this.fillForm(opt.id);
    }
  },

  onShow() {
    if (this.data.mode === 'pick') {
      this.loadList();
      return;
    }
    const agreed = privacy.agreed();
    this.setData({ consented: agreed, showPrivacy: this.data.showPrivacy && !agreed });
  },

  // 地址簿来自服务端（app.loadAddresses 统一缓存）
  loadList() {
    const app = getApp();
    const chosenId = wx.getStorageSync('chosenAddrId') || '';
    this.setData({ loading: true, chosenId });
    app.loadAddresses(true).then(list => {
      this.setData({ loading: false, list: list || [] });
    }).catch(err => {
      this.setData({ loading: false, list: app.globalData.addresses || [] });
      wx.showToast({ title: err.message || '地址加载失败', icon: 'none' });
    });
  },

  fillForm(id) {
    const app = getApp();
    const pick = (list) => {
      const a = (list || []).find(x => x.id === id);
      if (!a) return false;
      this.setData({
        form: {
          id: a.id, name: a.name || '', phone: a.phone || '',
          region: Array.isArray(a.region) ? a.region : null,
          detail: a.detail || '', def: a.def === true, tag: a.tag || '家',
          lat: Number(a.lat) || 0, lng: Number(a.lng) || 0
        },
        locText: this.fmtPoint(a)
      });
      return true;
    };
    if (pick(app.globalData.addresses)) return;
    app.loadAddresses(true).then(list => {
      if (!pick(list)) wx.showToast({ title: '地址不存在', icon: 'none' });
    }).catch(() => wx.showToast({ title: '地址加载失败', icon: 'none' }));
  },

  choose(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.setStorageSync('chosenAddrId', id);
    wx.navigateBack();
  },

  newOne() { wx.navigateTo({ url: '/pages/address-edit/address-edit' }); },

  edit(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: '/pages/address-edit/address-edit?id=' + encodeURIComponent(id) });
  },

  // 设为默认（服务端接 /api/addresses/:id/default）
  setDefault(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.showLoading({ title: '设置中', mask: true });
    api.setDefaultAddress(id).then(() => {
      wx.hideLoading();
      wx.showToast({ title: '已设为默认', icon: 'none' });
      getApp().loadAddresses(true).then(list => this.setData({ list: list || [] })).catch(() => {});
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: err.message || '设置失败', icon: 'none' });
    });
  },

  onInput(e) {
    const f = e.currentTarget.dataset.f;
    this.setData({ ['form.' + f]: e.detail.value });
  },

  onRegion(e) { this.setData({ 'form.region': e.detail.value }); },

  // 已选坐标的展示文案：6 位小数太长，页面上只留 4 位
  fmtPoint(a) {
    const lat = Number(a && a.lat), lng = Number(a && a.lng);
    if (!lat || !lng) return '';
    return lng.toFixed(4) + ', ' + lat.toFixed(4);
  },

  // 地图选点：记下收货点经纬度并回显在地址里，便于确认配送位置（也可顺手回填详细地址）
  pickLocation() {
    if (!privacy.agreed()) {
      this.setData({ showPrivacy: true });
      wx.showToast({ title: '请先阅读并同意协议与隐私政策', icon: 'none' });
      return;
    }
    const done = res => {
      if (!res || !res.latitude || !res.longitude) return;
      const patch = { 'form.lat': res.latitude, 'form.lng': res.longitude, locText: this.fmtPoint(res) };
      // 详细地址为空时用地图选中的地址名补上，避免重复输入
      if (!this.data.form.detail && res.address) patch['form.detail'] = String(res.address).slice(0, 80);
      this.setData(patch);
      wx.showToast({ title: '已记录收货位置', icon: 'none' });
    };
    const fail = err => {
      const msg = (err && err.errMsg) || '';
      if (msg.indexOf('cancel') >= 0) return;
      wx.showToast({ title: '选点失败，可手动填写详细地址', icon: 'none' });
    };
    if (typeof wx.chooseLocation === 'function') wx.chooseLocation({ success: done, fail });
    else wx.getLocation({ type: 'gcj02', success: loc => done({ latitude: loc.latitude, longitude: loc.longitude }), fail });
  },
  pickTag(e) { this.setData({ 'form.tag': e.currentTarget.dataset.t }); },
  toggleDef() { this.setData({ 'form.def': !this.data.form.def }); },

  /* ---- 协议与授权 ---- */
  openAgreement() { wx.navigateTo({ url: '/pages/agreement/agreement' }); },
  openPrivacy() { wx.navigateTo({ url: '/pages/privacy/privacy' }); },

  toggleConsent() {
    const next = !this.data.consented;
    if (next) privacy.agree();
    else privacy.reset();
    this.setData({ consented: next });
  },

  onPrivacyAgree() {
    this.setData({ consented: true, showPrivacy: false });
    if (this.data.mode === 'pick') this.loadList();
  },
  onPrivacyDisagree() { this.setData({ consented: false, showPrivacy: false }); },

  save() {
    const form = this.data.form;
    if (!privacy.agreed()) {
      this.setData({ showPrivacy: true });
      wx.showToast({ title: '请先阅读并同意协议与隐私政策', icon: 'none' });
      return;
    }
    if (!form.name || !form.name.trim()) { wx.showToast({ title: '请填写收货人', icon: 'none' }); return; }
    if (!/^1\d{10}$/.test(form.phone)) { wx.showToast({ title: '手机号格式不正确', icon: 'none' }); return; }
    if (!form.region || !form.region.length) { wx.showToast({ title: '请选择所在地区', icon: 'none' }); return; }
    if (!form.detail || !form.detail.trim()) { wx.showToast({ title: '请填写详细地址', icon: 'none' }); return; }

    const app = getApp();
    wx.showLoading({ title: '保存中', mask: true });
    api.saveAddress({
      id: form.id, name: form.name.trim(), phone: form.phone.trim(),
      region: form.region, detail: form.detail.trim(), tag: form.tag, def: form.def === true,
      lat: Number(form.lat) || 0, lng: Number(form.lng) || 0
    }).then(saved => {
      wx.hideLoading();
      // 新增地址下单后需要同步缓存与默认标记
      return app.loadAddresses(true).then(() => {
        if (saved && saved.id && !form.id) wx.setStorageSync('chosenAddrId', saved.id);
        wx.showToast({ title: '已保存', icon: 'success' });
        setTimeout(() => wx.navigateBack(), 600);
      });
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    });
  },

  remove() {
    const app = getApp();
    const id = this.data.form.id;
    if (!id) return;
    wx.showModal({
      title: '删除地址', content: '确定删除该收货地址吗？删除后不可恢复。',
      success: res => {
        if (!res.confirm) return;
        wx.showLoading({ title: '删除中', mask: true });
        api.removeAddress(id).then(() => {
          wx.hideLoading();
          if (wx.getStorageSync('chosenAddrId') === id) wx.removeStorageSync('chosenAddrId');
          return app.loadAddresses(true).then(() => {
            wx.showToast({ title: '已删除', icon: 'none' });
            setTimeout(() => wx.navigateBack(), 400);
          });
        }).catch(err => {
          wx.hideLoading();
          wx.showToast({ title: err.message || '删除失败', icon: 'none' });
        });
      }
    });
  }
});
