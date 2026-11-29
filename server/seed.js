/* ---------- 种子数据（与商家后台初始数据同源） ---------- */
const SEED_CATS = [
  { id: 'c1', key: 'power_tools', name: '电动工具', icon: '⚡', bg: '#FFF1E6', on: true },
  { id: 'c2', key: 'hand_tools',  name: '手动工具', icon: '🪛', bg: '#EAF3FF', on: true },
  { id: 'c3', key: 'fasteners',   name: '五金配件', icon: '🔩', bg: '#EFFFED', on: true },
  { id: 'c4', key: 'plumbing',    name: '管阀水暖', icon: '🚿', bg: '#FFF7E0', on: true },
  { id: 'c5', key: 'electrical',  name: '电气电工', icon: '💡', bg: '#FFF0F0', on: true },
  { id: 'c6', key: 'safety',      name: '劳保安防', icon: '🦺', bg: '#F0F0FF', on: true },
  { id: 'c7', key: 'paint',       name: '油漆涂料', icon: '🎨', bg: '#FDF4E7', on: true },
  { id: 'c8', key: 'materials',   name: '建材辅料', icon: '🧱', bg: '#EEF6FF', on: true }
];
const SEED_GOODS = [
  { id: 'WJ-0001', name: '博世 13mm 电锤冲击钻 两用三功能 GSB600RE', cat: 'power_tools', price: 399, old: 459, stock: 236, sales: 23410, tags: ['自营', '包邮'], em: '🪛', bg: '#E8F1FF', hot: true, on: true },
  { id: 'WJ-0002', name: '威克士 20V 无刷锂电钻 WUX263 双电池', cat: 'power_tools', price: 329, old: 399, stock: 120, sales: 8620, tags: ['自营', '48h发货'], em: '⚙️', bg: '#EAF3FF', hot: true, on: true },
  { id: 'WJ-0003', name: '东成 850W 角磨机 S1J-FF-850 工业级', cat: 'power_tools', price: 168, old: 199, stock: 430, sales: 5120, tags: ['次日达'], em: '🌀', bg: '#FFF3E0', hot: true, on: true },
  { id: 'WJ-0004', name: '1400W 电动切割机 金属钢材专用 12寸', cat: 'power_tools', price: 289, old: 339, stock: 86, sales: 2103, tags: ['包邮'], em: '🪚', bg: '#EAF3FF', hot: false, on: true },
  { id: 'WJ-0005', name: '304 不锈钢膨胀螺丝 M8×100（100 支装）', cat: 'fasteners', price: 19.9, old: 25.9, stock: 1892, sales: 86500, tags: ['热销', '次日达'], em: '🔩', bg: '#FFF3E0', hot: true, on: true },
  { id: 'WJ-0006', name: '十字沉头自攻螺丝 M4×20 黑色（500 支）', cat: 'fasteners', price: 16.8, old: 21.8, stock: 2300, sales: 42100, tags: ['包邮'], em: '🪛', bg: '#F3EFFF', hot: false, on: true },
  { id: 'WJ-0007', name: '10m 钢卷尺 自动锁止 防摔工程款', cat: 'hand_tools', price: 15.8, old: 19.9, stock: 6, sales: 41020, tags: ['爆款'], em: '📏', bg: '#E9FBEE', hot: true, on: true },
  { id: 'WJ-0008', name: '棘轮两用扳手套装 8-24mm 12 件', cat: 'hand_tools', price: 69, old: 89, stock: 340, sales: 6210, tags: ['自营'], em: '🔧', bg: '#EEF6FF', hot: false, on: true },
  { id: 'WJ-0009', name: 'PPR 热熔球阀 4分 加厚铜芯 双内丝', cat: 'plumbing', price: 12.5, old: 16, stock: 760, sales: 19800, tags: ['热销'], em: '🚿', bg: '#EAF9EF', hot: true, on: true },
  { id: 'WJ-0010', name: 'PPR 等径弯头 4分 90° 10 只装', cat: 'plumbing', price: 9.9, old: 13.5, stock: 1500, sales: 15200, tags: ['包邮'], em: '🚰', bg: '#EAF3FF', hot: false, on: true },
  { id: 'WJ-0011', name: '电工绝缘胶带 阻燃 PVC 黑 5 卷装', cat: 'electrical', price: 9.9, old: 12.8, stock: 540, sales: 33760, tags: ['热销', '自营'], em: '⚡', bg: '#F3EFFF', hot: true, on: true },
  { id: 'WJ-0012', name: 'LED 灯泡 E27 白光 12W 深度防频闪（2 只）', cat: 'electrical', price: 18.8, old: 24.9, stock: 980, sales: 12400, tags: ['次日达'], em: '💡', bg: '#FFF7E0', hot: false, on: true },
  { id: 'WJ-0013', name: '防滑耐磨劳保手套 加厚乳胶点塑（12 双）', cat: 'safety', price: 28.8, old: 36, stock: 660, sales: 9800, tags: ['包邮'], em: '🧤', bg: '#EFFFED', hot: false, on: true },
  { id: 'WJ-0014', name: '安全帽 V 型 ABS 工程黄 可调尺码', cat: 'safety', price: 25, old: 32, stock: 420, sales: 3600, tags: ['自营'], em: '⛑️', bg: '#FFF7E0', hot: false, on: true },
  { id: 'WJ-0015', name: '水性防锈漆 白色 2.5kg 环保净味', cat: 'paint', price: 68, old: 85, stock: 0, sales: 4520, tags: ['环保'], em: '🎨', bg: '#FFF0F0', hot: false, on: false },
  { id: 'WJ-0016', name: '瓷砖胶 20kg 强力粘结 防脱落', cat: 'materials', price: 45, old: 55, stock: 300, sales: 7800, tags: ['大件'], em: '🧱', bg: '#EEF6FF', hot: false, on: true }
];
const BUYERS = [
  ['张师傅', '138****6688', '广东省深圳市南山区粤海街道深南大道 9988 号 3 栋 501'],
  ['王工', '139****1200', '广东省深圳市宝安区西乡街道宝源路 12 号工地项目部'],
  ['陈师傅', '137****8899', '广东省东莞市南城区宏图路 66 号建材市场 A12'],
  ['刘女士', '135****0055', '广东省深圳市龙华区民治街道星河传奇 2 栋 1802'],
  ['赵工', '136****7788', '广东省惠州市惠城区三栋镇工业园区 7 号']
];

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const p2 = n => String(n).padStart(2, '0');
function fmtDay(d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
function fmtNow(d) { d = d || new Date(); return fmtDay(d) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()); }

