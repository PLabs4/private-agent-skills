import {routeLabels} from './predict-routes.mjs'
// API labels and journal strings are data. Only links with a validated chain hash are rendered as links.
function display(value, max = 200) {
  if (value === null || value === undefined || value === '') return '未提供'
  return String(value).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/([\\|`*_\[\]~#!])/g, '\\$1')
}
const bullet = (label, value) => '- **' + label + '**　' + value
const txLink = hash => '[查看交易 ' + hash.slice(0,10) + '…](https://bscscan.com/tx/' + hash + ')'
const dash = '—'
const date = value => value ? display(value) : '未提供'
const percentage = bps => Number.isInteger(bps) ? bps + ' bps（' + bps / 100 + '%）' : '未提供'
const actions = {shield:'入金',transfer:'隐私转账',unshield:'提现','predict-buy':'Predict 买入','predict-sell':'Predict 卖出',
  'pancake-buy':'Pancake 买入','pancake-sell':'Pancake 卖出'}
const stages = {quoted:'待确认报价','quote-expired':'报价已过期',authorized:'已确认报价',prepared:'已准备',
  'wallet-previewed':'钱包已预览','awaiting-wallet':'等待钱包结果','relay-submitted':'已提交 Relayer',
  'awaiting-root':'等待确认根',settled:'已结算',finalized:'链上已最终确认',cancelled:'已取消',refunded:'已退款',
  refused:'已拒绝',reverted:'链上回退'}
const blockers = {'registration-required':'尚未登记代币','token-routes-disabled':'Relayer 尚未启用代币路由',
  'pool-grant-missing':'池尚未授权协调合约','empty-reserves':'储备为空','no-direct-usdt-v2-pair':'工厂没有 USDT 直连交易对',
  'unsupported-decimals':'首次登记仅支持 6 至 18 位公开精度'}
const stageText = key => stages[key] || display(key)

function history(d) {
  const counts = Object.entries(d.counts).map(([k,n]) => stageText(k) + ' ' + n).join(' · ')
  const lines = ['## 本地交易面板','', (d.account === null ? '全部隐私账户' : '隐私账户 ' + d.account) +
    ' · 共 ' + d.total + ' 笔 · 第 ' + d.page + ' / ' + Math.max(1,d.pages) + ' 页', '',
    '状态来自本机日志；更新时间取文件最后写入时间（UTC）。']
  if (counts) lines.push('',counts)
  if (!d.rows.length) lines.push('', '当前钱包目录没有可显示的交易记录。')
  for (const r of d.rows) {
    const state = r.quoteExpired ? 'quote-expired' : r.stage
    lines.push('', '### ' + display(r.id) + ' · ' + (actions[r.operation] || display(r.operation)), '',
      bullet('状态',stageText(state) + (r.refundRequested ? ' · 已申请退款' : '') + ' · 账户 ' + display(r.account)),
      bullet('输入',display(r.amount) + ' ' + display(r.asset)),
      bullet('更新',date(r.updatedAt)))
    if (r.market) lines.push(bullet('市场与方向',display(r.market) + ' · ' + display(r.outcome)))
    if (r.netAmount !== null) lines.push(bullet('净额 / 手续费',display(r.netAmount) + ' / ' + display(r.feeAmount) + ' ' + display(r.asset)))
    if (r.token) lines.push(bullet('代币合约',display(r.token)))
    if (r.order) {
      lines.push(bullet('Predict 订单',display(r.order.id) + ' · ' + display(r.order.status)))
      if (r.order.filledShares !== null) lines.push(bullet('成交份额',display(r.order.filledShares)))
      if (r.order.signedHash) lines.push(bullet('签名订单哈希',display(r.order.signedHash)))
      if (r.order.fillTxs.length) lines.push(bullet('链上成交',r.order.fillTxs.map(txLink).join(' · ')))
    }
    for (const s of r.steps) {
      const detail = [display(s.status)]
      if (s.hash) detail.push(txLink(s.hash))
      if (s.requestId) detail.push('请求 ' + display(s.requestId))
      if (s.walletOrderId) detail.push('钱包订单 ' + display(s.walletOrderId))
      lines.push(bullet(display(s.name), detail.join(' · ')))
    }
    if (r.outputNotes) {
      lines.push(bullet('产出 note',r.outputNotes + ' 张，其中 ' + r.verifiedPaths + ' 张已验证 32 层路径'))
      for (const o of r.outputs) lines.push('  - ' + (o.amount ?? (display(o.units) + ' 个最小单位')) + ' ' +
        display(o.asset) + ' · ' + (o.verified ? '路径已验证' : '等待确认路径'))
    }
  }
  if (d.page < d.pages) lines.push('', '下一页使用同一筛选条件和每页条数，页码 ' + (d.page + 1) + '。')
  if (d.unreadable.length) lines.push('', '另有 ' + d.unreadable.length + ' 份日志无法读取或校验。' +
    d.unreadable.map(x => display(x)).join('、'))
  return lines.join('\n')
}

function market(d) {
  const level = v => v ? display(v.price) + ' × ' + display(v.shares) : dash
  const lines = ['## Predict 市场 · ' + display(d.market),'','**' + display(d.title,350) + '**','',
    bullet('交易与结算',display(d.status) + ' · ' + display(d.resolution)),
    bullet('市场类型',routeLabels[d.routeId] ?? (d.ordinaryBinary ? '普通二元盘' : '类型待核实')),
    bullet('到期时间',date(d.endsAt)), bullet('场所费率',percentage(d.feeRateBps)),
    bullet('24 小时成交额（美元）',display(d.volume24hUsd)),
    bullet('Skill 支持',d.supported ? '支持按方向和金额继续报价' : '仅浏览 · '+display(d.restriction)),
    bullet('市场规则摘录',display(d.rules,450) + (String(d.rules || '').length > 450 ? '…' : '')),
    bullet('盘口',d.bookStatus === 'available' ? '最佳价格（USDT／份）× 份数' : '读取失败或与市场不匹配'),
    '', '| 选项 | 市场概率 | 概率时间（UTC） | 买一（卖出参考） | 卖一（买入参考） |','| --- | --- | --- | --- | --- |']
  for (const o of d.outcomes) lines.push('| ' + display(o.label) + ' | ' + probability(o) + ' | ' + date(o.chanceAt) + ' | ' + level(o.bid) + ' | ' + level(o.ask) + ' |')
  if (d.eventRules && d.eventRules !== d.rules) lines.push('',bullet('事件规则摘录',display(d.eventRules,450)))
  lines.push('')
  for (const o of d.outcomes) lines.push(bullet(display(o.label) + ' token ID',display(o.tokenId)))
  lines.push(bullet('条件 ID',display(d.conditionId)), bullet('盘口更新时间（UTC）',date(d.bookUpdatedAt)),
    bullet('查询时间（UTC）',date(d.observedAt)), '', '[官方市场数据](' + d.source + ')' +
    (d.categorySource ? ' · [完整事件与规则](' + d.categorySource + ')' : ''))
  return lines.join('\n')
}

const dollars = n => n == null ? '暂无' : new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(n)+' 美元'
const probability = o => o.chance == null ? '概率暂无' : new Intl.NumberFormat('zh-CN',{maximumFractionDigits:4}).format(o.chance)+'%'+(o.stale?'（较早）':'')
const choiceName = (o,multiple) => (multiple ? display(o.candidate)+' · ' : '')+display(o.label)
const searchReference = ref => '[perc20-search]: #predict-'+ref
function searchResults(d) {
  const period = d.sort==='total' ? '累计成交额' : '近 24 小时成交额'
  const group = d.group==='market' ? '盘口' : '事件'
  const lines = ['## Predict · '+display(d.query),'',
    '匹配 '+d.total+' 个'+group+'，按'+period+'从高到低排列 · 第 '+d.page+' / '+d.pages+' 页'+(d.tradableOnly?' · 仅列隐私交易支持且查询时有卖盘的方向':'')+'。']
  if (d.scope.source==='directory') {
    lines.push((d.scope.fallback?'全文搜索暂不可用，已查询官方目录':'已查询官方目录')+' '+d.scope.pages+' 页'+
      (d.scope.tags.length?' · 标签 '+d.scope.tags.map(t=>display(t)).join('、'):'')+
      (d.scope.truncated?'。后面还有目录页，可扩大检索范围。':'。'))
  } else {
    lines.push('范围为官方全文匹配结果，每个关键词最多返回 50 个事件和 50 个盘口。')
    if (d.scope.failed) lines.push('有 '+d.scope.failed+' 个关键词暂时无法检索。')
  }
  for (const r of d.items) {
    lines.push('','### '+r.item+'. '+display(r.title,350),'',
      period+' '+dollars(r.volume)+' · '+(r.buyable?(r.restriction?'部分选项可请求报价':'可请求报价'):'仅浏览 · '+display(r.restriction))+
      (r.endsAt?' · 截止 '+date(r.endsAt):''))
    for (const o of r.preview) lines.push('- 选项 '+o.number+'　'+choiceName(o,r.multiple)+'　'+probability(o)+
      (o.chanceAt?' · '+date(o.chanceAt):'')+(r.buyable && o.restriction?' · 仅浏览':''))
    if (r.optionCount>r.preview.length) lines.push('可展开全部 '+r.optionCount+' 项。')
  }
  if (!d.items.length) lines.push('',d.tradableOnly?'可以查看该话题的全部市场，包括仅供浏览和暂缺卖盘的选项。':'可以换一个话题、补充英文名称或扩大目录范围。')
  else lines.push('','可说“展开第一个”，或说出事件、选项和投入金额索取报价。此列表可选择至 '+date(d.expiresAt)+'。')
  lines.push('',searchReference(d.ref))
  return lines.join('\n')
}

function event(d) {
  const lines=['## '+display(d.title,350),'',bullet('截止',date(d.endsAt)),
    bullet(d.sort==='total'?'累计成交额':'近 24 小时成交额',dollars(d.volume)),
    bullet('结算规则',display(d.rules,700)), '', (d.multiple?'候选共 '+d.total+' 项，按候选列出各方向':'方向共 '+d.total+' 项')+' · 第 '+d.page+' / '+d.pages+' 页。买一、卖一均为 USDT／份 × 份数。',
    '', '| 选项 | 方向 | 市场概率 | 概率时间（UTC） | 买一 | 卖一 | 盘口时间（UTC） | 隐私交易 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |']
  const level = x => x ? display(x.price)+' × '+display(x.shares) : dash
  for(const o of d.options) lines.push('| '+o.number+' | '+choiceName(o,d.multiple)+' | '+probability(o)+' | '+
    date(o.chanceAt)+' | '+level(o.bid)+' | '+level(o.ask)+' | '+date(o.bookAt)+' | '+(o.restriction?'仅浏览 · '+display(o.restriction):'可请求报价')+' |')
  if (d.page<d.pages) lines.push('','可以继续查看下一页。')
  lines.push('','[官方事件与规则]('+d.categorySource+')','',searchReference(d.ref))
  return lines.join('\n')
}

function pair(d) {
  const symbol = display(d.symbol)
  const lines = ['## PancakeSwap V2 · ' + symbol + ' / USDT','',
    bullet('网络','BNB Smart Chain · 56 · 已最终确认区块 ' + d.block),
    bullet('代币合约',display(d.token)),bullet('USDT 合约',display(d.quoteToken)),
    bullet('V2 交易对',display(d.pair)),bullet('每枚参考价',d.spotUsdt === null ? dash : display(d.spotUsdt) + ' USDT（储备比例）')]
  if (d.reserves) lines.push(bullet('池内储备',display(d.reserves.token) + ' ' + symbol + ' · ' + display(d.reserves.usdt) + ' USDT'))
  lines.push(bullet('隐私路由', (d.type === 'multi-asset' ? '多资产池' : '单资产池') + ' · ' + (d.registered ? '已配置' : '待登记')),
    bullet('代币隐私池',display(d.pool)),bullet('USDT 隐私池',display(d.cashPool)),
    bullet('公开精度与隐私换算',display(d.decimals) + ' 位 · 每 note 最小单位对应 ' + display(d.scale) + ' 个公开最小单位'),
    bullet('买入 / 卖出时的输入池费率',percentage(d.buyPoolFeeBps) + ' / ' + percentage(d.sellPoolFeeBps)),
    bullet('路由检查',d.blockers.length ? d.blockers.map(x => blockers[x] || display(x)).join(' · ') : '可继续请求金额报价'),
    bullet('查询时间（UTC）',date(d.observedAt)), '', '给出方向、金额和滑点后，正式报价会返回最低收到量和舍入尾差。')
  return lines.join('\n')
}

export function renderCard(card) {
  if (card.view === 'dashboard') return history(card)
  if (card.view === 'predict-market') return market(card)
  if (card.view === 'predict-search') return searchResults(card)
  if (card.view === 'predict-event') return event(card)
  return pair(card)
}
