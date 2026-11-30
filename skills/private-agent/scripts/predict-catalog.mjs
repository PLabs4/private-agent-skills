import {check} from './local.mjs'
import {marketRouteId} from './predict-routes.mjs'
import {categorySlug, marketRestriction, venue} from './trade-venue.mjs'

const aliases = [
  ['比特币','Bitcoin','BTC'], ['以太坊','Ethereum','ETH'], ['币安币','BNB'],
  ['阿森纳','Arsenal'], ['曼城','Manchester City'], ['利物浦','Liverpool'],
  ['美联储','Federal Reserve','Fed'], ['足球','Soccer','Football'], ['世界杯','World Cup'],
]
const fold = s => String(s ?? '').normalize('NFKC').toLowerCase().trim()
const validId = id => (typeof id === 'string' || Number.isSafeInteger(id)) && /^[1-9]\d{0,19}$/.test(String(id))
const usd = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null
export const volume = (stats, sort) => usd(stats?.[sort === 'total' ? 'volumeTotalUsd' : 'volume24hUsd'])

export async function batches(items, width, work) {
  const result = []
  for (let i = 0; i < items.length; i += width) result.push(...await Promise.all(items.slice(i,i+width).map(work)))
  return result
}

export async function marketData(ids, resource, read, required=false) {
  const prices=new Map(), chunks=[]
  const max=resource==='chance' ? 20 : 500
  for (let i=0; i<ids.length; i+=max) chunks.push(ids.slice(i,i+max))
  await batches(chunks,3,async chunk=>{
    const route=resource==='chance' ? '/markets/timeseries/latest?metric=chance&ids=' : '/markets/quotes?ids='
    let rows
    try { rows=await read(route+chunk.join(',')) }
    catch(e) {
      if (!required && (e.status===404 || e.status===429 || e.status>=500)) return
      throw e
    }
    check(Array.isArray(rows),'Invalid Predict market data')
    for (const row of rows) if (chunk.includes(String(row.marketId))) prices.set(String(row.marketId),row)
  })
  return prices
}

export function quoteSide(q,index) {
  const level = (v,flip) => v && Number.isFinite(v.price) && v.price>0 && v.price<1 && Number.isFinite(v.size) && v.size>0
    ? {price:flip ? Number((1-v.price).toFixed(6)) : v.price,shares:v.size} : null
  return {bid:index === 1 ? level(q?.bestBid,false) : level(q?.bestAsk,true),
    ask:index === 1 ? level(q?.bestAsk,false) : level(q?.bestBid,true)}
}

export function searchTerms(query, extra = []) {
  check(typeof query === 'string' && query.trim() && query.length <= 256, '请输入 1 至 256 个字符的话题。')
  check(extra.length <= 4 && extra.every(s => typeof s === 'string' && s.trim() && s.length <= 256), '最多提供 4 个同义词。')
  const terms = [query.trim(), ...extra.map(s => s.trim())]
  for (const words of aliases) if (words.some(s => terms.some(t => fold(t) === fold(s)))) terms.push(...words)
  return [...new Map(terms.map(t => [fold(t),t])).values()]
}

export function textMatch(terms, values) {
  return values.some(value => {
    const text=fold(value)
    return terms.some(term => {
      const name=fold(term)
      return /^[a-z0-9]{1,4}$/.test(name) ? text.split(/[^\p{L}\p{N}]+/u).includes(name) : text.includes(name)
    })
  })
}

async function directory(terms, sort, maxPages, read) {
  const tags = await read('/tags')
  const exactTags = tags.filter(t => validId(t.id) && terms.some(term => fold(term) === fold(t.name)))
  const params = new URLSearchParams({status:'OPEN',includeStats:'true',first:'100',sort:sort === 'total' ? 'VOLUME_ALL_DESC' : 'VOLUME_24H_DESC'})
  if (exactTags.length) params.set('tagIds',exactTags.map(t => t.id).join(','))
  const categories = [], markets = [], cursors = new Set()
  let pages = 0, cursor
  do {
    if (cursor) params.set('after',cursor)
    const response = await read('/categories?'+params,{page:true})
    check(Array.isArray(response.data),'Invalid Predict category page')
    for (const c of response.data) {
      if (exactTags.length || textMatch(terms,[c.title,c.shortTitle,c.slug,...(c.tags ?? []).map(t => t.name)])) categories.push(c)
      else {
        const matches = (c.markets ?? []).filter(m => textMatch(terms,[m.title,m.question,...(m.outcomes ?? []).map(o => o.name)]))
        if (matches.length) markets.push(...matches.map(m => ({...m,categorySlug:c.slug})))
      }
    }
    pages++
    cursor = response.cursor
    check(!cursor || !cursors.has(cursor),'Predict returned a repeated category cursor')
    cursors.add(cursor)
  } while (cursor && pages < maxPages)
  return {categories,markets,scope:{source:'directory',pages,truncated:Boolean(cursor),tags:exactTags.map(t => t.name)}}
}

