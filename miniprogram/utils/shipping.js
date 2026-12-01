// 公里计费的小程序端预估：与服务端 server/site.js 的 parseTiers / distanceFee / haversineKm 保持一致。
// 这里只做「展示预估」，真正计费在服务端重算（服务端用发货地坐标与收货点坐标自己算距离）。
const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

// 「3=8」每行一条，按公里数升序；解析失败的行直接忽略
function parseTiers(raw) {
  return String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').split('\n').reduce((list, line) => {
    const m = line.trim().match(/^(\d{1,3})(?:\.(\d))?\s*[=:：,，]\s*(\d{1,6}(?:\.\d{1,2})?)$/);
    if (!m) return list;
    const km = Number(m[1] + (m[2] ? '.' + m[2] : ''));
    const fee = Math.round(Number(m[3]) * 100);
    if (!(km > 0) || !Number.isFinite(fee) || fee < 0) return list;
    list.push({ km, fee });
    return list;
  }, []).sort((a, b) => a.km - b.km);
}

const R = 6371;
const rad = d => d * Math.PI / 180;
// 两点间大圆距离（公里）
function haversineKm(lat1, lng1, lat2, lng2) {
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// 计费里程 = 直线距离 × 里程系数，保留两位小数
function billableKm(km, factor) {
  const direct = Number(km);
  if (!Number.isFinite(direct) || direct < 0) return 0;
  const ratio = Number.isFinite(Number(factor)) && Number(factor) > 0 ? Number(factor) : 1.2;
  return Math.round(Math.min(direct, 100000) * ratio * 100) / 100;
}

// 按公里阶梯求运费（分）：超出最后一档按每公里加价累加，maxFee 为封顶
function distanceFeeCents(km, cfg) {
  const c = cfg || {};
  const tiers = parseTiers(c.tiers);
  const fallback = Math.round(num(c.defaultFee, 8) * 100);
  const k = Number(km);
  if (!tiers.length || !Number.isFinite(k) || k < 0) return fallback;
  const hit = tiers.find(t => k <= t.km + 1e-9);
  let cents;
  if (hit) {
    cents = hit.fee;
  } else {
    const last = tiers[tiers.length - 1];
    const perKm = num(c.extraPerKm, 0) > 0 ? Math.round(num(c.extraPerKm, 0) * 100) : 0;
    cents = last.fee + Math.ceil(k - last.km - 1e-9) * perKm;
  }
  const cap = num(c.maxFee, 0);
  if (cap > 0) cents = Math.min(cents, Math.round(cap * 100));
  return Math.max(0, cents);
}

// 按重量（顺丰式首重+续重）求运费（分），与服务端 server/site.js 的 weightFee 同口径
function weightFeeCents(totalKg, cfg) {
  const c = cfg || {};
  const kg = Math.round(num(totalKg, 0) * 1000) / 1000;
  const baseKg = num(c.weightBase, 1) || 1;
  const stepKg = num(c.weightStep, 1) || 1;
  const baseFee = Math.round(num(c.weightBaseFee, 10) * 100);
  const stepFee = Math.round(num(c.weightStepFee, 5) * 100);
  let cents = baseFee;
  if (kg > baseKg + 1e-9) cents = baseFee + Math.ceil((kg - baseKg) / stepKg - 1e-9) * stepFee;
  const cap = num(c.maxFee, 0);
  if (cap > 0) cents = Math.min(cents, Math.round(cap * 100));
  return Math.max(0, cents);
}

// 发货地坐标（未配置或填 0 视为未设置）
function origin(cfg) {
  const c = cfg || {};
  const lng = Number(c.lng);
  const lat = Number(c.lat);
  if (!String(c.lng || '').length || !String(c.lat || '').length) return null;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  if (Math.abs(lng) > 180 || Math.abs(lat) > 90 || (lng === 0 && lat === 0)) return null;
  return { lng, lat };
}

module.exports = { parseTiers, haversineKm, billableKm, distanceFeeCents, weightFeeCents, origin };
