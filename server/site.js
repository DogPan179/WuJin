// 小程序端文案与图片：唯一字段清单、默认值与校验
// 商家后台「文案与图片」直接读取本文件的 schema，小程序端 utils/site.js 使用同一份默认值。
const SITE_GROUPS = [
  {
    key: 'brand', label: '品牌与首页头部',
    fields: [
      { key: 'brand.name', label: '商城名称', max: 20, default: '五金商城', hint: '首页标题、分享标题默认沿用此名称' },
      { key: 'brand.badge', label: '名称右侧角标', max: 12, default: '正品自营' },
      { key: 'brand.logo', label: 'Logo 文字', max: 4, default: '🔧', hint: '未上传 Logo 图片时显示这段文字/表情' },
      { key: 'brand.logoImage', label: 'Logo 图片', max: 2048, type: 'image', default: '', hint: '建议 1:1 正方形，≤ 2MB' },
      { key: 'brand.searchPlaceholder', label: '首页搜索框提示', max: 30, default: '搜索：冲击钻 / 膨胀螺丝…' }
    ]
  },
  {
    key: 'home', label: '首页横幅与楼层',
    fields: [
      { key: 'home.bannerTitle', label: '横幅主标题', max: 30, default: '满 99 包邮 · 新客立减 10' },
      { key: 'home.bannerSubtitle', label: '横幅副标题', max: 40, default: '工具以旧换新 · 当日 17 点前下单当日发' },
      { key: 'home.bannerCta', label: '横幅按钮文字', max: 12, default: '立即抢购' },
      { key: 'home.bannerImage', label: '横幅配图', max: 2048, type: 'image', default: '', hint: '不填则显示 🧰 图标；建议 1:1 透明底' },
      { key: 'home.hotTitle', label: '热销楼层标题', max: 20, default: '热销推荐' },
      { key: 'home.moreText', label: '热销楼层右侧链接', max: 12, default: '查看全部 ›' },
      { key: 'home.promoTag', label: '商品促销角标', max: 6, default: '限时' },
      { key: 'home.footer', label: '首页底部说明', max: 40, default: '— 已经到底啦 —' },
      { key: 'home.shareTitle', label: '分享标题', max: 40, default: '五金商城 · 满99包邮' }
    ]
  },
  {
    key: 'category', label: '分类页',
    fields: [
      { key: 'category.bannerSubtitle', label: '分类横幅副标题', max: 30, default: '官方质保 · 极速发货' },
      { key: 'category.allChip', label: '「全部」筛选项文字', max: 12, default: '全部' },
      { key: 'category.emptyText', label: '分类空态文字', max: 24, default: '该分类暂无商品' },
      { key: 'category.bannerImage', label: '分类横幅配图', max: 2048, type: 'image', default: '', hint: '不填则显示分类图标' }
    ]
  },
  {
    key: 'goods', label: '商品详情页',
    fields: [
      { key: 'goods.caption', label: '主图标语', max: 30, default: '正 品 行 货 · 官 方 质 保' },
      { key: 'goods.tag1', label: '标签 1', max: 12, default: '正品保障' },
      { key: 'goods.tag2', label: '标签 2', max: 12, default: '顺丰包邮' },
      { key: 'goods.tag3', label: '标签 3', max: 12, default: '48h 发货' },
      { key: 'goods.tag4', label: '标签 4', max: 12, default: '7 天退换' },
      { key: 'goods.shipNote', label: '配送说明', max: 30, default: '满 99 包邮 · 预计 48h 内发出' },
      { key: 'goods.svc1', label: '服务保障 1', max: 16, default: '✓ 品牌授权' },
      { key: 'goods.svc2', label: '服务保障 2', max: 16, default: '✓ 急速退款' },
      { key: 'goods.svc3', label: '服务保障 3', max: 16, default: '✓ 全国联保' },
      { key: 'goods.afterSale', label: '参数表「售后」一行', max: 20, default: '7 天无理由退换' },
      { key: 'goods.descTitle', label: '详情分隔标题', max: 24, default: '— 商品详情与参数 —' },
      { key: 'goods.descPlaceholder', label: '详情图占位文字', max: 30, default: '商品详情图' },
      { key: 'goods.emptyText', label: '商品不存在提示', max: 24, default: '商品不存在或已下架' }
    ]
  },
  {
    key: 'cart', label: '购物车',
    fields: [
      { key: 'cart.store', label: '店铺名称', max: 24, default: '五金优选自营店', hint: '图标 🏪 自动加在前面' },
      { key: 'cart.notice', label: '顶部配送提示', max: 40, default: '满 99 元包邮 · 预计 48 小时内发货' },
      { key: 'cart.emptyText', label: '空购物车文字', max: 20, default: '购物车还是空的' },
      { key: 'cart.emptyBtn', label: '空购物车按钮', max: 12, default: '去逛逛' },
      { key: 'cart.allText', label: '全选文字', max: 8, default: '全选' },
      { key: 'cart.checkTip', label: '未勾选商品提示', max: 20, default: '请勾选商品' },
      { key: 'cart.settleText', label: '结算按钮文字', max: 12, default: '去结算' },
      { key: 'cart.removeConfirm', label: '删除确认文案', max: 40, default: '确定删除该商品吗？' }
    ]
  },
  {
    key: 'checkout', label: '结算与下单',
    fields: [
      { key: 'checkout.addrEmpty', label: '未选地址标题', max: 20, default: '请添加收货地址' },
      { key: 'checkout.addrEmptySub', label: '未选地址说明', max: 40, default: '下单前需填写快递收货信息' },
      { key: 'checkout.delivery', label: '配送方式说明', max: 30, default: '普通快递 · 48h 内发货' },
      { key: 'checkout.freeShippingNote', label: '包邮说明', max: 20, default: '满 99 包邮' },
      { key: 'checkout.remarkPlaceholder', label: '留言输入占位', max: 30, default: '选填，建议与卖家协商一致' },
      { key: 'checkout.payNote', label: '支付方式说明', max: 60, default: '微信支付 · 支持零钱与银行卡' },
      { key: 'checkout.privacyLead', label: '协议提示（前段）', max: 60, default: '提交订单前请阅读并同意' },
      { key: 'checkout.privacyTail', label: '协议提示（后段）', max: 160, default: '。我们将仅为订单履约与快递配送使用收货人姓名、手机号与收货地址，不会用于营销或提供给无关第三方。' }
    ]
  },
  {
    key: 'shipping', label: '运费设置',
    fields: [
      { key: 'shipping.chargeMode', label: '计费方式', type: 'select', max: 8, default: 'weight',
        options: [
          { value: 'weight', label: '按重量计费（首重+续重，推荐）' },
          { value: 'goods', label: '按件计费（商品运费）' },
          { value: 'distance', label: '按公里计费（同城配送）' }
        ],
        hint: '默认按重量：商品重量 × 数量累加成整单总重，按首重+续重收费；按件：沿用每件商品的运费；按公里：按收货点与发货地的距离阶梯收费' },
      { key: 'shipping.delivery', label: '配送方式', type: 'select', max: 8, default: 'both',
        options: [
          { value: 'both', label: '快递 + 自提（买家自选）' },
          { value: 'express', label: '仅快递配送' },
          { value: 'pickup', label: '仅到店自提' }
        ],
        hint: '自提订单不收取运费；选择「仅快递」或「仅自提」时结算页只显示这一种方式' },
      { key: 'shipping.defaultWeight', label: '默认单件重量（kg）', max: 6, default: '1',
        pattern: '^\\d{1,3}(?:\\.\\d{1,3})?$', patternError: '重量需为 0–999 之间的数字，最多三位小数',
        hint: '按重量计费时，商品未填写重量的按此重量计算（0 表示不计重量）' },
      { key: 'shipping.weightBase', label: '首重重量（kg）', max: 6, default: '2',
        pattern: '^\\d{1,3}(?:\\.\\d{1,3})?$', patternError: '首重需为 0–999 之间的数字，最多三位小数',
        hint: '总重量不超过首重时只收首重运费；商品重量会自动累加' },
      { key: 'shipping.weightBaseFee', label: '首重运费（元）', max: 8, default: '8',
        pattern: '^\\d{1,5}(?:\\.\\d{1,2})?$', patternError: '首重运费需为 0–99999 之间的数字，最多两位小数',
        hint: '首重以内的运费，如「2kg 以内 8 元」填 2 和 8' },
      { key: 'shipping.weightStep', label: '续重单位（kg）', max: 6, default: '1',
        pattern: '^\\d{1,3}(?:\\.\\d{1,3})?$', patternError: '续重单位需为 0–999 之间的数字，最多三位小数',
        hint: '超出首重的部分，按此单位向上取整计数（填 0 按 1kg 处理）' },
      { key: 'shipping.weightStepFee', label: '每续重单位运费（元）', max: 8, default: '2',
        pattern: '^\\d{1,5}(?:\\.\\d{1,2})?$', patternError: '续重运费需为 0–99999 之间的数字，最多两位小数',
        hint: '每满一个续重单位加收的运费，如「2kg 以内 8 元、每多 1kg 加 2 元」填 1 和 2' },
      { key: 'shipping.originLng', label: '发货地经度', max: 12, default: '', optional: true,
        pattern: '^-?\\d{1,3}(?:\\.\\d{1,6})?$', patternError: '经度需为 -180 到 180 之间的数字',
        hint: '按公里计费时用于计算距离；点右侧「📍 当前位置」可自动填写' },
      { key: 'shipping.originLat', label: '发货地纬度', max: 12, default: '', optional: true,
        pattern: '^-?\\d{1,2}(?:\\.\\d{1,6})?$', patternError: '纬度需为 -90 到 90 之间的数字',
        hint: '与发货地经度成对填写，填 0 或留空表示未设置' },
      { key: 'shipping.tiers', label: '公里阶梯', type: 'textarea', max: 300, default: '', optional: true,
        pattern: '^$|^\\s*\\d{1,3}(?:\\.\\d)?\\s*[=:：,，]\\s*\\d{1,6}(?:\\.\\d{1,2})?\\s*(?:\\r?\\n\\s*\\d{1,3}(?:\\.\\d)?\\s*[=:：,，]\\s*\\d{1,6}(?:\\.\\d{1,2})?\\s*)*$',
        patternError: '每行格式为「公里数=运费」，如 3=8；公里数最多 1 位小数，运费最多 2 位小数',
        hint: '每行一条，按公里数从小到大，如 3=8 / 5=12 / 10=20，表示不超过该公里数时收该运费' },
      { key: 'shipping.extraPerKm', label: '超出最远档每公里加价（元）', max: 8, default: '0',
        pattern: '^\\d{1,5}(?:\\.\\d{1,2})?$', patternError: '加价需为 0–99999 之间的数字，最多两位小数',
        hint: '超出阶梯表最后一档后，每多 1 公里加收；填 0 表示超出后不再加价' },
      { key: 'shipping.maxFee', label: '运费封顶（元）', max: 8, default: '0',
        pattern: '^\\d{1,5}(?:\\.\\d{1,2})?$', patternError: '封顶金额需为 0–99999 之间的数字，最多两位小数',
        hint: '按公里 / 按重量计费的最高运费；填 0 表示不封顶' },
      { key: 'shipping.distanceFactor', label: '里程系数', max: 6, default: '1.2',
        pattern: '^[1-9](?:\\.\\d{1,2})?$', patternError: '里程系数需为 1–9.99 之间的数字，最多两位小数',
        hint: '直线距离 × 系数 = 计费里程，用于补偿绕行，常用 1.2–1.5' },
      { key: 'shipping.defaultFee', label: '默认运费（元/件商品）', max: 8, default: '8',
        pattern: '^\\d{1,5}(?:\\.\\d{1,2})?$', patternError: '默认运费需为 0–99999 之间的数字，最多两位小数',
        hint: '按件计费时，商品未单独设置运费使用；单个商品只收一次，多件不加倍' },
      { key: 'shipping.freeThreshold', label: '免运费金额（元）', max: 8, default: '99',
        pattern: '^\\d{1,5}(?:\\.\\d{1,2})?$', patternError: '免运费金额需为 0–99999 之间的数字，最多两位小数',
        hint: '商品合计（不含运费）达到该金额时，快递订单整单免运费，三种计费方式都生效；自提订单始终免运费；填 0 表示快递不设免运费' }
    ]
  },
  {
    key: 'orders', label: '订单列表',
    fields: [
      { key: 'orders.store', label: '店铺名称', max: 24, default: '五金优选自营店' },
      { key: 'orders.tabAll', label: '「全部」标签文字', max: 10, default: '全部' },
      { key: 'orders.emptyText', label: '空订单文字', max: 30, default: '暂无{tab}订单', hint: '{tab} 会替换为当前标签文字（如「待付款」）' },
      { key: 'orders.remindTip', label: '提醒发货提示', max: 30, default: '已催单，商家会尽快发货' },
      { key: 'orders.logisticsTip', label: '查看物流提示', max: 40, default: '查看物流' },
      { key: 'orders.reviewTip', label: '评价提示', max: 30, default: '评价订单' }
    ]
  },
  {
    key: 'status', label: '订单状态文字',
    fields: [
      { key: 'status.pending', label: '待付款', max: 10, default: '待付款' },
      { key: 'status.paid', label: '待发货', max: 10, default: '待发货' },
      { key: 'status.shipped', label: '待收货', max: 10, default: '待收货' },
      { key: 'status.done', label: '已完成', max: 10, default: '已完成' },
      { key: 'status.refunding', label: '退款中', max: 10, default: '退款中' },
      { key: 'status.refunded', label: '已退款', max: 10, default: '已退款' },
      { key: 'status.closed', label: '已取消', max: 10, default: '已取消' }
    ]
  },
  {
    key: 'mine', label: '个人中心',
    fields: [
      { key: 'mine.userName', label: '默认用户名', max: 20, default: '五金商城用户' },
      { key: 'mine.couponBadge', label: '优惠券角标', max: 12, default: '2 张可用' },
      { key: 'mine.couponTip', label: '优惠券点击提示', max: 30, default: '暂无可用优惠券' },
      { key: 'mine.aboutTitle', label: '「关于我们」标题', max: 20, default: '关于五金商城' },
      { key: 'mine.aboutText', label: '「关于我们」内容', max: 200, default: '五金商城 · 品牌工具与五金配件直供' },
      { key: 'mine.version', label: '页面底部版本行', max: 40, default: 'v1.0.0' }
    ]
  },
  {
    key: 'pay', label: '支付结果',
    fields: [
      { key: 'pay.successTitle', label: '支付成功标题', max: 12, default: '支付成功' },
      { key: 'pay.failTitle', label: '支付未完成标题', max: 12, default: '支付未完成' },
      { key: 'pay.shipTip', label: '发货时间提示', max: 40, default: '商家将在 48 小时内发货，请保持电话畅通' },
      { key: 'pay.mockNote', label: '模拟支付说明', max: 30, default: '模拟支付，未发生扣款' },
      { key: 'pay.realNote', label: '微信支付说明', max: 20, default: '微信支付' },
      { key: 'pay.disabledNote', label: '未启用支付说明', max: 20, default: '暂未启用支付' }
    ]
  },
  {
    key: 'search', label: '搜索页',
    fields: [
      { key: 'search.placeholder', label: '搜索框占位', max: 30, default: '搜索商品名称，如：电锤' },
      { key: 'search.btn', label: '搜索按钮文字', max: 8, default: '搜索' },
      { key: 'search.historyTitle', label: '搜索历史标题', max: 12, default: '搜索历史' },
      { key: 'search.clearText', label: '清空历史文字', max: 8, default: '🗑 清空' },
      { key: 'search.hotTitle', label: '热门搜索标题', max: 20, default: '热门搜索（按销量）' },
      { key: 'search.countText', label: '结果统计', max: 30, default: '“{kw}” 共找到 {n} 件相关商品', hint: '{kw} 关键词，{n} 结果数量' },
      { key: 'search.emptyText', label: '搜索空态文字', max: 24, default: '没有找到相关商品，换个词试试' }
    ]
  },
  {
    key: 'shop', label: '客服',
    fields: [
      { key: 'shop.servicePhone', label: '客服电话', max: 20, default: '400-000-0000', hint: '手机号或 400 号码，支持数字与 - + ( ) 空格；「客服设置」页同样可改',
        pattern: '^[0-9+\\-() ]{5,20}$', patternError: '客服电话 只能由 5–20 位数字与空格 + - ( ) 组成' },
      // 提示前缀默认为空，允许后台清空（optional：空串合法）
      { key: 'shop.serviceTipPrefix', label: '客服提示前缀', max: 20, default: '', optional: true, hint: '显示在客服电话前面的文字，如「客服电话：」；留空表示只显示号码' }
    ]
  }
];

