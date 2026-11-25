// 正式后端 HTTPS 源（不带结尾斜杠），必须与微信公众平台「request 合法域名」完全一致。
// 留空则使用本地离线数据；填写后商品、订单、支付全部走后端（含真实微信支付）。
const apiBase = 'https://zxwjddgj.work';
module.exports = { apiBase, useMock: !apiBase, mockPayDelay: 1500 };
