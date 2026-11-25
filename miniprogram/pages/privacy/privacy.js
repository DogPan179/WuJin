const legal = require('../../utils/legal');

Page({
  data: {
    meta: legal.META,
    items: legal.PRIVACY_ITEMS,
    sections: legal.PRIVACY_SECTIONS
  },

  openAgreement() { wx.navigateTo({ url: '/pages/agreement/agreement' }); }
});
