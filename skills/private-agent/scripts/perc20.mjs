#!/usr/bin/env node
import fs from 'node:fs/promises'
import {stepStatus,relayRequestId} from './receipts.mjs'
import {parseArgs} from 'node:util'
import {createHash} from 'node:crypto'
import {getAddress, keccak256} from 'viem'
import {check, config, intentPath, json, save, wasmWallet, withVault} from './local.mjs'
import {accountBalance, accountKeys, assetState, prepare, reservations, rpc, scan} from './protocol.mjs'
import {tradeCommands,tradeCommand} from './trade.mjs'
import {dashboard} from './dashboard.mjs'
import {pancakePair} from './market-cards.mjs'
import {displayRoutes} from './predict-routes.mjs'
import {marketDetails} from './trade-venue.mjs'
import {discoverCatalog} from './predict-catalog.mjs'
import {searchCard,eventCard,selectedOutcome} from './predict-discovery.mjs'
import {renderCard} from './render-cards.mjs'
import {agentIdStatus, baw, requireAgentId} from './agent-id.mjs'
import {doctor} from './setup.mjs'

const opts = {route:{type:'string'},id:{type:'string'},asset:{type:'string'},from:{type:'string'},to:{type:'string'},amount:{type:'string'},
  operation:{type:'string'},account:{type:'string'},step:{type:'string'},hash:{type:'string'},sponsored:{type:'boolean'},
  evidence:{type:'boolean'},quote:{type:'string'},query:{type:'string'},market:{type:'string'},outcome:{type:'string'},
  token:{type:'string'},'slippage-bps':{type:'string'},register:{type:'boolean'},format:{type:'string'},page:{type:'string'},limit:{type:'string'},
  search:{type:'string'},item:{type:'string'},choice:{type:'string'},alias:{type:'string',multiple:true},sort:{type:'string'},group:{type:'string'},
  'tradable-only':{type:'boolean'},directory:{type:'boolean'},'directory-pages':{type:'string'},filter:{type:'string'}}