const SITE_FIELDS = [];
SITE_GROUPS.forEach(group => {
  group.fields.forEach(field => {
    const def = Object.assign({ type: 'text' }, field, { group: group.key, groupLabel: group.label });
    // pattern 只在加载时编译一次；源码保留在字段上，供 schema 透出给后台做即时校验
    if (def.pattern) def.re = new RegExp(def.pattern);
    SITE_FIELDS.push(def);
  });
});

const SITE_MAP = {};
SITE_FIELDS.forEach(field => { SITE_MAP[field.key] = field; });

const SITE_DEFAULTS = {};
SITE_FIELDS.forEach(field => { SITE_DEFAULTS[field.key] = field.default; });

const SITE_IMAGE_KEYS = SITE_FIELDS.filter(field => field.type === 'image').map(field => field.key);

const TIER_RE = /^(\d{1,3})(?:\.(\d))?\s*[=:：,，]\s*(\d{1,6}(?:\.\d{1,2})?)$/;

// 按书写顺序解析阶梯行；无法识别的行以 null 占位，交给 tiersProblem 报错
function tierLines(raw) {
  return String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').split('\n')
    .map(line => line.trim()).filter(Boolean)
    .map(line => {
      const m = line.match(TIER_RE);
      if (!m) return null;
      const km = Number(m[1] + (m[2] ? '.' + m[2] : ''));
      const fee = Math.round(Number(m[3]) * 100);
      if (!(km > 0) || !Number.isSafeInteger(fee) || fee < 0 || fee > 100000000) return null;
      return { km, fee };
    });
}

