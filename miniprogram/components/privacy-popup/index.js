const privacy = require('../../utils/privacy');
const legal = require('../../utils/legal');

Component({
  properties: {
    show: { type: Boolean, value: false },
    // 当前收集场景说明，例如“新增收货地址”“提交订单”
    scene: { type: String, value: '' }
  },

  data: {
    appName: legal.META.appName,
    version: legal.META.version
  },

  methods: {
    noop() {},

    openAgreement() {
      wx.navigateTo({ url: '/pages/agreement/agreement' });
    },

    openPrivacy() {
      wx.navigateTo({ url: '/pages/privacy/privacy' });
    },

    agree() {
      privacy.agree();
      privacy.settle(true);
      this.triggerEvent('agree');
    },

    disagree() {
      privacy.settle(false);
      this.triggerEvent('disagree');
    }
  }
});
