import fs from 'node:fs/promises'
import path from 'node:path'
import {createHash, randomBytes} from 'node:crypto'
import {cache, check, ensureDirectory, save} from './local.mjs'
import {batches, discoverCatalog, marketData, quoteSide, searchTerms, textMatch, volume} from './predict-catalog.mjs'
import {outcomeChance,venue} from './trade-venue.mjs'

const lifetime = 15 * 60_000
const validRef = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value)
const defaultRoot = path.join(cache,'predict-search-v1')
const readJson = async file => JSON.parse(await fs.readFile(file,'utf8'))
function sessionScope() {
  const key = process.env.OPENCLAW_SESSION_KEY || process.env.OPENCLAW_SESSION_ID
  return key ? createHash('sha256').update(key).digest('hex') : null
}
function integer(value, max, label) {
  check(/^[1-9]\d*$/.test(String(value)) && Number(value) <= max, label+'超出范围。')
  return Number(value)
}
function pageOf(rows, args, defaultSize) {
  const limit = integer(args.limit ?? defaultSize,25,'每页数量')
  const pages = Math.max(1,Math.ceil(rows.length / limit))
  const page = integer(args.page ?? 1,pages,'页码')
  const start = (page-1)*limit
  return {page,pages,total:rows.length,rows:rows.slice(start,start+limit),start}
}
async function expireSearches(root,now) {
  for (const entry of await fs.readdir(root,{withFileTypes:true})) {
    if (!entry.isDirectory() || !validRef(entry.name)) continue
    const dir = path.join(root,entry.name)
    const stat = await fs.stat(dir).catch(e => {if (e.code !== 'ENOENT') throw e})
    if (stat && stat.mtimeMs + lifetime < now) await fs.rm(dir,{recursive:true,force:true})
  }
}
async function openSearch(ref,root,now) {
  check(validRef(ref),'请使用本次对话中展示的搜索结果。')
  const dir = path.join(root,ref)
  let data
  try { data=await readJson(path.join(dir,'catalog.json')) }
  catch(e) { if (e.code !== 'ENOENT') throw e }
  check(data?.ref === ref && data.expiresAt > now && data.scopeKey === sessionScope(),'搜索结果已过期或不属于此会话，请重新搜索并选择。')
  return {dir,data}
}

async function translations(slug,read) {
  const result = await read('/categories/'+slug+'/translations?languages=zh-CN')
  return result?.translations?.['zh-CN'] ?? null
}
function optionsFor(row, localized, chances, now) {
  const byId = new Map((localized?.markets ?? []).map(m => [String(m.id),m]))
  const options = []
  for (const m of row.markets) {
    const zh = byId.get(m.id), point = chances.get(m.id)
    for (const o of m.outcomes) {
      if (![1,2].includes(o.indexSet) || (m.buySides && !m.buySides.includes(o.indexSet))) continue
      options.push({marketId:m.id,routeId:m.routeId,conditionId:m.conditionId,indexSet:o.indexSet,tokenId:o.tokenId,
        candidate:zh?.title || m.title,question:zh?.question || m.question,originalQuestion:m.question,
        label:zh?.outcomes?.find(t => t.index === o.indexSet)?.name || o.name,originalLabel:o.name,
        ...outcomeChance(point,o.indexSet,now),restriction:m.restriction,
        primary:!row.multiple || o.indexSet === (m.buySides?.[0] ?? 1)})
    }
  }
  const ageRank = o => o.chance == null ? 2 : o.stale ? 1 : 0
  const byChance = (a,b) => ageRank(a)-ageRank(b) || (b.chance ?? -1)-(a.chance ?? -1) ||
    a.marketId.localeCompare(b.marketId,'en',{numeric:true}) || a.indexSet-b.indexSet
  const primary = options.filter(o => o.primary).sort(byChance)
  const others = options.filter(o => !o.primary).sort(byChance)
  return [...primary,...others].map((o,i) => ({...o,number:i+1}))
}

async function materialize({dir,data},item,read,now) {
  const row = data.rows[item-1], file = path.join(dir,'item-'+item+'.json')
  try { return await readJson(file) } catch (e) { if (e.code !== 'ENOENT') throw e }
  // Translation failures preserve the original labels. Missing prices remain unknown.
  const [zh,prices] = await Promise.allSettled([translations(row.slug,read),marketData(row.markets.map(m=>m.id),'chance',read)])
  const localized = zh.value, options = optionsFor(row,localized,prices.value ?? new Map(),now)
  const marketZh = localized?.markets?.find(m => String(m.id) === row.markets[0].id)
  const title = data.group === 'market' ? marketZh?.question || marketZh?.title : localized?.category?.title
  const detail = {item,slug:row.slug,title:title || row.title,originalTitle:row.title,endsAt:row.endsAt,
    rules:(data.group === 'market' ? marketZh?.description || row.markets[0].rules : null) || row.rules,
    multiple:row.multiple,volume:volume(row.stats,data.sort),options,
    pricingUnavailable:options.every(o=>o.chance===null),observedAt:new Date(now).toISOString()}
  // First completed writer defines the numbering for this item, including across concurrent CLI processes.
  const tmp = path.join(dir,'view-'+randomBytes(12).toString('hex'))
  await save(tmp,detail)
  try { await fs.link(tmp,file) } catch(e) { if (e.code !== 'EEXIST') throw e }
  finally { await fs.unlink(tmp) }
  return readJson(file)
}