// 公里阶梯：「3=8」每行一条，按公里数升序返回；无法识别的行忽略
function parseTiers(raw) {
  return tierLines(raw).filter(Boolean).sort((a, b) => a.km - b.km);
}

// 阶梯表是否合法：非空时必须每行都能解析，且公里数严格递增、运费不递减（后台保存时用它拦住写错的表）
function tiersProblem(raw) {
  const src = String(raw == null ? '' : raw).trim();
  if (!src) return '';
  const rows = tierLines(src);
  if (!rows.length || rows.some(row => !row)) return '公里阶梯格式不对，每行应为「公里数=运费」，如 3=8（公里数最多 1 位小数，运费最多 2 位小数）';
  if (!/^[\d.\s=:：,，]*$/.test(src)) return '公里阶梯里有无法识别的字符，格式应为「公里数=运费」，如 3=8';
  for (let i = 1; i < rows.length; i += 1) {
    if (rows[i].km <= rows[i - 1].km) return '公里阶梯的公里数要从小到大且不重复';
    if (rows[i].fee < rows[i - 1].fee) return '公里阶梯的运费不能比上一档更便宜';
  }
  return '';
}

const HF_RE = 6371; // 地球平均半径（公里）
const toRad = d => d * Math.PI / 180;
// 两点间大圆距离（公里）
function haversineKm(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * HF_RE * Math.asin(Math.min(1, Math.sqrt(h)));
}
// 计费里程 = 直线距离 × 里程系数（默认 1.2，补偿实际绕行），保留两位小数
function billableKm(rawKm, values) {
  const direct = Number(rawKm);
  if (!Number.isFinite(direct) || direct < 0) return 0;
  const factor = Number((values || {})['shipping.distanceFactor']);
  const ratio = Number.isFinite(factor) && factor > 0 ? factor : 1.2;
  return Math.round(Math.min(direct, 100000) * ratio * 100) / 100;
}
// 按公里阶梯求运费（分）；超出最后一档按 extraPerKm 累加，maxFee 为封顶
function distanceFee(rawKm, values) {
  const v = values || {};
  const tiers = parseTiers(v['shipping.tiers']);
  const fee = Number(v['shipping.defaultFee']);
  const fallback = Number.isFinite(fee) && fee >= 0 ? Math.round(fee * 100) : 800;
  const km = Number(rawKm);
  if (!tiers.length) return fallback;
  if (!Number.isFinite(km) || km < 0) return fallback;
  const hit = tiers.find(t => km <= t.km + 1e-9);
  let cents;
  if (hit) cents = hit.fee;
  else {
    const last = tiers[tiers.length - 1];
    const extra = Number(v['shipping.extraPerKm']);
    const perKm = Number.isFinite(extra) && extra > 0 ? Math.round(extra * 100) : 0;
    cents = last.fee + Math.ceil(km - last.km - 1e-9) * perKm;
  }
  const cap = Number(v['shipping.maxFee']);
  if (Number.isFinite(cap) && cap > 0) cents = Math.min(cents, Math.round(cap * 100));
  return Math.max(0, Math.min(cents, 100000000));
}