function seedOrders() {
  const rnd = mulberry32(20261030);
  const out = [];
  const today = new Date();
  for (let d = 6; d >= 0; d--) {
    const dt = new Date(today); dt.setDate(today.getDate() - d);
    const day = fmtDay(dt);
    const n = 5 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) {
      const itemCount = 1 + Math.floor(rnd() * 3);
      const items = [];
      let sub = 0;
      for (let j = 0; j < itemCount; j++) {
        const g = SEED_GOODS[Math.floor(rnd() * SEED_GOODS.length)];
        const q = 1 + Math.floor(rnd() * 4);
        items.push({ id: g.id, name: g.name, price: g.price, count: q, em: g.em, bg: g.bg, image: g.image || '' });
        sub += g.price * q;
      }
      // 历史演示订单沿用「满 99 元包邮，否则 8 元」的旧运费口径，与新商品运费互不影响
      const fee = sub >= 99 ? 0 : 8;
      const b = BUYERS[Math.floor(rnd() * BUYERS.length)];
      let status;
      if (d >= 3) status = rnd() < 0.92 ? 'done' : 'closed';
      else if (d >= 1) { const r = rnd(); status = r < 0.72 ? 'done' : (r < 0.86 ? 'shipped' : 'paid'); }
      else { const r = rnd(); status = r < 0.12 ? 'pending' : (r < 0.38 ? 'paid' : (r < 0.68 ? 'shipped' : 'done')); }
      const hh = p2(8 + Math.floor(rnd() * 13));
      const mm = p2(Math.floor(rnd() * 60));
      out.push({
        id: 'WJ' + day.replace(/-/g, '') + String(1000 + out.length),
        status, day, createdAt: day + ' ' + hh + ':' + mm + ':' + p2(Math.floor(rnd() * 60)),
        items, fee, total: Number((sub + fee).toFixed(2)),
        address: { name: b[0], phone: b[1], text: b[2] },
        customerId: 'seed', mode: d <= 1 ? 'mock' : 'v3'
      });
    }
  }
  return out.sort((a, b) => a.createdAt < b.createdAt ? 1 : -1);
}

module.exports = { SEED_CATS, SEED_GOODS, seedOrders, fmtDay, fmtNow };
