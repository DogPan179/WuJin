const api = require('../../utils/api');
const site = require('../../utils/site');
const money = n => Number(n || 0).toFixed(2);

const REVIEW_PREVIEW = 3;

Page({
  data: {
    id: '',
    loading: true,
    g: null,
    heroImages: [],
    heroIndex: 0,
    priceText: '',
    oldText: '',
    paramRows: [],
    weightText: '',
    totalWeightText: '',
    favorited: false,
    favBusy: false,
    rating: '0.0',
    reviewCount: 0,
    soldOut: false,
    reviews: [],
    shownReviews: [],
    showAllReviews: false,
    qty: 1,
    s: {}
  },

  onLoad(opt) {
    this.setData({ id: (opt && opt.id) || '' });
    this.applySite();
    site.load().then(() => this.applySite()).catch(() => {});
    this.load();
  },

  // 应用商家后台配置的文案与图片
  applySite() {
    const patch = { s: site.snapshot() };
    if (this.data.g) {
      patch.paramRows = this.rowsFor(this.data.g);
      patch.weightText = this.goodsWeightText(this.data.g);
      patch.totalWeightText = this.goodsTotalWeightText(this.data.g, this.data.qty);
    }
    this.setData(patch);
  },

  load() {
    const id = this.data.id;
    if (!id) {
      this.setData({ loading: false, g: null });
      return;
    }
    this.setData({ loading: true });
    Promise.all([
      api.getGoodsById(id, { auth: true }),
      api.getCategories().catch(() => [])
    ]).then(res => {
      const g = res[0];
      const cats = res[1] || [];
      const c = cats.find(x => x.key === g.cat) || {};
      g.catName = c.name || g.cat;
      this.setData({
        loading: false,
        g,
        heroImages: (g.images && g.images.length) ? g.images.slice() : (g.image ? [api.imageUrl(g.image)] : []),
        heroIndex: 0,
        priceText: money(g.price),
        oldText: g.old ? money(g.old) : '',
        paramRows: this.rowsFor(g),
        weightText: this.goodsWeightText(g),
        totalWeightText: this.goodsTotalWeightText(g, 1),
        favorited: g.favorited === true,
        rating: (Number(g.rating) || 0).toFixed(1),
        reviewCount: Number(g.reviewCount) || 0,
        soldOut: !(g.stock > 0),
        qty: 1
      });
      this.loadReviews();
    }).catch(err => {
      this.setData({ loading: false, g: null });
      wx.showToast({ title: err.message || '商品加载失败', icon: 'none' });
    });
  },

  // 评价：默认展示前 3 条，可页内展开全部
  loadReviews() {
    api.getGoodsReviews(this.data.id, 1, 10).then(data => {
      const list = (data.list || []).map(r => ({
        id: r.id,
        nick: r.nick || '匿名用户',
        rating: Number(r.rating) || 0,
        stars: [1, 2, 3, 4, 5],
        content: r.content || '',
        images: r.images || [],
        createdAt: r.createdAt || ''
      }));
      this.setData({
        reviews: list,
        shownReviews: list.slice(0, REVIEW_PREVIEW),
        showAllReviews: false,
        reviewCount: data.total || list.length,
        rating: (Number(data.avgRating) || Number(this.data.rating) || 0).toFixed(1)
      });
    }).catch(() => {
      this.setData({ reviews: [], shownReviews: [] });
    });
  },

  toggleReviews() {
    const open = !this.data.showAllReviews;
    this.setData({
      showAllReviews: open,
      shownReviews: open ? this.data.reviews : this.data.reviews.slice(0, REVIEW_PREVIEW)
    });
  },

  previewReviewImage(e) {
    const { i, src } = e.currentTarget.dataset;
    const urls = (this.data.shownReviews[Number(i)].images || []);
    if (!urls.length) return;
    wx.previewImage({ current: src, urls });
  },

  onHeroChange(e) {
    this.setData({ heroIndex: e.detail.current || 0 });
  },
  previewHero(e) {
    const urls = this.data.heroImages;
    if (!urls.length) return;
    wx.previewImage({ current: urls[Number(e.currentTarget.dataset.i) || 0], urls });
  },

  // 商品重量展示：商品自填重量优先，未填写时跟随后台「默认单件重量」
  goodsWeightText(g) {
    const own = g && g.weight !== '' && g.weight != null ? Number(g.weight) : NaN;
    const def = Number(site.get('shipping.defaultWeight'));
    const kg = Number.isFinite(own) ? own : (Number.isFinite(def) && def > 0 ? def : 1);
    return (Math.round(kg * 1000) / 1000) + ' kg';
  },
  // 按当前选择的数量算合计重量：重量计费时买家能直接看到这一单有多重
  goodsTotalWeightText(g, count) {
    const own = g && g.weight !== '' && g.weight != null ? Number(g.weight) : NaN;
    const def = Number(site.get('shipping.defaultWeight'));
    const one = Number.isFinite(own) ? own : (Number.isFinite(def) && def > 0 ? def : 1);
    const n = Math.max(1, Math.min(999, Number(count) || 1));
    return (Math.round(one * n * 1000) / 1000) + ' kg';
  },

  rowsFor(g) {
    return [
      { k: '分类', v: g.catName },
      { k: '商品编号', v: g.id },
      { k: '库存', v: g.stock + ' 件' },
      { k: '销量', v: g.sales + ' 件' },
      { k: '售后', v: site.get('goods.afterSale') }
    ];
  },

  // 详情页数量增减：1 – min(库存, 999)
  maxQty() {
    const g = this.data.g;
    const stock = Math.max(0, Math.min(999, Number(g && g.stock) || 0));
    return stock || 1;
  },
  stepQty(e) {
    const step = Number(e.currentTarget.dataset.step) || 0;
    const g = this.data.g;
    if (!g || !step) return;
    const next = Math.max(1, Math.min(this.maxQty(), (Number(this.data.qty) || 1) + step));
    if (next === this.data.qty) {
      if (step > 0) wx.showToast({ title: '已达库存上限', icon: 'none' });
      return;
    }
    this.setData({ qty: next, totalWeightText: this.goodsTotalWeightText(g, next) });
  },

  // 加购 / 立即购买时带上商品快照（重量用于按重量计费）
  cartItem(g, count) {
    return {
      id: g.id, name: g.name, price: g.price, count, checked: true,
      em: g.em, bg: g.bg, image: g.image || '', stock: g.stock,
      weight: g.weight === '' || g.weight == null ? '' : Number(g.weight)
    };
  },

  addToCart() {
    const g = this.data.g;
    if (!g) return;
    if (g.stock <= 0) { wx.showToast({ title: '暂时缺货', icon: 'none' }); return; }
    const app = getApp();
    const add = Math.max(1, Math.min(this.maxQty(), Number(this.data.qty) || 1));
    const it = app.globalData.cart.find(x => x.id === g.id);
    if (it) it.count = Math.min(this.maxQty(), (Number(it.count) || 0) + add);
    else app.globalData.cart.push(this.cartItem(g, add));
    app.saveCart();
    wx.showToast({ title: '已加入购物车', icon: 'success' });
  },

  buyNow() {
    const g = this.data.g;
    if (!g || g.stock <= 0) return;
    const count = Math.max(1, Math.min(this.maxQty(), Number(this.data.qty) || 1));
    const item = this.cartItem(g, count);
    delete item.checked;
    wx.setStorageSync('settle', { type: 'buyNow', items: [item] });
    wx.navigateTo({ url: '/pages/checkout/checkout' });
  },

  // 收藏：真实写库；登录态/网络异常时只提示，不改变按钮状态
  toggleFav() {
    const g = this.data.g;
    if (!g || this.data.favBusy) return;
    const next = !this.data.favorited;
    this.setData({ favBusy: true });
    const task = next ? api.addFavorite(g.id) : api.removeFavorite(g.id);
    task.then(() => {
      this.setData({ favorited: next, favBusy: false });
      wx.showToast({ title: next ? '已收藏' : '已取消收藏', icon: 'none' });
    }).catch(err => {
      this.setData({ favBusy: false });
      wx.showToast({ title: err.message || '操作失败，请稍后重试', icon: 'none' });
    });
  },

  goFavorites() {
    wx.navigateTo({ url: '/pages/favorites/favorites' });
  },

  noop() {}
});