// 按重量（顺丰式首重+续重）求运费（分）：总重量不超过首重只收首重运费，
// 超出部分按续重单位向上取整计数；maxFee>0 封顶。第二参数可为扁平 values，也可为 { values }。
function weightFee(totalKg, cfg) {
  const v = cfg && cfg.values && typeof cfg.values === 'object' ? cfg.values : (cfg || {});
  const kg = Math.round(Number(totalKg) * 1000) / 1000;
  const pick = (key, fallback) => {
    const n = Number(v[key]);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  const baseKg = pick('shipping.weightBase', 2) || 1;
  const baseFee = Math.round(pick('shipping.weightBaseFee', 8) * 100);
  const stepKg = pick('shipping.weightStep', 1) || 1;
  const stepFee = Math.round(pick('shipping.weightStepFee', 2) * 100);
  let cents = baseFee;
  if (Number.isFinite(kg) && kg > baseKg + 1e-9) {
    cents = baseFee + Math.ceil((kg - baseKg) / stepKg - 1e-9) * stepFee;
  }
  const cap = Number(v['shipping.maxFee']);
  if (Number.isFinite(cap) && cap > 0) cents = Math.min(cents, Math.round(cap * 100));
  return Math.max(0, Math.min(Math.round(cents), 100000000));
}

// 'brand.name' → 'brandName'，小程序端 setData 用的键名
const camel = key => key.split('.').map((part, i) => i ? part[0].toUpperCase() + part.slice(1) : part).join('');

function siteValues(db) {
  const stored = db && db.site && typeof db.site === 'object' && !Array.isArray(db.site) ? db.site : {};
  const values = Object.assign({}, SITE_DEFAULTS);
  Object.keys(values).forEach(key => {
    if (typeof stored[key] === 'string') values[key] = stored[key];
  });
  return values;
}

function sitePayload(db) {
  return {
    values: siteValues(db),
    images: SITE_IMAGE_KEYS,
    updatedAt: db && typeof db.siteUpdatedAt === 'string' ? db.siteUpdatedAt : ''
  };
}

function siteSchema() {
  return {
    groups: SITE_GROUPS.map(group => ({
      key: group.key,
      label: group.label,
      fields: group.fields.map(field => ({
        key: field.key,
        label: field.label,
        hint: field.hint || '',
        type: field.type || 'text',
        max: field.max,
        default: field.default,
        pattern: field.pattern || '',
        patternError: field.patternError || '',
        optional: !!field.optional,
        options: Array.isArray(field.options) ? field.options.map(o => ({ value: o.value, label: o.label })) : []
      }))
    }))
  };
}

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

// 坐标字段的取值范围（正则只能限位数，超出半球的数值要再算一次）
const GEO_RANGE = { 'shipping.originLng': [-180, 180], 'shipping.originLat': [-90, 90] };

// 只接受 schema 内字段；返回 { values } 或 { error }
function validateSiteValues(body, canonicalImage) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: '请求体必须为对象' };
  const keys = Object.keys(body);
  if (!keys.length) return { error: '没有需要保存的配置' };
  const values = {};
  for (const key of keys) {
    const field = SITE_MAP[key];
    if (!field) return { error: '存在无法识别的配置项：' + key.slice(0, 64) };
    const raw = body[key];
    if (typeof raw !== 'string') return { error: field.label + ' 必须为文本' };
    if (field.type === 'image') {
      const value = raw.trim();
      if (!value) { values[key] = ''; continue; }
      const canonical = canonicalImage(value);
      if (!canonical) return { error: field.label + ' 需要本站上传的图片或 HTTPS 图片地址' };
      values[key] = canonical;
      continue;
    }
    const value = raw.replace(/\r\n?/g, '\n').trim();
    if (field.type === 'select' && value) {
      if (!(field.options || []).some(o => o.value === value)) return { error: field.label + ' 选项无效' };
      values[key] = value;
      continue;
    }
    if (!value) {
      if (field.optional) { values[key] = ''; continue; }
      return { error: field.label + ' 不能留空' };
    }
    if (value.length > field.max) return { error: field.label + ' 最多 ' + field.max + ' 个字符' };
    if (CONTROL_CHARS.test(value)) return { error: field.label + ' 含有不可用字符' };
    if (field.re && !field.re.test(value)) return { error: field.patternError || field.label + ' 格式不正确' };
    const range = GEO_RANGE[field.key];
    if (range) {
      const num = Number(value);
      if (!Number.isFinite(num) || num < range[0] || num > range[1]) return { error: field.patternError || field.label + ' 超出范围' };
    }
    if (field.key === 'shipping.tiers') {
      const why = tiersProblem(value);
      if (why) return { error: why };
    }
    values[key] = value;
  }
  return { values };
}

module.exports = {
  SITE_GROUPS, SITE_FIELDS, SITE_DEFAULTS, SITE_IMAGE_KEYS, SITE_MAP,
  camel, siteValues, sitePayload, siteSchema, validateSiteValues,
  parseTiers, tiersProblem, haversineKm, billableKm, distanceFee, weightFee
};
