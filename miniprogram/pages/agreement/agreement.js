const legal = require('../../utils/legal');

Page({
  data: {
    meta: legal.META,
    sections: legal.AGREEMENT_SECTIONS
  },

  openPrivacy() { wx.navigateTo({ url: '/pages/privacy/privacy' }); }
});
