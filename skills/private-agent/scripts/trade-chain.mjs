import {AbiCoder, Contract, Interface, id, keccak256, toBeHex, zeroPadValue, ZeroAddress} from 'ethers'
import {asHex,call,frozenPath,index,proveSpend,publicCall,rpc,wireJson} from './protocol.mjs'
import {check,config,plain} from './local.mjs'
import {relayRequestId,stepStatus} from './receipts.mjs'
import {deploymentRoute,ordinaryRoute,routeField} from './predict-routes.mjs'
import {PANCAKE_SWAP_ABI,PREDICT_TRADE_SESSION_ABI,ERC1155_SHIELD_PREDICT_ABI} from './ecosystem-codec.mjs'

export const ec=config.ecosystem, cash=config.assets.USDT
export const same=(a,b)=>typeof a==='string' && typeof b==='string' && a.toLowerCase()===b.toLowerCase()
export const pcs=new Interface(PANCAKE_SWAP_ABI)
export const sess=new Interface([...PREDICT_TRADE_SESSION_ABI,
  'event BuySessionOpened(uint256 indexed sessionId,address indexed ephemeral,uint256 budget,uint64 deadline,bytes32 marketKey)',
  'event SellSessionOpened(uint256 indexed sessionId,address indexed ephemeral,uint256 tokenId,uint256 shares,uint64 deadline,bytes32 marketKey)'])