function recordShown(dir,item,options) {
  return batches(options,8,o=>fs.writeFile(path.join(dir,'shown-'+item+'-'+o.number),'',{flag:'a',mode:0o600}))
}

function displayedOption(o,now) {
  return o.chanceAt && now-Date.parse(o.chanceAt)>30*60_000 ? {...o,stale:true} : o
}

export async function searchCard(args,{read=venue,root=defaultRoot,now=Date.now(),routes}={}) {
  let ref = args.search
  if (ref) {
    check(!['query','alias','group','sort','tradable-only','directory','directory-pages'].some(k => args[k] !== undefined),
      '翻页沿用原搜索条件；更换条件时请发起新搜索。')
  } else {
    const pageSize=integer(args.limit ?? 5,25,'每页数量')
    const catalog = await discoverCatalog(args,read,routes)
    await ensureDirectory(root)
    await expireSearches(root,now)
    ref = randomBytes(16).toString('hex')
    const dir = path.join(root,ref)
    await fs.mkdir(dir,{mode:0o700})
    await save(path.join(dir,'catalog.json'),{...catalog,ref,pageSize,scopeKey:sessionScope(),expiresAt:now+lifetime})
  }
  const search = await openSearch(ref,root,now), data = search.data
  const {rows,page,pages,start,total} = pageOf(data.rows,args,data.pageSize)
  const items = await batches(rows.map((_,i) => start+i+1),3,async item => {
    const d = await materialize(search,item,read,now)
    const primary = d.options.filter(o => o.primary)
    const preview=primary.slice(0,3).map(o=>displayedOption(o,now))
    await recordShown(search.dir,item,preview)
    return {item,title:d.title,endsAt:d.endsAt,multiple:d.multiple,volume:d.volume,preview,
      optionCount:primary.length,buyable:d.options.some(o => !o.restriction),restriction:d.options.find(o=>o.restriction)?.restriction}
  })
  return {view:'predict-search',ref,expiresAt:new Date(data.expiresAt).toISOString(),query:data.query,sort:data.sort,
    group:data.group,scope:data.scope,tradableOnly:data.tradableOnly,page,pages,total,items}
}

export async function eventCard(args,{read=venue,root=defaultRoot,now=Date.now()}={}) {
  const search = await openSearch(args.search,root,now)
  const item = integer(args.item,search.data.rows.length,'事件编号')
  const d = await materialize(search,item,read,now)
  const terms = args.filter?.trim() ? searchTerms(args.filter) : []
  const primary = d.options.filter(o => o.primary &&
    (!terms.length || textMatch(terms,[o.candidate,o.question,o.originalQuestion,o.label,o.originalLabel])))
  const {rows,page,pages,total} = pageOf(primary,args,10)
  const ids = [...new Set(rows.map(o => o.marketId))]
  const books = await marketData(ids,'quotes',read).catch(() => new Map())
  const opposites=new Map(d.options.filter(o=>!o.primary).map(o=>[o.marketId,o]))
  const visible=rows.flatMap(o=>opposites.has(o.marketId)?[o,opposites.get(o.marketId)]:[o])
  const options = visible.map(o => {
    const q = books.get(o.marketId), at = q?.updateTimestampMs
    return {...displayedOption(o,now),...quoteSide(q,o.indexSet),bookAt:Number.isSafeInteger(at) && at>0 && at<8.64e15 ? new Date(at).toISOString() : null}
  })
  await recordShown(search.dir,item,options)
  return {...d,view:'predict-event',ref:args.search,options,page,pages,total,sort:search.data.sort,
    categorySource:'https://api.predict.fun/v1/categories/'+d.slug}
}

export async function selectedOutcome(args,{root=defaultRoot,now=Date.now(),forTrade=true}={}) {
  check(args.market === undefined && args.outcome === undefined,'请仅使用本次列表的选项，或单独指定市场与方向。')
  const search = await openSearch(args.search,root,now)
  const item = integer(args.item,search.data.rows.length,'事件编号')
  let view
  try { view=await readJson(path.join(search.dir,'item-'+item+'.json')) } catch(e) { if(e.code !== 'ENOENT') throw e }
  check(view,'请先展示这个事件再选择。')
  const choice = view.options[integer(args.choice,view.options.length,'选项编号')-1]
  try { await fs.access(path.join(search.dir,'shown-'+item+'-'+choice.number)) }
  catch(e) { if(e.code!=='ENOENT') throw e; throw new Error('请先展开并查看这个选项。') }
  if (forTrade) check(!choice.restriction,'这个选项仅供浏览：'+choice.restriction)
  return {...choice,slug:view.slug,endsAt:view.endsAt}
}