const raw = process.argv.slice(2)
const grouped = (raw[0]==='predict' || raw[0]==='pancake') && raw[1] && !raw[1].startsWith('-')
let [command,...rest] = grouped ? [raw[0]+'-'+raw[1], ...raw.slice(2)] : raw
const args = parseArgs({args:rest,options:opts,strict:true}).values
if (command === 'shield' || command === 'unshield') {
  args.operation = command
  command = 'prepare'
}
const account = Number(args.account ?? 0)
const views = ['dashboard','pancake-pair','predict-market','predict-search','predict-markets','predict-event']
const validHash = h => typeof h === 'string' && /^0x[0-9a-f]{64}$/i.test(h)
const same = (a,b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()
const hashText = s => createHash('sha256').update(s).digest('hex')
const safeId = s => typeof s === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(s)

function summary(p) {
  return {id:p.id,stage:p.stage,operation:p.operation,asset:p.asset,from:p.from,recipient:p.recipient,
    amount:p.amount,grossUnits:p.grossUnits,netUnits:p.netUnits,feeUnits:p.feeUnits,
    signing:p.relay?'relayer':'evm-wallet',transactions:p.transactions.map((t,i)=>({step:i,to:t.to,valueWei:t.value,
      calldataHash:keccak256(t.data),status:p.steps?.[i]?.status || 'ready',hash:p.steps?.[i]?.hash,orderId:p.steps?.[i]?.orderId,
      walletStatus:p.steps?.[i]?.walletStatus})),
    requestId:p.relayState?.id,relayHash:p.relayState?.hash,relayStatus:p.relayState?.lastStatus,
    relayError:p.relayState?.lastError,...(args.evidence ? {outputs:p.outputs,spentNullifiers:p.spentNullifiers} : {})}
}
async function loadIntent(id) {
  return JSON.parse(await fs.readFile(intentPath(id),'utf8'))
}
function requestHash() {
  return hashText(json([args.operation,args.asset,args.amount,getAddress(args.from),args.to || null,account,!!args.sponsored]))
}
async function reservedInputs(pool) {
  return reservations(pool)
}
async function prepareOnce(seed) {
  const file = intentPath(args.id), request = requestHash()
  try {
    const old = await loadIntent(args.id)
    check(old.requestHash === request,'Intent ID already belongs to another request.')
    return summary(old)
  } catch (e) { if (e.code !== 'ENOENT') throw e }
  const a = await assetState(args.asset)
  const p = await prepare(await wasmWallet(),seed,account,args,a,await reservedInputs(a.pool))
  p.requestHash=request
  p.steps=p.transactions.map(()=>({status:'ready'}))
  await save(file,p)
  return summary(p)
}
function selected(p) {
  const n = args.step === undefined ? p.steps.findIndex(s=>s.status!=='finalized') : Number(args.step)
  check(Number.isSafeInteger(n) && n>=0 && n<p.transactions.length,'No outstanding wallet step')
  check(p.steps.slice(0,n).every(s=>s.status==='finalized'),'Finalize the preceding wallet step first')
  return [n,p.transactions[n],p.steps[n]]
}
async function reconcile(p, file) {
  if (p.relay) {
    if (!p.relayState || p.stage==='refused') return summary(p)
    const state=p.relayState || {}
    if (!state.id) state.id=relayRequestId(p.expectedRelayTx)
    let candidates=state.hash ? [state.hash] : []
    if (p.stage!=='finalized' && state.id) {
      const res=await fetch(config.relayer+'/tx/requests/'+encodeURIComponent(state.id),{signal:AbortSignal.timeout(20000)})
      if (res.status===404 && !state.hash) return summary(p)
      if (res.status!==404) {
        check(res.ok,'Cannot query the original relayer request')
        const q=await res.json()
        check(q.request_id===state.id,'Unexpected relayer request')
        candidates=[...new Set([q.tx_hash,...(q.tx_hashes || []),...candidates].filter(validHash))]
        state.lastStatus=q.status
        state.lastError=typeof q.error==='string' ? q.error.slice(0,280) : undefined
        if (!candidates.length && ['failed','expired'].includes(q.status)) p.stage='refused'
      }
    }
    for (const h of candidates) {
      state.hash ??= h
      const result=await stepStatus(p.expectedRelayTx,h)
      if (result!=='pending') {
        state.hash=h; p.stage=result; break
      }
    }
    p.relayState=state
  } else {
    for (const [i,s] of p.steps.entries()) {
      if (!s.hash) continue
      const result=await stepStatus(p.transactions[i],s.hash,p.from)
      if (result!=='pending') s.status=result
      if (result==='reverted') p.stage='reverted'
    }
    if (p.steps.length && p.steps.every(s=>s.status==='finalized')) p.stage='finalized'
  }
  await save(file,p)
  return summary(p)
}
async function act() {
  const file=intentPath(args.id), p=await loadIntent(args.id)
  if (command==='show') return summary(p)
  if (command==='reconcile') return reconcile(p,file)
  check(!['cancelled','refused','reverted'].includes(p.stage),'Intent is closed with status '+p.stage)
  if (command==='cancel') {
    check(p.stage==='prepared' && p.steps.every(s=>s.status==='ready') && !p.relayState,'Submission may already exist; retain this intent')
    p.stage='cancelled'; await save(file,p); return summary(p)
  }
  if (command==='record' && p.relay) {
    check(validHash(args.hash),'Invalid original relay hash')
    check(!p.relayState?.hash || same(p.relayState.hash,args.hash),'Existing relay hash differs')
    if (!await rpc('eth_getTransactionByHash',[args.hash])) throw new Error('Original transaction is not yet visible')
    await stepStatus(p.expectedRelayTx,args.hash)
    p.relayState={...p.relayState,hash:args.hash}
    return reconcile(p,file)
  }
  if (command==='relay') {
    check(p.relay,'This operation is paid by the EVM wallet')
    if (p.relayState) return reconcile(p,file)
    check(p.from,'Missing original BSC wallet on this intent')
    await requireAgentId(p.from)
    const id=relayRequestId(p.expectedRelayTx)
    p.stage='relay-submitted'; p.relayState={id,submitted:true}; await save(file,p)
    const res=await fetch(config.relayer+p.relay.path,{method:'POST',headers:{'Content-Type':'application/json'},
      body:p.relay.json,signal:AbortSignal.timeout(90000)})
    if ([400,422,429].includes(res.status)) {
      const details=await res.text()
      p.stage='refused'; p.relayState={id,httpStatus:res.status}; await save(file,p)
      throw new Error('Relayer refused original request with HTTP '+res.status+': '+details.slice(0,320))
    }
    check(res.ok,'Relayer result unknown; retain original intent and reconcile')
    const q=await res.json()
    check(safeId(q.request_id) || validHash(q.tx_hash),'Relayer response unresolved; retain original intent')
    check(!q.request_id || q.request_id===id,'Relayer request differs from prepared calldata')
    p.relayState={id:q.request_id,hash:q.tx_hash,lastStatus:q.status}; await save(file,p)
    return summary(p)
  }
  check(!p.relay,'Use relay for this prepared operation')
  const [i,tx,s]=selected(p)
  if (command==='record') {
    check(validHash(args.hash) && (!s.hash||same(s.hash,args.hash)),'Original wallet transaction hash required')
    check(await rpc('eth_getTransactionByHash',[args.hash]),'Original transaction is not yet visible')
    await stepStatus(tx,args.hash,p.from)
    s.hash=args.hash; s.status='submitted'; return reconcile(p,file)
  }
  check(same(p.from,tx.from) && tx.chainId === 56,'Stored transaction differs from the original BSC wallet or chain')
  await requireAgentId(tx.from)
  if (command==='wallet-request') {
    check(['ready','exported'].includes(s.status),'A wallet request already exists; reconcile its result first')
    s.status='exported'; p.stage='awaiting-wallet'; await save(file,p)
    return {id:p.id,step:i,transaction:tx}
  }
  if (command==='wallet-preview') {
    if (s.status==='previewed' && (!s.previewSummary.expiresAt || s.previewSummary.expiresAt>Date.now())) {
      return {id:p.id,step:i,...s.previewSummary}
    }
    check(['ready','previewed'].includes(s.status),'This wallet step was already exported or submitted')
    check(baw(['wallet','settings']).devMode?.enabled===true,'Enable Developer Mode in the Binance App before previewing a contract call.')
    const r=baw(['contract-call','preview','--binanceChainId','56','--from',tx.from,'--to',tx.to,'--value',tx.value,'--inputData',tx.data])
    check(safeId(r.requestId) && /^0+$/.test(String(r.simulationResult?.simulationCode)) && !r.simulationResult.simulationErrorDetail,
      'The official wallet did not confirm successful simulation')
    s.requestId=r.requestId; s.status='previewed'; p.stage='wallet-previewed'
    s.previewSummary={target:tx.to,valueWei:tx.value,calldataHash:keccak256(tx.data),parsedTx:r.parsedTx,simulationCode:r.simulationResult.simulationCode,
      riskDetails:r.risks?.riskDetails || [],riskBehaviors:r.risks?.riskBehaviors || [],addressRisks:r.risks?.addresses || {},
      balanceChanges:r.simulationResult.balanceChanges || [],allowanceChanges:r.simulationResult.allowanceChanges || [],
      authorityChanges:r.simulationResult.authorityChanges || [],expiresAt:r.expiresAt,requireConfirmation:r.requireConfirmation}
    await save(file,p); return {id:p.id,step:i,...s.previewSummary}
  }
  check(command==='wallet-execute' && s.status==='previewed' && s.requestId,'A successful saved wallet preview is required')
  check(!s.previewSummary.expiresAt || s.previewSummary.expiresAt>Date.now(),'Wallet preview expired. Obtain and review a new preview.')
  s.status='execution-requested'; p.stage='awaiting-wallet'; await save(file,p)
  const r=baw(['contract-call','execute','--requestId',s.requestId])
  if (validHash(r.txHash || r.hash)) {s.hash=r.txHash || r.hash; s.status='submitted'}
  s.orderId=r.orderId; s.walletStatus=r.status; await save(file,p)
  return {id:p.id,step:i,status:s.status,walletStatus:s.walletStatus,orderId:s.orderId,hash:s.hash}
}
async function main() {
  if (command==='doctor') return doctor()
  check(!args.register || (command==='pancake-buy' && args.token), '--register is only valid for an explicitly approved Pancake token purchase')
  if (views.includes(command)) {
    check(['markdown','json'].includes(args.format ?? 'markdown'), 'Use --format markdown or json')
    if (command==='dashboard') return dashboard(args)
    if (command==='pancake-pair') return pancakePair(args.token)
    if (command==='predict-event') return eventCard(args)
    // Preserve the original JSON array for clients using the bare "markets --query" command.
    if (command==='predict-markets' && Object.keys(args).every(k => k==='query')) {
      const catalog=await discoverCatalog({...args,group:'market'})
      return catalog.rows.slice(0,15).map(row => {
        const m=row.markets[0]
        return {id:Number.isSafeInteger(Number(m.id)) ? Number(m.id) : m.id,title:m.question,outcomes:m.outcomes.map(o=>o.name)}
      })
    }
    if (command==='predict-search' || command==='predict-markets') return searchCard(args,{routes:args.search ? undefined : await displayRoutes()})
    if (args.search || args.item || args.choice) return marketDetails((await selectedOutcome(args,{forTrade:false})).marketId,await displayRoutes())
    return marketDetails(args.market,await displayRoutes())
  }
  if (!command || command==='help' || command==='predict' || command==='pancake') return {program:'private-agent',commands:['doctor','init','address','balance','network','agent-id','shield','unshield','prepare','show','wallet-preview',
    'wallet-execute','wallet-request','record','relay','reconcile','cancel',...tradeCommands,...views].map(name=>name.replace(/^(predict|pancake)-/,'$1 ')),chain:56,assets:Object.keys(config.assets)}
  if(tradeCommands.includes(command))return tradeCommand(command,{...args,account:args.account ?? '0'})
  if (command==='agent-id') return agentIdStatus()
  if (command==='prepare') args.from = await requireAgentId(args.from)
  if (command==='network') {
    const a=await assetState(args.asset), relay=await (await fetch(config.relayer+'/healthz')).json()
    check(relay.gas_policy?.chain_id===56,'Relayer chain mismatch')
    return {chainId:56,asset:a.symbol,pool:a.pool,confirmedBlock:Number(BigInt(a.at)),indexer:config.indexer,relayer:config.relayer}
  }
  return withVault(command==='init',async seed=>{
    if (command==='init' || command==='address') {
      const keys=accountKeys(await wasmWallet(),seed,account)
      return {chainId:56,account,address:keys.address}
    }
    if (command==='balance') {
      const wasm=await wasmWallet(), keys=accountKeys(wasm,seed,account), a=await assetState(args.asset)
      const {notes,indexedThrough}=await scan(wasm,keys,a,seed)
      const {rows,amounts} = accountBalance(notes,await reservedInputs(a.pool),a)
      return {chainId:56,account,balanceScope:'account',address:keys.address,asset:a.symbol,...amounts,
        indexedThrough,finalizedBlock:Number(BigInt(a.at)),...(args.evidence ? {notes:rows.map(x=>({
          cmx:x.note.cmx_hex,nullifier:x.nf,state:x.state}))} : {})}
    }
    if (command==='prepare') return prepareOnce(seed)
    check(['show','cancel','record','wallet-request','wallet-preview','wallet-execute','relay','reconcile'].includes(command),'Unknown command')
    return act()
  })
}
try {
  const result=await main()
  process.stdout.write((result?.view && views.includes(command) && args.format!=='json' ? renderCard(result) : json(result))+'\n')
}
catch(e) { process.stderr.write((e instanceof Error?e.message:String(e))+'\n'); process.exitCode=1 }
