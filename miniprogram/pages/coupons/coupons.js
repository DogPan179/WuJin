// 优惠券：领券中心（可领取）+ 我的券（未使用 / 已使用 / 已过期）
const api = require('../../utils/api');
const site = require('../../utils/site');

function money(n) { return Number(n || 0).toFixed(2); }

const TABS = [
  { k: 'claim', t: '可领取' },
  { k: 'unused', t: '未使用' },
  { k: 'used', t: '已使用' },
  { k: 'expired', t: '已过期' }
];

const EMPTY = {
  claim: '暂无可领取的优惠券',
  unused: '暂无可用优惠券，去领券中心看看',
  used: '还没有使用过优惠券',
  expired: '没有已过期的优惠券'
};

// 券面文案：满减显示金额，折扣券显示减免比例（后台按「减免百分比」录入）
function faceText(c) {
  return c.type === 'percent' ? ('减' + (Number(c.percent) || 0) + '%') : '¥' + money(c.amount);
}

function ruleText(c) {
  const threshold = Number(c.threshold) || 0;
  return threshold > 0 ? '满 ' + money(threshold) + ' 元可用' : '无门槛使用';
}

Page({
  data: {
    tabs: TABS,
    tab: 'claim',
    loading: true,
    claim: [],
    mine: { unused: [], used: [], expired: [] },
    counts: { claim: 0, unused: 0, used: 0, expired: 0 },
    shown: [],
    emptyText: EMPTY.claim,
    s: {}
  },

  onLoad() {
    this.applySite();
    site.load().then(() => this.applySite()).catch(() => {});
  },

  onShow() {
    this.load();
  },

  applySite() {
    this.setData({ s: site.snapshot() });
  },

  load() {
    this.setData({ loading: true });
    Promise.all([api.listCoupons(), api.listMyCoupons()]).then(res => {
      const coupons = res[0] || [];
      const mineAll = res[1] || [];
      const claim = coupons.map(c => Object.assign({}, c, {
        faceText: faceText(c),
        ruleText: ruleText(c),
        validity: c.endAt ? ('有效期至 ' + c.endAt) : '长期有效',
        leftText: '剩余 ' + (Number(c.remain) || 0) + ' / ' + (Number(c.total) || 0) + ' 张',
        done: c.claimedByMe === true,
        soldOut: !c.claimedByMe && (Number(c.remain) || 0) <= 0
      }));
      const mine = { unused: [], used: [], expired: [] };
      mineAll.forEach(uc => {
        const key = uc.status === 'used' ? 'used' : (uc.status === 'expired' ? 'expired' : 'unused');
        mine[key].push(Object.assign({}, uc, {
          faceText: faceText(uc),
          ruleText: ruleText(uc),
          validity: uc.endAt ? ('有效期至 ' + uc.endAt) : '长期有效'
        }));
      });
      this.setData({
        loading: false,
        claim,
        mine,
        counts: {
          claim: claim.filter(c => !c.done && !c.soldOut).length,
          unused: mine.unused.length,
          used: mine.used.length,
          expired: mine.expired.length
        }
      });
      this.applyTab(this.data.tab);
    }).catch(err => {
      this.setData({ loading: false, claim: [], mine: { unused: [], used: [], expired: [] } });
      this.applyTab(this.data.tab);
      wx.showToast({ title: err.message || '优惠券加载失败', icon: 'none' });
    });
  },

  switchTab(e) {
    this.applyTab(e.currentTarget.dataset.k);
  },

  applyTab(k) {
    const tab = k || 'claim';
    this.setData({
      tab,
      shown: tab === 'claim' ? this.data.claim : (this.data.mine[tab] || []),
      emptyText: EMPTY[tab]
    });
  },

  claim(e) {
    const { id, done, sold } = e.currentTarget.dataset;
    if (done || sold) return;
    wx.showLoading({ title: '领取中', mask: true });
    api.claimCoupon(id).then(() => {
      wx.hideLoading();
      wx.showToast({ title: '领取成功', icon: 'success' });
      this.load();
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: err.message || '领取失败', icon: 'none' });
    });
  },

  useNow() {
    wx.switchTab({ url: '/pages/index/index' });
  }
});
