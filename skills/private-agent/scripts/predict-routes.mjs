import {AddressesByChainId} from '@predictdotfun/sdk'
import {isAddress, ZeroAddress} from 'ethers'
import {check, config} from './local.mjs'

const sdk = AddressesByChainId[56]
export const routeLabels = Object.freeze({
  standard: '普通二元盘', 'neg-risk': 'NegRisk 多选盘',
  'yield-bearing': '收益型二元盘', 'yield-bearing-neg-risk': '收益型 NegRisk 多选盘',
})
const equal = (a,b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()

export function venueRoute(id) {
  check(Object.hasOwn(routeLabels,id),'未知 Predict 市场通道')
  const isNegRisk = id.endsWith('neg-risk'), isYieldBearing = id.startsWith('yield-bearing')
  const prefix = (isYieldBearing ? 'YIELD_BEARING_' : '') + (isNegRisk ? 'NEG_RISK_' : '')
  return {id,isNegRisk,isYieldBearing,exchange:sdk[prefix+'CTF_EXCHANGE'],ctf:sdk[prefix+'CONDITIONAL_TOKENS'],
    adapter:isNegRisk ? sdk[prefix+'ADAPTER'] : null}
}

export function marketRouteId(m,c) {
  const flags = ['isNegRisk','isYieldBearing'].map(k => {
    const values = [m?.[k],c?.[k]].filter(v => v !== undefined && v !== null)
    return values.length && values.every(v => typeof v === 'boolean') ? values.includes(true) : null
  })
  if (flags.includes(null)) return null
  const [neg,yieldBearing] = flags
  return yieldBearing ? (neg ? 'yield-bearing-neg-risk' : 'yield-bearing') : (neg ? 'neg-risk' : 'standard')
}

export function ordinaryRoute() {
  const {session,sharesPool,sessionHash} = config.ecosystem
  return {...venueRoute('standard'),session,sharesPool,sessionHash}
}

// Old chat sessions may still query a position using just its token ID.
export function positionRouteId(trades,account,tokenId) {
  const pools = new Map()
  for (const trade of trades) {
    if (trade.account !== account || !trade.kind?.startsWith('predict-') || trade.terms?.market?.tokenId !== tokenId) continue
    const route = trade.terms.predictRoute ?? ordinaryRoute()
    pools.set(route.sharesPool.toLowerCase(),route.id)
  }
  check(pools.size < 2,'此份额 ID 在多个池中出现。请指定市场和方向。')
  return pools.values().next().value ?? 'standard'
}

export function deploymentRoute(id,live) {
  const expected = venueRoute(id), base = ordinaryRoute()
  const rows = live.predictRoutes ?? (id === 'standard' ? [base] : [])
  check(Array.isArray(rows),'Predict Relayer 通道配置无效')
  const matches = rows.filter(row => row?.id === id)
  check(matches.length === 1,routeLabels[id]+'的隐私结算通道尚未就绪')
  const row = matches[0]
  check(equal(row.exchange,expected.exchange) && equal(row.ctf,expected.ctf) &&
    (expected.adapter ? equal(row.adapter,expected.adapter) : row.adapter == null),'Predict 场所合约与官方 SDK 不一致')
  check([row.session,row.sharesPool].every(a => isAddress(a) && !equal(a,ZeroAddress)) &&
    /^0x[0-9a-f]{64}$/i.test(row.sessionHash) && !/^0x0+$/i.test(row.sessionHash),'Predict 结算合约配置不完整')
  if (!expected.isYieldBearing) check(['session','sharesPool','sessionHash'].every(k => equal(row[k],base[k])),
    '非收益型市场与原份额池绑定不一致')
  return {...expected,session:row.session,sharesPool:row.sharesPool,sessionHash:row.sessionHash}
}

export function availableRoutes(live) {
  const result = new Set()
  const sponsor = live?.predictSponsor, ec = config.ecosystem
  if (live?.enabled !== true || live.version !== 1 || live.chainId !== 56 || !equal(live.cashPool,config.assets.USDT.pool) ||
      !equal(live.session,config.ecosystem.session) || !equal(live.exchange,config.ecosystem.exchange) ||
      !equal(live.sharesPool,ec.sharesPool) || !equal(live.ephemeralCalls,ec.ephemeralCalls) ||
      sponsor?.supportsERC1155 !== true || !equal(sponsor.delegation,ec.ephemeralCalls) ||
      !equal(sponsor.runtimeHash,ec.ephemeralCallsHash) || !isAddress(sponsor.relayer) || equal(sponsor.relayer,ZeroAddress)) return result
  for (const id of Object.keys(routeLabels)) {
    try { deploymentRoute(id,live); result.add(id) } catch { /* An unavailable route is browse-only. */ }
  }
  return result
}

export async function displayRoutes() {
  try {
    const r = await fetch(config.relayer+'/ecosystem/config',{signal:AbortSignal.timeout(6000)})
    if (r.ok) return availableRoutes(await r.json())
  } catch { /* Public market cards are still available when the Relayer is down. */ }
  return new Set()
}

export const routeField = id => id && id !== 'standard' ? {route:id} : {}
