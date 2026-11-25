// 离线示例数据：分类 + 商品（图片用色块 + emoji 占位，与 UI 设计稿一致）
const categories = [
  { id: 'c1', key: 'power_tools', name: '电动工具', icon: '⚡', bg: '#FFF1E6' },
  { id: 'c2', key: 'hand_tools',  name: '手动工具', icon: '🪛', bg: '#EAF3FF' },
  { id: 'c3', key: 'fasteners',   name: '五金配件', icon: '🔩', bg: '#EFFFED' },
  { id: 'c4', key: 'plumbing',    name: '管阀水暖', icon: '🚿', bg: '#FFF7E0' },
  { id: 'c5', key: 'electrical',  name: '电气电工', icon: '💡', bg: '#FFF0F0' },
  { id: 'c6', key: 'safety',      name: '劳保安防', icon: '🦺', bg: '#F0F0FF' },
  { id: 'c7', key: 'paint',       name: '油漆涂料', icon: '🎨', bg: '#FDF4E7' },
  { id: 'c8', key: 'materials',   name: '建材辅料', icon: '🧱', bg: '#EEF6FF' }
];

const goods = [
  { id: 'WJ-0001', name: '博世 13mm 电锤冲击钻 两用三功能 GSB600RE', cat: 'power_tools', price: 399.00, old: 459.00, stock: 236, sales: 23410, tags: ['自营', '包邮'], em: '🪛', bg: '#E8F1FF', hot: true },
  { id: 'WJ-0002', name: '威克士 20V 无刷锂电钻 WUX263 双电池', cat: 'power_tools', price: 329.00, old: 399.00, stock: 120, sales: 8620, tags: ['自营', '48h发货'], em: '⚙️', bg: '#EAF3FF', hot: true },
  { id: 'WJ-0003', name: '东成 850W 角磨机 S1J-FF-850 工业级', cat: 'power_tools', price: 168.00, old: 199.00, stock: 430, sales: 5120, tags: ['次日达'], em: '🌀', bg: '#FFF3E0', hot: true },
  { id: 'WJ-0004', name: '1400W 电动切割机 金属钢材专用 12寸', cat: 'power_tools', price: 289.00, old: 339.00, stock: 86, sales: 2103, tags: ['包邮'], em: '🪚', bg: '#EAF3FF', hot: false },
  { id: 'WJ-0005', name: '304 不锈钢膨胀螺丝 M8×100（100 支装）', cat: 'fasteners', price: 19.90, old: 25.90, stock: 1892, sales: 86500, tags: ['热销', '次日达'], em: '🔩', bg: '#FFF3E0', hot: true },
  { id: 'WJ-0006', name: '十字沉头自攻螺丝 M4×20 黑色（500 支）', cat: 'fasteners', price: 16.80, old: 21.80, stock: 2300, sales: 42100, tags: ['包邮'], em: '🪛', bg: '#F3EFFF', hot: false },
  { id: 'WJ-0007', name: '10m 钢卷尺 自动锁止 防摔工程款', cat: 'hand_tools', price: 15.80, old: 19.90, stock: 6, sales: 41020, tags: ['爆款'], em: '📏', bg: '#E9FBEE', hot: true },
  { id: 'WJ-0008', name: '棘轮两用扳手套装 8-24mm 12 件', cat: 'hand_tools', price: 69.00, old: 89.00, stock: 340, sales: 6210, tags: ['自营'], em: '🔧', bg: '#EEF6FF', hot: false },
  { id: 'WJ-0009', name: 'PPR 热熔球阀 4分 加厚铜芯 双内丝', cat: 'plumbing', price: 12.50, old: 16.00, stock: 760, sales: 19800, tags: ['热销'], em: '🚿', bg: '#EAF9EF', hot: true },
  { id: 'WJ-0010', name: 'PPR 等径弯头 4分 90° 10 只装', cat: 'plumbing', price: 9.90, old: 13.50, stock: 1500, sales: 15200, tags: ['包邮'], em: '🚰', bg: '#EAF3FF', hot: false },
  { id: 'WJ-0011', name: '电工绝缘胶带 阻燃 PVC 黑 5 卷装', cat: 'electrical', price: 9.90, old: 12.80, stock: 540, sales: 33760, tags: ['热销', '自营'], em: '⚡', bg: '#F3EFFF', hot: true },
  { id: 'WJ-0012', name: 'LED 灯泡 E27 白光 12W 深度防频闪（2 只）', cat: 'electrical', price: 18.80, old: 24.90, stock: 980, sales: 12400, tags: ['次日达'], em: '💡', bg: '#FFF7E0', hot: false },
  { id: 'WJ-0013', name: '防滑耐磨劳保手套 加厚乳胶点塑（12 双）', cat: 'safety', price: 28.80, old: 36.00, stock: 660, sales: 9800, tags: ['包邮'], em: '🧤', bg: '#EFFFED', hot: false },
  { id: 'WJ-0014', name: '安全帽 V 型 ABS 工程黄 可调尺码', cat: 'safety', price: 25.00, old: 32.00, stock: 420, sales: 3600, tags: ['自营'], em: '⛑️', bg: '#FFF7E0', hot: false },
  { id: 'WJ-0015', name: '水性防锈漆 白色 2.5kg 环保净味', cat: 'paint', price: 68.00, old: 85.00, stock: 0, sales: 4520, tags: ['环保'], em: '🎨', bg: '#FFF0F0', hot: false },
  { id: 'WJ-0016', name: '瓷砖胶 20kg 强力粘结 防脱落', cat: 'materials', price: 45.00, old: 55.00, stock: 300, sales: 7800, tags: ['大件'], em: '🧱', bg: '#EEF6FF', hot: false }
];

// 离线订单种子（orders 页展示用）
const seedOrders = [
  {
    id: 'WJ20261028000088', status: 'shipped', createdAt: '2026-10-28 10:12:03',
    items: [ { id: 'WJ-0005', name: '304 不锈钢膨胀螺丝 M8×100（100 支装）', price: 19.90, count: 5, em: '🔩', bg: '#FFF3E0' } ],
    fee: 0, total: 99.50,
    address: { name: '张师傅', phone: '13800138000', text: '广东省深圳市南山区粤海街道深南大道 9988 号 3 栋 501' }
  },
  {
    id: 'WJ20261025000041', status: 'done', createdAt: '2026-10-25 16:47:21',
    items: [ { id: 'WJ-0007', name: '10m 钢卷尺 自动锁止 防摔工程款', price: 15.80, count: 2, em: '📏', bg: '#E9FBEE' } ],
    fee: 0, total: 31.60,
    address: { name: '张师傅', phone: '13800138000', text: '广东省深圳市宝安区西乡街道宝源路 12 号工地项目部' }
  }
];

module.exports = { categories, goods, seedOrders };

