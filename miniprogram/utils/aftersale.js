// 售后单的展示与交互辅助（列表页与订单详情页共用）
const api = require('./api');

/* 售后记录的分组筛选：open 表示还在流程中的状态 */
const GROUPS = [
  { key: 'all', name: '全部', states: null },
  { key: 'open', name: '处理中', states: ['applied', 'returning', 'received', 'processing', 'abnormal'] },
  { key: 'done', name: '已完成', states: ['success'] },
  { key: 'closed', name: '已关闭', states: ['rejected', 'failed', 'cancelled'] }
];

function stateText(state) {
  return api.AFTER_SALE_STATE_TEXT[state] || state || '';
}

/* 状态对应的颜色类：橙=进行中，绿=完成，红=关闭 */
function tone(state) {
  if (state === 'success') return 'ok';
  if (state === 'abnormal') return 'bad';
  if (state === 'rejected' || state === 'failed' || state === 'cancelled') return 'bad';
  return 'wait';
}

function canCancel(state) {
  return state === 'applied' || state === 'returning';
}

function matchGroup(group, state) {
  const hit = GROUPS.find(g => g.key === group);
  if (!hit || !hit.states) return true;
  return hit.states.indexOf(state) >= 0;
}

/* 填写寄回快递：一个输入框里用空格分隔「公司 单号」，只有单号时公司留空 */
function askReturnInfo(cb) {
  wx.showModal({
    title: '填写寄回单号',
    editable: true,
    placeholderText: '如：顺丰 SF1234567890',
    success(res) {
      if (!res.confirm) return;
      const raw = String(res.content || '').trim();
      if (!raw) {
        wx.showToast({ title: '请填写快递单号', icon: 'none' });
        return;
      }
      const parts = raw.split(/\s+/);
      const company = parts.length > 1 ? parts[0] : '';
      const no = parts.length > 1 ? parts.slice(1).join('') : raw;
      cb({ company, no });
    }
  });
}

module.exports = { GROUPS, stateText, tone, canCancel, matchGroup, askReturnInfo };
