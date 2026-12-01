const api = require('../../utils/api');
const site = require('../../utils/site');
const money = n => Number(n || 0).toFixed(2);

const REVIEW_PREVIEW = 3;

Page({
  data: {
    id: '',
    loading: true,
    g: null,
    stockText: '',
    heroImages: [],
    heroIndex: 0,
    priceText: '',
    oldText: '',
    paramRows: [],
    weightText: '',
    totalWeightText: '',
    // 商品规格（型号）：每个型号单独价格 / 库存 / 重量，选中后价格、库存、重量都以型号为准
    specs: [],
    specId: '',
    specName: '',
    specCount: 0,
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
      patch.weightText = this.goodsWeightText(this.selected());
      patch.totalWeightText = this.goodsTotalWeightText(this.selected(), this.data.qty);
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
      // 有规格时默认选第一个（最便宜的那个），价格 / 库存 / 重量都跟着型号走
      const specs = (Array.isArray(g.specs) ? g.specs : []).map(s => Object.assign({}, s));
      const first = specs.length ? specs[0] : null;
      this.setData({
        loading: false,
        g,
        specs,
        specId: first ? first.id : '',
        specName: first ? first.name : '',
        specCount: specs.length,
        heroImages: (g.images && g.images.length) ? g.images.slice() : (g.image ? [api.imageUrl(g.image)] : []),
        heroIndex: 0,
        priceText: money(first ? first.price : g.price),
        oldText: g.old ? money(g.old) : '',
        paramRows: this.rowsFor(g),
        stockText: this.stockTextOf(first || g),
        weightText: this.goodsWeightText(first || g),
        totalWeightText: this.goodsTotalWeightText(first || g, 1),
        favorited: g.favorited === true,
        rating: (Number(g.rating) || 0).toFixed(1),
        reviewCount: Number(g.reviewCount) || 0,
        soldOut: !((first ? first.stock : g.stock) > 0),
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

  // 当前选中的规格；不分规格的商品返回 null
  selected() {
    const id = this.data.specId;
    if (!id) return null;
    return (this.data.specs || []).find(s => s.id === id) || null;
  },
  // 选中型号的价格（分）：型号自带价格优先，老数据回落到商品价
  unitPrice() {
    const spec = this.selected();
    const raw = spec ? spec.price : (this.data.g && this.data.g.price);
    return Math.round((Number(raw) || 0) * 100);
  },
  // 选中型号的可售数量：型号单独管库存，不分规格时用商品库存
  stockOf() {
    const spec = this.selected();
    const raw = spec ? spec.stock : (this.data.g && this.data.g.stock);
    return Math.max(0, Math.min(999, Number(raw) || 0));
  },
  stockTextOf(target) {
    const n = Math.max(0, Number(target && target.stock) || 0);
    return n > 0 ? '充足 · ' + n + ' 件' : '暂时缺货';
  },
  // 选中规格：价格 / 库存 / 重量 / 数量上限都切到该型号
  chooseSpec(e) {
    const id = String(e.currentTarget.dataset.id || '');
    const spec = (this.data.specs || []).find(s => s.id === id);
    if (!spec || id === this.data.specId) return;
    const stock = Math.max(0, Math.min(999, Number(spec.stock) || 0));
    const qty = Math.max(1, Math.min(stock || 1, Number(this.data.qty) || 1));
    this.setData({
      specId: id,
      specName: spec.name,
      priceText: money(spec.price),
      stockText: this.stockTextOf(spec),
      weightText: this.goodsWeightText(spec),
      totalWeightText: this.goodsTotalWeightText(spec, qty),
      soldOut: !(stock > 0),
      qty
    });
  },

  // 单件重量（kg）：传进来的型号 / 商品自填重量 > 商品本身 > 后台「默认单件重量」
  unitWeightOf(target) {
    const pick = t => (t && t.weight !== '' && t.weight != null ? Number(t.weight) : NaN);
    let kg = pick(target);
    if (!Number.isFinite(kg)) kg = pick(this.data.g);
    if (!Number.isFinite(kg)) {
      const def = Number(site.get('shipping.defaultWeight'));
      kg = Number.isFinite(def) && def > 0 ? def : 1;
    }
    return kg;
  },
  // 商品重量展示：商品自填重量优先，未填写时跟随后台「默认单件重量」
  goodsWeightText(g) {
    return (Math.round(this.unitWeightOf(g) * 1000) / 1000) + ' kg';
  },
  // 按当前选择的数量算合计重量：重量计费时买家能直接看到这一单有多重
  goodsTotalWeightText(g, count) {
    const one = this.unitWeightOf(g);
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

  // 详情页数量增减：1 – min(库存, 999)，有规格时按选中型号的库存
  maxQty() {
    return this.stockOf() || 1;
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
    this.setData({ qty: next, totalWeightText: this.goodsTotalWeightText(this.selected() || g, next) });
  },

  // 加购 / 立即购买时带上快照（型号、价格、库存、重量都以选中型号为准）
  cartItem(g, count) {
    const spec = this.selected();
    const src = spec || g;
    return {
      id: g.id, name: g.name, count, checked: true,
      em: g.em, bg: g.bg, image: g.image || '',
      specId: spec ? spec.id : '',
      specName: spec ? spec.name : '',
      price: Number(src.price), stock: Math.max(0, Number(src.stock) || 0),
      weight: src.weight === '' || src.weight == null ? '' : Number(src.weight)
    };
  },

  addToCart() {
    const g = this.data.g;
    if (!g) return;
    if (this.data.soldOut || this.stockOf() <= 0) { wx.showToast({ title: '暂时缺货', icon: 'none' }); return; }
    const app = getApp();
    const item = this.cartItem(g, Math.max(1, Math.min(this.maxQty(), Number(this.data.qty) || 1)));
    // 同一商品不同型号在购物车里是两行，合并时按「商品 + 型号」找
    const it = app.globalData.cart.find(x => x.id === item.id && String(x.specId || '') === String(item.specId || ''));
    if (it) {
      it.count = Math.min(this.maxQty(), (Number(it.count) || 0) + item.count);
      it.price = item.price;
      it.stock = item.stock;
      it.specName = item.specName;
    } else {
      app.globalData.cart.push(item);
    }
    app.saveCart();
    wx.showToast({ title: '已加入购物车', icon: 'success' });
  },

  buyNow() {
    const g = this.data.g;
    if (!g || this.data.soldOut || this.stockOf() <= 0) return;
    const item = this.cartItem(g, Math.max(1, Math.min(this.maxQty(), Number(this.data.qty) || 1)));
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