async function search(terms, args, read) {
  const maxPages = Number(args['directory-pages'] ?? 3)
  check(Number.isInteger(maxPages) && maxPages >= 1 && maxPages <= 30,'目录检索可读取 1 至 30 页。')
  if (args.directory || args['directory-pages']) return directory(terms,args.sort,maxPages,read)
  const attempts = await batches(terms,3,async query => {
    try {
      const data = await read('/search?'+new URLSearchParams({query,includeStats:'true',includeResolved:'false',limit:'50'}))
      check(Array.isArray(data.categories) && Array.isArray(data.markets),'Invalid Predict search response')
      return data
    } catch(error) {
      if (!(error.status === 404 || error.status === 429 || error.status >= 500)) throw error
      return {error}
    }
  })
  const responses = attempts.filter(r=>!r.error)
  const failed = attempts.length - responses.length
  if (!failed || responses.some(r => r.categories.length || r.markets.length)) {
    return {categories:responses.flatMap(r => r.categories), markets:responses.flatMap(r => r.markets),
      scope:{source:'search',perTypeLimit:50,failed,truncated:responses.some(r => r.categories.length >= 50 || r.markets.length >= 50)}}
  }
  const limited = attempts.find(r=>r.error?.status===429)
  if (limited) throw limited.error
  const result = await directory(terms,args.sort,maxPages,read)
  result.scope.fallback = true
  return result
}

function catalogMarket(m,c,routes) {
  const id = String(m.id)
  const conditionId = typeof m.conditionId === 'string' && /^0x[\da-f]{64}$/i.test(m.conditionId) ? m.conditionId.toLowerCase() : null
  const restriction = marketRestriction(m,c,routes)
  return {id,routeId:marketRouteId(m,c),title:m.title || m.question || id, question:m.question || m.title || id, rules:m.description || null,
    conditionId, restriction, stats:m.stats ?? null, outcomes:(m.outcomes ?? []).map(o => ({
      name:o.name || o.title || '未命名',indexSet:o.indexSet,tokenId:typeof o.onChainId === 'string' ? o.onChainId : null}))}
}

export async function discoverCatalog(args, read = venue, routes = new Set(['standard'])) {
  const sort = args.sort ?? '24h', group = args.group ?? 'event', tradableOnly = Boolean(args['tradable-only'])
  check(['24h','total'].includes(sort) && ['event','market'].includes(group),'请选择 24h 或 total 排序，以及 event 或 market 分组。')
  const terms = searchTerms(args.query,args.alias)
  const hits = await search(terms,{...args,sort},read)
  const categories = new Map(), matchedCategories = new Set(), bySlug = new Map()
  for (const c of hits.categories) if (categorySlug(c.slug)) {
    categories.set(c.slug,c)
    matchedCategories.add(c.slug)
  }
  for (const m of hits.markets) if (validId(m.id) && categorySlug(m.categorySlug)) {
    if (!bySlug.has(m.categorySlug)) bySlug.set(m.categorySlug,new Map())
    bySlug.get(m.categorySlug).set(String(m.id),m)
  }
  // A direct market hit can have siblings. Resolve its official event before ranking the event.
  await batches([...bySlug.keys()].filter(slug => !categories.has(slug)),4,async slug => {
    const c = await read('/categories/'+slug+'?includeStats=true')
    check(c?.slug === slug,'Predict returned a different event')
    categories.set(slug,c)
  })
  let rows = []
  for (const [slug,c] of categories) {
    if (c.isVisible === false || (c.status && c.status !== 'OPEN')) continue
    const direct = bySlug.get(slug) ?? new Map()
    const members = new Map()
    for (const m of [...(c.markets || []),...direct.values()]) {
      if (!validId(m.id) || (m.categorySlug && m.categorySlug !== slug)) continue
      const id = String(m.id)
      members.set(id,{...members.get(id),...m,stats:m.stats ?? members.get(id)?.stats})
    }
    const markets = []
    for (const m of members.values()) {
      if (m.isVisible === false || ['RESOLVED','REMOVED'].includes(m.status)) continue
      if (group === 'market' && !matchedCategories.has(slug) && !direct.has(String(m.id))) continue
      const market = catalogMarket(m,c,routes)
      if (!tradableOnly || !market.restriction) markets.push(market)
    }
    if (!markets.length) continue
    const row = {slug,title:c.title || slug,rules:c.description || null,endsAt:c.endsAt ?? null,
      multiple:members.size > 1,stats:c.stats ?? null,markets}
    if (group === 'event') rows.push(row)
    else for (const m of markets) rows.push({...row,title:m.question,multiple:false,stats:m.stats,markets:[m]})
  }
  if (tradableOnly) {
    const ids=[...new Set(rows.flatMap(r=>r.markets.map(m=>m.id)))]
    const books=await marketData(ids,'quotes',read,true)
    for (const row of rows) {
      for (const m of row.markets) m.buySides=[1,2].filter(side=>quoteSide(books.get(m.id),side).ask)
      row.markets=row.markets.filter(m=>m.buySides.length)
    }
    rows=rows.filter(row=>row.markets.length)
  }
  if (group === 'market') {
    await batches(rows.filter(row => volume(row.stats,sort) === null),4,async row => {
      // Embedded markets don't always include stats; never substitute the event volume.
      try { row.stats = await read('/markets/'+row.markets[0].id+'/stats') }
      catch(e) { if (e.status !== 404 && e.status !== 429 && !(e.status >= 500)) throw e }
    })
  }
  rows.sort((a,b) => (volume(b.stats,sort) ?? -1) - (volume(a.stats,sort) ?? -1) ||
    a.slug.localeCompare(b.slug) || a.markets[0].id.localeCompare(b.markets[0].id,'en',{numeric:true}))
  return {query:args.query,sort,group,tradableOnly,scope:hits.scope,rows}
}
