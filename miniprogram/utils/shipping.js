// 运费的小程序端预估：与服务端 server/site.js 的 weightFee 同口径。
// 这里只做「展示预估」，真正计费在服务端重算。
const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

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

module.exports = { weightFeeCents };