export const sharesAbi=new Interface(ERC1155_SHIELD_PREDICT_ABI)
const outputs=new Interface(['event PredictOnchainShielded(bytes32 indexed cmx,uint256 v)','event Predict1155Shielded(bytes32 indexed cmx,uint256 indexed tokenId,uint256 v)'])
const fr=21888242871839275222246405745257275088548364400416034343698204186575808495617n
export const tokenField=raw=>String(BigInt(raw)%fr)
export const openingArray=o=>['gdX','gdY','pkdX','pkdY','psi','rho','rcm'].map(k=>String(o[k]))
export const hexWord=n=>zeroPadValue(toBeHex(n),32)
export async function ecosystemReady(venue='all', requireSponsor=false) {
  // The original library form ecosystemReady(requireSponsor) checks both venues.
  if(typeof venue==='boolean'){requireSponsor=venue;venue='all'}
  check(['predict','pancake','all'].includes(venue),'Unknown ecosystem venue')
  const res=await fetch(config.relayer+'/ecosystem/config',{signal:AbortSignal.timeout(10000)})
  check(res.ok,'BSC ecosystem Relayer unavailable (HTTP '+res.status+')')
  const live=await res.json()
  check(live.enabled===true && live.version===1 && live.chainId===56 && same(live.cashPool,cash.pool),
    'Relayer network or USDT pool differs from this Skill')
  if(venue!=='predict'){
    check(same(live.coordinator,ec.coordinator) && same(live.pair,ec.pair),'Pancake Relayer deployment differs from this Skill')
    if(live.pancakeTokenRoutes===true)check(same(live.adapter,ec.adapter) && same(live.multiAssetPool,ec.multiAssetPool),
      'Relayer token routes use a different Pancake adapter or pool')
    const [adapter,pool,owner,runtimes,grants]=await Promise.all([
      call(ec.coordinator,'adapter() view returns (address)'),call(ec.coordinator,'multiAssetPool() view returns (address)'),
      call(ec.adapter,'coordinator() view returns (address)'),
      Promise.all(['coordinator','adapter','multiAssetPool'].map(async key=>keccak256(await rpc('eth_getCode',[ec[key],'latest']))===ec[key+'Hash'])),
      Promise.all([cash.pool,config.assets.BNB.pool,ec.multiAssetPool].map(target=>call(target,'predictCoordinatorCodehash(address) view returns (bytes32)',[ec.coordinator])))])
    check(runtimes.every(Boolean) && grants.every(hash=>same(hash,ec.coordinatorHash)),'Pancake runtime or pool admission changed')
    check(same(adapter,ec.adapter) && same(pool,ec.multiAssetPool) && same(owner,ec.coordinator),'Pancake coordinator, adapter or multi-asset pool binding changed')
    if(venue==='pancake')return live
  }
  check(['sharesPool','session','exchange'].every(k=>same(live[k],ec[k])),'Predict Relayer deployment differs from this Skill')
  if(requireSponsor){
    check(same(live.ephemeralCalls,ec.ephemeralCalls),'Relayer EphemeralCalls differs from this Skill')
    check(live.predictSponsor?.supportsERC1155===true && same(live.predictSponsor?.delegation,ec.ephemeralCalls) && same(live.predictSponsor?.runtimeHash,ec.ephemeralCallsHash) &&
      /^0x[0-9a-f]{40}$/i.test(live.predictSponsor?.relayer),'BSC Relayer sponsorship unavailable or deployment differs')
  }
  const [pool,shares,code,...grants]=await Promise.all([
    call(ec.session,'privacyPool() view returns (address)'),call(ec.session,'sharesPool() view returns (address)'),rpc('eth_getCode',[ec.session,'latest']),
    ...[cash.pool,ec.sharesPool].map(p=>call(p,'predictCoordinatorCodehash(address) view returns (bytes32)',[ec.session]))])
  check(same(pool,cash.pool)&&same(shares,ec.sharesPool)&&keccak256(code)===ec.sessionHash&&grants.every(h=>h===ec.sessionHash),'Session or pool admission changed')
  return live
}
export function events(receipt,target,abi,name) {
  return receipt.logs.filter(log=>same(log.address,target)).flatMap(log=>{
    try {const e=abi.parseLog(log);return e?.name===name?[e.args]:[]} catch{return []}
  })
}
export async function verifyPredictRoute(live,id,saved,requireIndex=!saved) {
  const r=deploymentRoute(id,live)
  if(saved) check(['ctf','exchange','session','sharesPool','sessionHash'].every(k=>same(r[k],saved[k])) &&
    saved.id===id && (r.adapter ? same(r.adapter,saved.adapter) : !saved.adapter),'Predict 结算通道和已确认报价不一致')
  if(id==='standard') return r // ecosystemReady already checked its pinned Session and grants.
  const read=(addr,method)=>call(addr,method+'() view returns (address)')
  const [collateral,venueCtf,actualCtf,adapterCash,underlying,pool,shares,ctf,poolCtf,scale,code,...grants]=await Promise.all([
    read(r.exchange,'getCollateral'),read(r.exchange,'getCtf'),r.adapter ? read(r.adapter,'ctf') : r.ctf,
    r.adapter ? read(r.adapter,'col') : cash.address,
    read(r.session,'usdt'),read(r.session,'privacyPool'),read(r.session,'sharesPool'),
    read(r.session,'conditionalTokens'),read(r.sharesPool,'ctf'),call(r.sharesPool,'scale() view returns (uint256)'),rpc('eth_getCode',[r.session,'latest']),
    ...[cash.pool,r.sharesPool].map(p=>call(p,'predictCoordinatorCodehash(address) view returns (bytes32)',[r.session]))])
  check(same(collateral,cash.address) && same(venueCtf,r.adapter ?? r.ctf) && same(actualCtf,r.ctf) && same(adapterCash,cash.address) && scale===10n**12n &&
    same(underlying,cash.address) && same(pool,cash.pool) && same(shares,r.sharesPool) && same(ctf,r.ctf) && same(poolCtf,r.ctf) &&
    code!=='0x' && same(keccak256(code),r.sessionHash) && grants.every(h=>same(h,r.sessionHash)), 'Predict 链上份额或现金结算授权不匹配')
  if(r.isYieldBearing) {
    const verifiers=['groth16Verifier','bindingVerifier','cmxConfirmVerifier']
    const sameVerifiers=await Promise.all(verifiers.map(async method=>{
      const [active,known]=await Promise.all([read(r.sharesPool,method),read(ec.sharesPool,method)])
      return same(active,known)
    }))
    check(sameVerifiers.every(Boolean),'Predict 份额池的证明密钥与本机证明器不匹配')
  }
  if(r.isYieldBearing && requireIndex) {
    const status=await index('status',r.sharesPool)
    check(status.canonical===true && status.frozen_paths_ready===true && same(status.pool_address,r.sharesPool),
      'Predict 份额池索引或 Merkle 路径尚未就绪')
  }
  return r
}
export async function verifyOutcome(route,market) {
  if(route.id==='standard') return // Existing journals can predate complementTokenId.
  const [condition,complement]=await Promise.all([
    call(route.exchange,'getConditionId(uint256) view returns (bytes32)',[BigInt(market.tokenId)]),
    call(route.exchange,'getComplement(uint256) view returns (uint256)',[BigInt(market.tokenId)])])
  check(same(condition,market.marketKey) && String(complement)===market.complementTokenId,
    'Predict 交易所登记的市场条件或互补份额与报价不一致')
}
export async function sharesState(a,tokenId,route=ordinaryRoute()) {
  const scale=await call(route.sharesPool,'scale() view returns (uint256)',[],a.at)
  check(scale===10n**12n,'Shares scale changed')
  return {symbol:'SHARES',pool:route.sharesPool,routeId:route.id,noteDecimals:6,scale,at:a.at,tokenId}
}
export async function shareWithdrawal(wasm,seed,account,a,row,to) {
  const [frozen,leaves,max]=await Promise.all([call(a.pool,'cmxFrozenRoot() view returns (uint256)',[],a.at),
    index('frozen_leaves',a.pool),call(a.pool,'maxActions() view returns (uint256)',[],a.at)])
  const units=BigInt(row.note.value_sats), tid=BigInt(a.tokenId), context=hexWord(tid)
  const req={seed_hex:seed.toString('hex'),account_id:account,bip44_coin_type:60,chain_id:56,pool_address:a.pool,
    anchor_hex:row.path.anchor_hex,expected_frozen_root:hexWord(frozen),frozen_blacklist:leaves.leaves,max_actions:Number(max),
    spend_notes:[row.note],merkle_path_overrides:[row.path],unshield_amount_sats:units,recipient_evm:to,executor_hex:ZeroAddress,
    recipient_meta_hex:keccak256(AbiCoder.defaultAbiCoder().encode(['address','uint256','bytes32'],[to,0n,context]))}
  const {final}=await proveSpend(wasm,req,tokenField(a.tokenId))
  return request('/ecosystem/submit',{operation:'predict-shares-unshield',...routeField(a.routeId),token_id:a.tokenId,units,recipient:to,bundle:final.bundle},
    a.pool,sharesAbi.encodeFunctionData('unshield',[tid,units,to,context,ZeroAddress,publicCall(final.bundle)]))
}
export function request(path,body,to,data) {
  const tx={to,data,value:'0'}
  return {path,body:typeof body==='string'?body:wireJson(body),tx,requestId:relayRequestId(tx)}
}
export async function fundingConfirmed(steps) {
  for (const step of steps) {
    const response = await fetch(config.relayer + '/tx/requests/' + step.requestId, {signal:AbortSignal.timeout(12000)})
    check(response.ok, 'Cannot verify private funding confirmation at Relayer')
    const record = await response.json()
    check(record.request_id === step.requestId, 'Unexpected private funding request ID')
    if (record.status !== 'confirmed') return false
  }
  return true
}
export async function advanceRequest(s,save,submit=true) {
  if (s.done) return true
  const q=await fetch(config.relayer+'/tx/requests/'+s.requestId,{signal:AbortSignal.timeout(12000)})
  let result
  if (q.status===404) {
    if(s.hash){
      result={request_id:s.requestId,status:'submitted',tx_hash:s.hash}
    } else {
      if (!submit) return false
      s.attempted=true;await save()
      const r=await fetch(config.relayer+s.path,{method:'POST',headers:{'Content-Type':'application/json'},body:s.body,signal:AbortSignal.timeout(90000)})
      check(r.ok,'Relayer HTTP '+r.status+' for '+s.path+'; resume the original trade')
      result=await r.json()
    }
  } else {check(q.ok,'Cannot reconcile original Relayer request');result=await q.json()}
  check(result.request_id===s.requestId,'Unexpected Relayer request ID')
  s.status=result.status
  const hashes=new Set([result.tx_hash,...(result.tx_hashes||[]),s.hash].filter(Boolean))
  if (s.status==='failed' && hashes.size===0) s.definitelyFailed=true
  for (const h of hashes) {
    const status=await stepStatus(s.tx,h,s.sponsor)
    if (status==='reverted') {s.hash=h;s.status='reverted';s.definitelyFailed=true;await save();throw Error('On-chain transaction reverted: '+h)}
    if (status==='finalized') {s.hash=h;s.status='finalized';s.done=true;break}
  }
  await save()
  check(!['failed','expired','reverted'].includes(s.status),'Relayer closed request '+s.requestId+' with status '+s.status)
  return !!s.done
}
export function recoverNotes(wasm,keys,t,receipt,targets) {
  for (const [pool,opening,tokenId] of targets) {
    const list=events(receipt,pool,outputs,tokenId?'Predict1155Shielded':'PredictOnchainShielded')
    check(list.length<=1,'Ambiguous output in settlement receipt')
    for (const e of list) {
      if (tokenId) check(e.tokenId===BigInt(tokenId),'Different share token in settlement')
      const result=plain(wasm.predict_recover_note({ivk_le_hex:keys.bn254_ivk_hex,opening:opening.opening,d_hex:opening.d_hex,
        value_units:String(e.v),cmx_be_hex:e.cmx,...(tokenId?{token_id:tokenField(tokenId)}:{})}))
      check(result.owned_note && same(asHex(result.owned_note.cmx_hex),e.cmx) && BigInt(result.owned_note.value_sats)===e.v,'Output note does not belong to this wallet')
      if (!t.notes.some(x=>same(asHex(x.note.cmx_hex),e.cmx))) t.notes.push({pool,tokenId,note:result.owned_note,txHash:receipt.transactionHash})
    }
  }
}
