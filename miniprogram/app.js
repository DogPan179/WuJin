// 五金商城小程序 · 全局入口
// apiBase 未配置时走本地离线数据；配置后商品、订单、地址、优惠券全部走后端。
const config = require('./utils/config');
const privacy = require('./utils/privacy');
const legal = require('./utils/legal');
const site = require('./utils/site');
const api = require('./utils/api');

// 离线模式的收货地址种子（仅在未连接服务端时使用，且需先同意隐私政策）
const SEED_ADDRESSES = [
  {
    id: 'addr1', name: '张师傅', phone: '13800138000', def: true,
    region: ['广东省', '深圳市', '南山区'],
    detail: '粤海街道深南大道 9988 号 XX 产业园 3 栋 501',
    tag: '公司'
  },
  {
    id: 'addr2', name: '张师傅', phone: '13800138000', def: false,
    region: ['广东省', '深圳市', '宝安区'],
    detail: '西乡街道宝源路 12 号工地项目部',
    tag: '工地'
  }
];

App({
  globalData: {
    cart: [],
    addresses: [],
    addressesLoaded: false,
    config
  },

  onLaunch() {
    // 预取商家后台配置的文案与图片（失败时静默使用内置默认值）
    site.load();
    // 隐私合规：注册官方隐私接口回调，未同意时由页面弹窗询问
    privacy.setup();
    if (/【/.test(legal.META.operator)) {
      console.warn('[合规] 提审前请把 miniprogram/utils/legal.js 中的运营主体、客服电话与邮箱替换为真实信息');
    }

    const cart = wx.getStorageSync('cart');
    this.globalData.cart = Array.isArray(cart) ? cart : [];

    // 地址簿缓存：只用于首屏快速回显，真实数据由 loadAddresses 从服务端拉取
    const addrs = wx.getStorageSync(config.useMock ? 'addresses' : 'liveAddresses');
    if (Array.isArray(addrs)) {
      this.globalData.addresses = addrs;
    } else if (config.useMock && privacy.agreed()) {
      // 离线地址只在已同意协议后载入，避免未授权就展示/使用收货信息
      this.globalData.addresses = SEED_ADDRESSES.slice();
    }
    this.loadAddresses().catch(() => {});
  },

  saveCart() {
    wx.setStorageSync('cart', this.globalData.cart);
  },

  saveAddresses() {
    wx.setStorageSync(config.useMock ? 'addresses' : 'liveAddresses', this.globalData.addresses);
  },

  // 拉取服务端地址簿（未同意隐私政策前不读取，避免未授权收集）
  // force=true 时强制刷新，用于新增/编辑/删除/设默认之后
  loadAddresses(force) {
    const app = this;
    if (!privacy.agreed()) return Promise.resolve([]);
    if (!force && app.globalData.addressesLoaded) return Promise.resolve(app.globalData.addresses);
    return api.listAddresses().then(list => {
      app.globalData.addresses = list || [];
      app.globalData.addressesLoaded = true;
      app.saveAddresses();
      return app.globalData.addresses;
    });
  },

  // 找到本次要用的地址：显式选择 > 默认 > 第一条
  pickAddress() {
    const list = this.globalData.addresses || [];
    const chosenId = wx.getStorageSync('chosenAddrId');
    let addr = chosenId ? list.find(a => a.id === chosenId) : null;
    if (!addr) addr = list.find(a => a.def) || list[0] || null;
    return addr;
  },

  // 个人信息管理：清除本机保存的收货信息缓存与隐私授权记录
  // 服务端地址簿不会被这里删除，用户可在收货地址页逐条删除
  clearPersonalInfo() {
    this.globalData.addresses = [];
    this.globalData.addressesLoaded = false;
    this.saveAddresses();
    wx.removeStorageSync('chosenAddrId');
    privacy.reset();
  },

  cartCount() {
    return this.globalData.cart.reduce((s, i) => s + i.count, 0);
  },

  cartChecked() {
    return this.globalData.cart.filter(i => i.checked);
  },

  cartTotal() {
    return this.cartChecked().reduce((s, i) => s + i.price * i.count, 0);
  }
});
