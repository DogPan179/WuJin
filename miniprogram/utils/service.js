// 客服入口：微信客服会话（button open-type="contact"）+ 拨打商家电话
// 电话取自商家后台文案 shop.servicePhone，未配置时给出提示而不是拨空号
const site = require('./site');

function phone() {
  const p = String(site.get('shop.servicePhone') || '').trim();
  return /^[0-9+\-() ]{5,20}$/.test(p) ? p : '';
}

// 拨打客服电话；返回 Promise<boolean> 是否已发起拨号
function call() {
  const num = phone();
  if (!num) {
    wx.showToast({ title: '客服电话未配置', icon: 'none' });
    return Promise.resolve(false);
  }
  return new Promise(resolve => {
    wx.makePhoneCall({
      phoneNumber: num,
      success: () => resolve(true),
      fail: () => resolve(false)
    });
  });
}

function tipText() {
  const num = phone();
  return num ? '客服电话：' + num : '客服电话未配置';
}

module.exports = { phone, call, tipText };
