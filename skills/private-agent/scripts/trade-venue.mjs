import {BrowserProvider, parseEther} from 'ethers'
import {OrderBuilder,Side} from '@predictdotfun/sdk'
import {check} from './local.mjs'
import {predictApiKey} from './client-files.mjs'
import {rpc} from './protocol.mjs'
import {marketRouteId,routeLabels,venueRoute} from './predict-routes.mjs'
import {bookForOutcome} from './ecosystem-codec.mjs'

const api='https://api.predict.fun/v1'
export const readProvider=()=>new BrowserProvider({request:({method,params})=>{
  check(['eth_chainId','eth_call','eth_blockNumber','eth_getBlockByNumber','eth_getCode','eth_getBalance','eth_getTransactionCount','eth_estimateGas','eth_gasPrice'].includes(method),'Unsupported RPC method in read provider')
  return rpc(method,params || [])
}},56,{cacheTimeout:-1})

export async function venue(path,{method='GET',body,jwt,page=false}={}) {
  const key=await predictApiKey()
  const r=await fetch(api+path,{method,redirect:'error',headers:{'x-api-key':key,'Content-Type':'application/json',
    ...(jwt?{Authorization:'Bearer '+jwt}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)})
  const text=await r.text()
  let payload=null
  try{payload=text?JSON.parse(text):null}catch{payload=null}
  if (!r.ok) {
    const message = r.status===401 && !jwt ? 'Predict returned HTTP 401. Update the Predict API key on the device running private-agent and retry the market query.' :
      typeof payload?.message==='string' && payload.message ? payload.message : 'Predict official API returned HTTP '+r.status+' for '+method+' '+path
    const e=new Error(message)
    e.status=r.status
    if(typeof payload?.error==='string')e.code=payload.error
    throw e
  }
  const v=payload
  check(v && typeof v === 'object' && v.success!==false,'Predict returned an invalid or unsuccessful response')
  return page?v:v.data ?? v
}
export const categorySlug = value => typeof value === 'string' && /^[\w-]{1,250}$/.test(value) ? value : null

export function outcomeChance(point,index,now=Date.now()) {
  const at=point?.x*1000
  // The official chance metric is a percentage (e.g. 0.25 means 0.25%).
  if (![1,2].includes(index) || !Number.isFinite(point?.x) || at<=0 || at>now+60_000 ||
      !Number.isFinite(point?.y) || point.y<0 || point.y>100) return {chance:null,chanceAt:null,stale:false}
  return {chance:index===1 ? point.y : Number((100-point.y).toFixed(8)),
    chanceAt:new Date(at).toISOString(),stale:now-at>30*60_000}
}

export function marketRestriction(m, category, routes) {
  const route = marketRouteId(m,category)
  if (!route) return '无法核实市场类型'
  if (!category?.protocol) return '无法核实事件交易协议'
  if (category.protocol !== 'LEGACY') return '当前交易协议尚未接入'
  if (m.isVisible === false || category?.isVisible === false || (category?.status && category.status !== 'OPEN') ||
      !['OPEN','TRADING'].includes(m.tradingStatus) || (m.status && !['REGISTERED','UNPAUSED','PRICE_PROPOSED','PRICE_DISPUTED'].includes(m.status))) return '市场未开放撮合'
  const sides = m.outcomes
  if (sides?.length !== 2 ||
      ![1,2].every(index => sides.some(o => o.indexSet === index)) ||
      !sides.every(o => typeof o.onChainId === 'string' && /^[1-9]\d*$/.test(o.onChainId)) || sides[0].onChainId === sides[1].onChainId) return '无法确认 YES/NO 份额'
  if (typeof m.conditionId !== 'string' || !/^0x[\da-f]{64}$/i.test(m.conditionId)) return '缺少可核验的结算条件'
  if (!Number.isInteger(m.feeRateBps) || m.feeRateBps < 0 || m.feeRateBps > 1000) return '场所费率超出支持范围（venue fee rate）'
  if (routes && !routes.has(route)) return routeLabels[route]+'的隐私结算通道尚未就绪'
  return null
}

export async function marketDetails(id, routes) {
  check(/^\d{1,20}$/.test(id || ''), 'Supply an exact Predict market ID')
  const market = await venue('/markets/' + id + '?includeStats=true')
  check(String(market.id) === id, 'Predict returned a different market')
  const slug = categorySlug(market.categorySlug)
  const [bookResult, categoryResult, chanceResult] = await Promise.allSettled([
    venue('/markets/' + id + '/orderbook'), slug ? venue('/categories/' + slug) : null,
    venue('/markets/' + id + '/timeseries/latest?metric=chance'),
  ])
  const category = categoryResult.value?.slug === slug ? categoryResult.value : null
  const raw = bookResult.value
  const validSide = levels => Array.isArray(levels) && levels.every(level => Array.isArray(level) &&
    Number.isFinite(level[0]) && level[0] > 0 && level[0] < 1 && Number.isFinite(level[1]) && level[1] > 0)
  const bookOk = raw && String(raw.marketId) === id && validSide(raw.bids) && validSide(raw.asks)
  const top = (levels, ascending) => {
    const row = [...levels].sort((a,b) => ascending ? a[0]-b[0] : b[0]-a[0])[0]
    return row ? {price: row[0], shares: row[1]} : null
  }
  const labels = market.outcomes ?? []
  const outcomes = labels.map(o => {
    const book = bookOk && labels.length === 2 && [1,2].includes(o.indexSet) ? bookForOutcome(raw,o.indexSet) : null
    return {label:o.name || o.title, tokenId:o.onChainId, indexSet:o.indexSet, result:o.status ?? null,...outcomeChance(chanceResult.value,o.indexSet),
      bid:book ? top(book.bids,false) : null, ask:book ? top(book.asks,true) : null}
  })
  const restriction = slug && !category ? '无法核实事件交易类型' : marketRestriction(market, category, routes)
  return {view:'predict-market', chainId:56, market:id, title:market.question || market.title || id,
    source:'https://api.predict.fun/v1/markets/' + id,
    categorySource:slug ? 'https://api.predict.fun/v1/categories/' + slug : null,
    rules:market.description || category?.description || null, eventRules:category?.description ?? null,
    endsAt:category?.endsAt ?? market.endsAt ?? null, status:market.tradingStatus, resolution:market.status ?? null,
    conditionId:market.conditionId ?? null, feeRateBps:market.feeRateBps ?? null,
    routeId:marketRouteId(market,category), ordinaryBinary:marketRouteId(market,category) === 'standard' && labels.length === 2,
    volume24hUsd:market.stats?.volume24hUsd ?? null, supported:!restriction, restriction, bookStatus:bookOk ? 'available' : 'unavailable',
    bookUpdatedAt:bookOk && Number.isSafeInteger(raw.updateTimestampMs) && raw.updateTimestampMs > 0 &&
      raw.updateTimestampMs < 8640000000000000 ? new Date(raw.updateTimestampMs).toISOString() : null,
    observedAt:new Date().toISOString(), outcomes}
}
export async function predictQuote(id,choice,buy,value,slippage,selection) {
  check(/^\d{1,20}$/.test(id || '') && choice,'Specify an exact market ID and outcome')
  const [m,raw]=await Promise.all([venue('/markets/'+id),venue('/markets/'+id+'/orderbook')])
  check(String(m.id)===id,'Predict returned a different market')
  const slug=categorySlug(m.categorySlug)
  check(!m.categorySlug || slug,'Invalid Predict category')
  const category=slug ? await venue('/categories/'+slug) : null
  check(!slug || category?.slug===slug,'Cannot verify the selected Predict category')
  const routeId=marketRouteId(m,category)
  const restriction=marketRestriction(m,category)
  check(!restriction,'Predict 市场仅供浏览：'+restriction)
  check(String(raw.marketId)===id,'Predict order book does not match the requested market')
  const c=String(choice).toLowerCase()
  const outcome=m.outcomes.find(x=>selection ? x.indexSet===selection.indexSet :
    [String(x.name||x.title).toLowerCase(),String(x.indexSet)].includes(c))
  check(outcome && [1,2].includes(outcome.indexSet) && /^\d+$/.test(outcome.onChainId) && BigInt(outcome.onChainId)>0n,'Unknown market outcome')
  if (selection) {
    check(routeId===(selection.routeId ?? 'standard') && slug===selection.slug && String(outcome.onChainId)===selection.tokenId && outcome.indexSet===selection.indexSet &&
      m.conditionId?.toLowerCase()===selection.conditionId && category?.protocol==='LEGACY' &&
      (m.question || m.title || id)===selection.originalQuestion && (outcome.name || outcome.title)===selection.originalLabel &&
      (category.endsAt ?? null)===selection.endsAt,
      '所选事件或份额已变化，请重新搜索并确认选项。')
  }
  const book=bookForOutcome(raw,outcome.indexSet)
  const levels=buy?book.asks:book.bids
  check(Array.isArray(levels) && levels.length && levels.every(([p,s])=>p>0 && p<1 && s>0),'No executable order book')
  const depth=levels.reduce((a,[price,size])=>a+(buy?parseEther(String(price))*parseEther(String(size))/10n**18n:parseEther(String(size))),0n)
  check(depth>=value,'Insufficient visible depth for this order')
  check(!buy || value>=10n**18n,'Predict requires at least 1 USDT after the cash pool withdrawal fee')
  const builder=OrderBuilder.make(56)
  const amounts=builder.getMarketOrderAmounts(buy?{side:Side.BUY,valueWei:value,slippageBps:BigInt(slippage),isMinAmountOut:true}:
    {side:Side.SELL,quantityWei:value,slippageBps:BigInt(slippage)},book)
  check(amounts.makerAmount>0n && amounts.makerAmount<=value && amounts.takerAmount>0n,'Order exceeds the authorized input')
  const binding=selection ? {slug,routeId,indexSet:outcome.indexSet,tokenId:String(outcome.onChainId),conditionId:selection.conditionId,
    originalQuestion:selection.originalQuestion,originalLabel:selection.originalLabel,endsAt:selection.endsAt} : undefined
  return {market:id,routeId,complementTokenId:m.outcomes.find(o=>o.indexSet!==outcome.indexSet).onChainId,question:m.question || m.title || id,outcome:String(outcome.name || outcome.title),tokenId:String(outcome.onChainId),...(binding?{binding}:{}),
    feeRateBps:m.feeRateBps,marketKey:m.conditionId,pricePerShare:String(amounts.pricePerShare),maker:String(amounts.makerAmount),
    taker:String(amounts.takerAmount),isMinAmountOut:!!amounts.isMinAmountOut,slippageBps:slippage,bestPrice:String(levels[0][0])}
}
export async function signedOrder(q,eph,buy) {
  const builder=await OrderBuilder.make(56,eph)
  const order=builder.buildOrder('MARKET',{side:buy?Side.BUY:Side.SELL,tokenId:q.tokenId,makerAmount:BigInt(q.maker),takerAmount:BigInt(q.taker),feeRateBps:q.feeRateBps})
  const route=venueRoute(q.routeId ?? 'standard')
  const typed=builder.buildTypedData(order,{isNegRisk:route.isNegRisk,isYieldBearing:route.isYieldBearing})
  check(typed.domain.verifyingContract.toLowerCase()===route.exchange.toLowerCase(),'Predict exchange binding changed')
  const signed=await builder.signTypedDataOrder(typed), hash=builder.buildTypedDataHash(typed)
  return {hash,body:{data:{order:{...signed,hash},pricePerShare:q.pricePerShare,strategy:'MARKET',slippageBps:String(q.slippageBps),isMinAmountOut:q.isMinAmountOut}}}
}
export async function login(eph) {
  const {message}=await venue('/auth/message')
  check(typeof message==='string' && message.length>0,'Missing venue challenge')
  const {token}=await venue('/auth',{method:'POST',body:{signer:eph.address,message,signature:await eph.signMessage(message)}})
  check(typeof token==='string' && token.length>0,'Missing venue session')
  return token
}
export const placeOrder=(body,jwt)=>venue('/orders',{method:'POST',body,jwt})
export const getOrder=(hash,jwt)=>venue('/orders/'+hash,{jwt})
export async function matchTransactions(hash,market,signer) {
  const query=new URLSearchParams({orderHashes:hash,marketId:market,signerAddress:signer,first:'150'})
  const hashes=new Set(), cursors=new Set()
  for(;;){
    const page=await venue('/orders/matches?'+query,{page:true})
    check(Array.isArray(page.data),'Malformed official match records')
    for(const row of page.data) {
      const matches=[row.taker,...(row.makers||[])].some(o=>o?.hash?.toLowerCase()===hash.toLowerCase())
      if(matches && /^0x[0-9a-f]{64}$/i.test(row.transactionHash))hashes.add(row.transactionHash)
    }
    if(!page.cursor || page.data.length===0)break
    check(!cursors.has(page.cursor),'Repeated match cursor')
    cursors.add(page.cursor);query.set('after',page.cursor)
  }
  return [...hashes]
}
