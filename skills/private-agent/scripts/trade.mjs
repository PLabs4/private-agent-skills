import fs from 'node:fs/promises'
import {createHash, hkdfSync, randomBytes} from 'node:crypto'
import {AbiCoder, Interface, Wallet, ZeroAddress, formatUnits, getAddress, id as hashId, keccak256} from 'ethers'
import {check,config,json,localJournals,plain,save,tradePath,wasmWallet,withVault} from './local.mjs'
import {accountBalance,accountKeys,amountText,amountUnits,asHex,assetState,call,frozenPath,prepare,reservations,rpc,scan,selectLiveNotes} from './protocol.mjs'
import {quoteIntent,pancakeContext,pancakeContextV2,readCoordinator,routeData,signOpenBuy,signOpenSell,signClose} from './ecosystem-codec.mjs'
import {advanceRequest,cash,ec,ecosystemReady,events,fundingConfirmed,openingArray,pcs,recoverNotes,request,same,sess,sharesState,shareWithdrawal,verifyOutcome,verifyPredictRoute} from './trade-chain.mjs'
import {getOrder,login,marketDetails,matchTransactions,placeOrder,predictQuote,readProvider,signedOrder} from './trade-venue.mjs'
import {availableRoutes,ordinaryRoute,positionRouteId,routeField} from './predict-routes.mjs'
import {selectedOutcome} from './predict-discovery.mjs'
import {approvalRoute,historicalDelegate,prepareClearDelegation,prepareSponsoredApproval,usesHistoricalDelegate,verifySponsoredApproval,verifySponsoredClear,verifySponsoredOpen} from './sponsor.mjs'
import {registrationSnapshot} from './asset-registrar.mjs'
import {stepStatus} from './receipts.mjs'
import {requireAgentId} from './agent-id.mjs'

export {batchHash as approvalBatchHash} from './ecosystem-codec.mjs'

export const tradeKinds=['pancake-buy','pancake-sell','predict-buy','predict-sell']
export const tradeCommands=[...tradeKinds,
  'predict-execute','predict-resume','predict-status','predict-refund',
  'pancake-execute','pancake-resume','pancake-status',
  'predict-position','pancake-position','pancake-preflight','predict-preflight']
const digest=x=>createHash('sha256').update(json(x)).digest('hex')
const allowanceAbi=new Interface(['function approve(address,uint256)','function setApprovalForAll(address,bool)'])
// The 052b4d39 quote omitted an approval mode. Earlier self-funded quotes always specified their BNB reservation.
const isSponsored=t=>t.kind.startsWith('predict') && (t.terms.approvalMode==='relayer-7702' ||
  (!t.terms.approvalFundingBNB && !t.steps?.gas))
const isTerminal=s=>['FILLED','CANCELLED','CANCELED','EXPIRED','INVALIDATED','REJECTED','FAILED'].includes(s)
const gasUnits=2100n // 0.000021 private BNB, includes the pool withdrawal fee and at most three approvals.
const assetFor=(cmd)=>cmd==='pancake-sell'?'BNB':'USDT'
const assetOut=(cmd)=>cmd==='pancake-buy'?'BNB':'USDT'
export const PANCAKE_V2_FACTORY='0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73'
function noteDecimalsFromScale(decimals, scale) {
  check(decimals>=1n && decimals<=18n,'Token decimals are outside 1..18')
  let n=scale, drop=0
  const max=Number(decimals)
  while(n%10n===0n && drop<max){n/=10n;drop++}
  check(n===1n,'Token scale is not a power of ten under its public decimals')
  return max-drop
}
export function coreSymbol(token) {
  const t=token.toLowerCase()
  if(t===config.assets.USDT.address.toLowerCase())return 'USDT'
  if(t===config.assets.USDC.address.toLowerCase())return 'USDC'
  if(t===config.assets.BNB.wrapped.toLowerCase())return 'BNB'
  return null
}
async function multiAsset(token,at) {
  const pool=ec.multiAssetPool
  check(typeof pool==='string' && /^0x[0-9a-fA-F]{40}$/.test(pool),'Set ecosystem.multiAssetPool before trading a token outside USDT, USDC and WBNB')
  const [scale,feeBps,max,grant,coordCode,decimals]=await Promise.all([
    call(pool,'scaleOf(address) view returns (uint256)',[token],at),
    call(pool,'unshieldFeeBpsOf(address) view returns (uint16)',[token],at),
    call(pool,'maxActions() view returns (uint256)',[],at),
    call(pool,'predictCoordinatorCodehash(address) view returns (bytes32)',[ec.coordinator],at),
    rpc('eth_getCode',[ec.coordinator,at]),
    call(token,'decimals() view returns (uint8)',[],at)])
  check(scale>0n,'Token is not registered on the multi-asset pool')
  check(max>=1n && max<=40n,'Multi-asset pool action limit changed')
  check(String(grant).toLowerCase()===keccak256(coordCode).toLowerCase(),'Multi-asset pool has not admitted this coordinator')
  return {symbol:token,address:token,token,tokenId:token,pool,multi:true,publicDecimals:Number(decimals),noteDecimals:noteDecimalsFromScale(decimals,scale),scale,unshieldFeeBps:Number(feeBps),maxActions:Number(max),at}
}
async function legFor(token,at) {
  const symbol=coreSymbol(token)
  check(symbol!=='USDT','Pancake trades USDT against another token')
  if(symbol){
    const asset=await assetState(symbol)
    const grant=await call(asset.pool,'predictCoordinatorCodehash(address) view returns (bytes32)',[ec.coordinator],at)
    check(same(grant,ec.coordinatorHash),symbol+' pool has not admitted this coordinator')
    return {...asset,multi:false,token}
  }
  return multiAsset(token,at)
}
async function pancakeTokenRoute(isBuy,tokenArg,amount,register) {
  const token=getAddress(tokenArg)
  let cash=await assetState('USDT')
  if(isBuy && !coreSymbol(token)){
    amountUnits(amount,cash)
    cash=await registrationSnapshot(token,cash,register)
  }
  const other=await legFor(token,cash.at)
  const pair=await call(PANCAKE_V2_FACTORY,'getPair(address,address) view returns (address)',[cash.address,other.address||other.token],cash.at)
  check(pair && !same(pair,ZeroAddress),'No Pancake V2 USDT pair for this token')
  const input=isBuy?{...cash,multi:false}:other
  const output=isBuy?other:{...cash,multi:false}
  return {input,output,pair,multi:!!(input.multi||output.multi)}
}
const tradeRoute=t=>t.terms.predictRoute ?? ordinaryRoute()
const buy=t=>t.kind.endsWith('-buy')
const fetched=async f=>JSON.parse(await fs.readFile(f,'utf8'))
function ephemeral(t,seed,provider) {
  const key=Buffer.from(hkdfSync('sha256',seed,Buffer.from(t.salt,'hex'),'PERC20.BSC.Predict:'+t.account+':'+t.id,32))
  try{return new Wallet('0x'+key.toString('hex'),provider)} finally{key.fill(0)}
}
function summary(t) {
  return {id:t.id,operation:t.kind,stage:t.stage,agentWallet:t.agentWallet,quote:t.digest,terms:t.terms,order:t.order && {
    hash:t.order.hash,id:t.order.id,status:t.order.status,filled:t.order.filled,matchTxHashes:t.order.fillTxs || [],
    matchEvidence:t.order.matchEvidence,refusalHttpStatus:t.order.httpStatus,refusal:t.order.refusal,
    refusalMessage:t.order.refusalMessage},sessionId:t.sessionId,approvalGas:t.approvalGas,
    steps:Object.entries(t.steps).map(([step,s])=>({step,requestId:s.requestId,hash:s.hash,status:s.status || (s.done?'finalized':'prepared')})),
    notes:t.notes.map(n=>({pool:n.pool,tokenId:n.tokenId,cmx:asHex(n.note.cmx_hex),units:String(n.note.value_sats),transactionHash:n.txHash,path:n.path})),
    ...(t.message?{message:t.message}:{})}
}
async function quote(command,args,account,seed,file) {
  const slippage=Number(args['slippage-bps'] || '100')
  check(Number.isInteger(slippage) && slippage>=0 && slippage<=1000,'Slippage must be 0–1000 bps')
  const inputs={kind:command,id:args.id,account,amount:args.amount,market:args.market||null,outcome:args.outcome||null,slippage}
  if(args.token){
    check(/^0x[0-9a-fA-F]{40}$/.test(args.token),'--token must be an address')
    inputs.token=getAddress(args.token)
  }
  try {
    const old=await fetched(file)
    check(old.inputHash===digest(inputs),'This ID belongs to a different trade')
    if(args.selection) check(old.terms.market?.tokenId===args.selection.tokenId &&
      old.terms.market?.marketKey?.toLowerCase()===args.selection.conditionId,'原报价对应其他份额，请重新选择交易编号。')
    return summary(old)
  }
  catch(e){if(e.code!=='ENOENT')throw e}
  const pancake=command.startsWith('pancake'), isBuy=command.endsWith('-buy')
  check(pancake?(!args.market && !args.outcome):!!args.market && !!args.outcome,'Specify market and outcome for Predict only')
  check(!args.token || pancake,'--token is a Pancake argument')
  const agentWallet = args.register ? await requireAgentId() : undefined
  const discovery=await ecosystemReady(pancake?'pancake':'predict',!pancake)
  if(inputs.token)check(discovery.pancakeTokenRoutes===true,'Relayer has not enabled verified Pancake token routes')
  const wasm=await wasmWallet(),keys=accountKeys(wasm,seed,account)
  const provider=readProvider()
  try {
    let terms
    if(pancake && inputs.token){
      const route=await pancakeTokenRoute(isBuy,inputs.token,args.amount,args.register)
      const units=amountUnits(args.amount,route.input)
      terms={chainId:56,side:isBuy?'BUY':'SELL',input:route.input.symbol,inputAmount:args.amount,inputPool:route.input.pool,
        inputUnits:String(units),slippageBps:slippage,expiresAt:Date.now()+120000,token:inputs.token,multi:route.multi,
        inputMulti:!!route.input.multi,outputMulti:!!route.output.multi,outputNoteDecimals:route.output.noteDecimals}
      const qt=await quoteIntent(provider,{pair:route.pair,inputPool:route.input.pool,outputPool:route.output.pool,debitUnits:units,slippageBps:slippage,
        ...(route.multi?{multiAssetPool:ec.multiAssetPool}:{})})
      const leg=isBuy?route.output:route.input
      Object.assign(terms,{coordinator:ec.coordinator,pair:route.pair,output:route.output.symbol,outputPool:route.output.pool,inputFeeUnits:String(qt.feeUnits),
        minOutUnits:String(qt.minOut),minReceive:amountText(qt.minOut,route.output),estimatedReceive:formatUnits(qt.amountOutWei,route.output.publicDecimals),tokenIn:qt.tokenIn,tokenOut:qt.tokenOut,
        dustWei:String(qt.dustWei),...(leg.multi?{scale:String(leg.scale),unshieldFeeBps:leg.unshieldFeeBps}:{})})
    } else {
    const input=await assetState(assetFor(command))
    const units=amountUnits(args.amount,input)
    terms={chainId:56,side:isBuy?'BUY':'SELL',input:pancake?input.symbol:isBuy?'USDT':'SHARES',inputAmount:args.amount,
      inputPool:!pancake&&!isBuy?ec.sharesPool:input.pool,inputUnits:String(units),slippageBps:slippage,expiresAt:Date.now()+120000}
    if(pancake){
      const out=await assetState(assetOut(command))
      const qt=await quoteIntent(provider,{pair:ec.pair,inputPool:input.pool,outputPool:out.pool,debitUnits:units,slippageBps:slippage})
      Object.assign(terms,{coordinator:ec.coordinator,pair:ec.pair,output:out.symbol,outputPool:out.pool,inputFeeUnits:String(qt.feeUnits),
        minOutUnits:String(qt.minOut),minReceive:amountText(qt.minOut,out),estimatedReceive:formatUnits(qt.amountOutWei,18),tokenIn:qt.tokenIn,tokenOut:qt.tokenOut,
        dustWei:String(qt.dustWei)})
    } else {
      const fee=isBuy?await call(cash.pool,'unshieldFeeOf(uint256) view returns (uint256)',[units]):0n
      check(units>fee,'Cash pool fee consumes amount')
      const market=await predictQuote(args.market,args.outcome,isBuy,(units-fee)*10n**12n,slippage,args.selection)
      const route=await verifyPredictRoute(discovery,market.routeId)
      await verifyOutcome(route,market)
      terms.inputPool=isBuy?cash.pool:route.sharesPool
      // Predict charges its taker fee in the received asset; whole private note units round down.
      const afterFeeUnits=BigInt(market.taker)*(10000n-BigInt(market.feeRateBps))/(10000n*10n**12n)
      Object.assign(terms,{cashPool:cash.pool,sharesPool:route.sharesPool,session:route.session,exchange:route.exchange,predictRoute:route,market,inputFeeUnits:String(fee),
        output:isBuy?'SHARES':'USDT',netInputWei:String((units-fee)*10n**12n),grossOutputAtLimit:formatUnits(market.taker,18),
        minReceiveIfFullyFilled:formatUnits(afterFeeUnits,6),maxVenueFeeBps:market.feeRateBps,partialFillPossible:true,
        approvalMode:'relayer-7702',approvalFundingBNB:'0',approvalGasPriceCapGwei:'0.05'})
    }
    }
    const t={...inputs,agentWallet,privacyAddress:keys.address,inputHash:digest(inputs),terms,digest:digest([inputs,terms,keys.address]),
      stage:'quoted',salt:randomBytes(32).toString('hex'),steps:{},notes:[],reservations:[]}
    await save(file,t);return summary(t)
  } finally{provider.destroy()}
}
function opening(wasm,seed,t) {
  return plain(wasm.predict_wallet_opening({seed_hex:seed.toString('hex'),account_id:t.account,bip44_coin_type:60}))
}
async function basicSpend(t,env,asset,to,amount,swap) {
  return prepare(env.wasm,env.seed,t.account,{id:t.id,from:to,to,operation:'unshield',amount,sponsored:true,swap},asset,await reservations(asset.pool,t.id))
}
const reserve=(t,pool,nfs)=>t.reservations.push(...nfs.map(nf=>({pool,nf})))
function fromBasic(p){return request(p.relay.path,p.relay.json,p.expectedRelayTx.to,p.expectedRelayTx.data)}
async function preparePancake(t,e) {
  if(t.terms.token)return preparePancakeToken(t,e)
  const a=await assetState(t.terms.input), out=await assetState(t.terms.output)
  const {adapter,treasury}=await readCoordinator(e.provider,ec.coordinator)
  check(same(adapter,ec.adapter),'Pancake adapter changed')
  const debit=BigInt(t.terms.inputUnits), min=BigInt(t.terms.minOutUnits)
  const q=await quoteIntent(e.provider,{pair:ec.pair,inputPool:a.pool,outputPool:out.pool,debitUnits:debit,slippageBps:t.slippage})
  check(q.amountOutWei>=min*q.scaleOut && String(q.feeUnits)===t.terms.inputFeeUnits,'Price or fee moved outside confirmed quote')
  t.outputOpening=opening(e.wasm,e.seed,t)
  const plan={pair:ec.pair,inputPool:a.pool,outputPool:out.pool,debitUnits:debit,minOut:min,opening:t.outputOpening.opening}
  t.context=pancakeContext({...plan,chainId:56n,coordinator:ec.coordinator,adapter,treasury})
  const p=await basicSpend(t,e,a,ec.coordinator,t.amount,{coordinator:ec.coordinator,context:t.context})
  check(p.feeUnits===t.terms.inputFeeUnits,'Pool fee changed before proof')
  t.steps.swap=request('/ecosystem/submit',{operation:'pancake-swap',input:a.symbol,debit_units:debit,min_out:min,
    opening:openingArray(plan.opening),bundle:p.bundle},ec.coordinator,pcs.encodeFunctionData('swap',[plan,routeData(ec.pair,q.tokenIn,q.tokenOut),p.privacyCall]))
  reserve(t,a.pool,p.spentNullifiers)
}
async function preparePancakeToken(t,e) {
  const cash=await assetState('USDT')
  const a=t.terms.inputMulti?await multiAsset(t.terms.token,cash.at):await assetState(t.terms.input)
  const out=t.terms.outputMulti?await multiAsset(t.terms.token,cash.at):await assetState(t.terms.output)
  const {adapter,treasury}=await readCoordinator(e.provider,ec.coordinator)
  check(same(adapter,ec.adapter),'Pancake adapter changed')
  const debit=BigInt(t.terms.inputUnits), min=BigInt(t.terms.minOutUnits)
  const q=await quoteIntent(e.provider,{pair:t.terms.pair,inputPool:a.pool,outputPool:out.pool,debitUnits:debit,slippageBps:t.slippage,
    ...(t.terms.multi?{multiAssetPool:ec.multiAssetPool}:{})})
  check(q.amountOutWei>=min*q.scaleOut && String(q.feeUnits)===t.terms.inputFeeUnits,'Price or fee moved outside confirmed quote')
  check(same(q.tokenIn,t.terms.tokenIn) && same(q.tokenOut,t.terms.tokenOut),'Pair tokens differ from the confirmed quote')
  t.outputOpening=opening(e.wasm,e.seed,t)
  const plan={pair:t.terms.pair,inputPool:a.pool,outputPool:out.pool,debitUnits:debit,minOut:min,opening:t.outputOpening.opening}
  const bound={...plan,chainId:56n,coordinator:ec.coordinator,adapter,treasury}
  t.context=t.terms.multi?pancakeContextV2({...bound,tokenIn:q.tokenIn,tokenOut:q.tokenOut,scaleIn:q.scaleIn,scaleOut:q.scaleOut}):pancakeContext(bound)
  const p=await basicSpend(t,e,a,ec.coordinator,t.amount,{coordinator:ec.coordinator,context:t.context})
  check(p.feeUnits===t.terms.inputFeeUnits,'Pool fee changed before proof')
  t.steps.swap=request('/ecosystem/submit',{operation:'pancake-swap',input:a.multi?a.token:a.symbol,debit_units:debit,min_out:min,
    opening:openingArray(plan.opening),bundle:p.bundle,token:t.terms.token,context:t.context},
    ec.coordinator,pcs.encodeFunctionData('swap',[plan,routeData(t.terms.pair,q.tokenIn,q.tokenOut),p.privacyCall]))
  reserve(t,a.pool,p.spentNullifiers)
}
async function preparePredict(t,e) {
  const a=await assetState('USDT')
  const eph=e.ephemeral.address, market=t.terms.market
  // A jurisdiction/auth refusal here occurs before any chain submission.
  await login(e.ephemeral)
  const q=await predictQuote(market.market,market.outcome,buy(t),BigInt(t.terms.netInputWei),t.slippage,market.binding)
  await verifyOutcome(tradeRoute(t),q)
  check(q.routeId===tradeRoute(t).id && q.tokenId===market.tokenId && q.marketKey===market.marketKey && BigInt(q.taker)>=BigInt(market.taker) && q.feeRateBps===market.feeRateBps,'Market terms have changed; request a new quote')
  if(!isSponsored(t)){
    const gas=await assetState('BNB')
    const gasProof=await basicSpend(t,e,gas,eph,amountText(gasUnits,gas))
    check(BigInt(gasProof.netUnits)*gas.scale>=300000n*50000000n,'Private BNB after fees cannot cover approvals')
    t.steps.gas=fromBasic(gasProof);reserve(t,gas.pool,gasProof.spentNullifiers)
  }
  if(buy(t)){
    const cashProof=await basicSpend(t,e,a,eph,t.amount)
    check(BigInt(cashProof.netUnits)*a.scale===BigInt(t.terms.netInputWei),'Shared cash withdrawal fee changed')
    t.steps.funding=fromBasic(cashProof);reserve(t,a.pool,cashProof.spentNullifiers)
  }else{
    const s=await sharesState(a,market.tokenId,tradeRoute(t)), found=await scan(e.wasm,e.keys,s,e.seed), blocked=await reservations(s.pool,t.id)
    const chosen=await selectLiveNotes(found.notes.filter(n=>!blocked.has(n.nf)),BigInt(t.terms.inputUnits),s.pool)
    for(const [i,row] of chosen.entries()){
      t.steps[i?'funding'+i:'funding']=await shareWithdrawal(e.wasm,e.seed,t.account,s,row,eph)
      reserve(t,s.pool,[row.nf])
    }
  }
  t.cashOpening=opening(e.wasm,e.seed,t);t.sharesOpening=opening(e.wasm,e.seed,t)
}
async function submitOpen(t,e) {
  const route=tradeRoute(t)
  if(!t.steps.open){
    const ep=e.ephemeral,deadline=Math.floor(Date.now()/1000)+3600
    const marketKey=hashId('predict:'+t.market),tid=BigInt(t.terms.market.tokenId)
    const amount=t.refundRequested&&!buy(t)?await call(route.ctf,'balanceOf(address,uint256) view returns (uint256)',[ep.address,tid]):BigInt(t.terms.netInputWei)
    const opts={ephemeral:ep,provider:e.provider,sessionAddress:route.session,shieldRecipient:ep.address,deadline,marketKey,
      usdtOpening:t.cashOpening.opening,sharesOpening:t.sharesOpening.opening}
    const sig=buy(t)?await signOpenBuy({...opts,budget:amount}):await signOpenSell({...opts,outcomeTokenId:tid,shares:amount})
    const firstFunding=Object.entries(t.steps).find(([name,step])=>name.startsWith('funding') && step.done)?.[1]
    check(firstFunding,'Cannot open a Session without confirmed principal')
    const body={operation:buy(t)?'predict-open-buy':'predict-open-sell',...routeField(route.id),funding_request:firstFunding.requestId,ephemeral:ep.address,
      ...(buy(t)?{budget:String(amount)}:{token_id:String(tid),shares:String(amount)}),deadline,market_key:marketKey,
      cash_opening:openingArray(opts.usdtOpening),shares_opening:openingArray(opts.sharesOpening),signature:sig}
    const args=[ep.address,ep.address,...(buy(t)?[]:[tid]),amount,deadline,marketKey,opts.usdtOpening,opts.sharesOpening,sig]
    t.steps.open=request('/ecosystem/submit',body,route.session,sess.encodeFunctionData(buy(t)?'openBuySessionFor':'openSellSessionFor',args))
    await e.save()
  }
  if(!await advanceRequest(t.steps.open,e.save))return false
  return rememberSession(t,e,t.steps.open.hash)
}
async function rememberSession(t,e,hash,verifiedReceipt) {
  const route=tradeRoute(t)
  const receipt=verifiedReceipt || await rpc('eth_getTransactionReceipt',[hash])
  const list=events(receipt,route.session,sess,buy(t)?'BuySessionOpened':'SellSessionOpened')
  check(list.length===1 && same(list[0].ephemeral,e.ephemeral.address),'Session receipt mismatch')
  const opened=list[0]
  const amount=t.steps.open && !buy(t) && t.refundRequested
    ? sess.decodeFunctionData('openSellSessionFor',t.steps.open.tx.data)[3] : BigInt(t.terms.netInputWei)
  check(same(opened.marketKey,hashId('predict:'+t.market)) && (buy(t)?opened.budget:opened.shares)===amount
    && (buy(t) || opened.tokenId===BigInt(t.terms.market.tokenId)), 'Opened Session differs from the confirmed market, asset or amount')
  t.sessionId=String(list[0].sessionId);await e.save();return true
}
export async function prepareOpenBatch(t,e) {
  const route=tradeRoute(t)
  const ep=e.ephemeral, deadline=Math.floor(Date.now()/1000)+3600
  const marketKey=hashId('predict:'+t.market), tid=BigInt(t.terms.market.tokenId)
  const amount=BigInt(t.terms.netInputWei)
  const funded=Object.entries(t.steps).find(([name,step])=>name.startsWith('funding') && step.requestId)
  check(funded,'Confirmed funding has no Relayer request')
  const opts={ephemeral:ep,provider:e.provider,sessionAddress:route.session,shieldRecipient:ep.address,deadline,marketKey,
    usdtOpening:t.cashOpening.opening,sharesOpening:t.sharesOpening.opening}
  const adapterApproval=route.adapter ? [{target:route.ctf,data:allowanceAbi.encodeFunctionData('setApprovalForAll',[route.adapter,true])}] : []
  if(buy(t)){
    const balance=await call(cash.address,'balanceOf(address) view returns (uint256)',[ep.address])
    const venue=BigInt(t.terms.market.maker)
    check(balance>=amount && venue>0n && venue<=amount,'Funded USDT no longer covers the confirmed order')
    const sig=await signOpenBuy({...opts,budget:amount})
    const openArgs=[ep.address,ep.address,amount,deadline,marketKey,opts.usdtOpening,opts.sharesOpening,sig]
    return prepareSponsoredApproval(ep,[
      {target:route.session,data:sess.encodeFunctionData('openBuySessionFor',openArgs)},
      {target:cash.address,data:allowanceAbi.encodeFunctionData('approve',[route.exchange,venue])},
      {target:cash.address,data:allowanceAbi.encodeFunctionData('approve',[route.session,balance])},
      {target:route.ctf,data:allowanceAbi.encodeFunctionData('setApprovalForAll',[route.session,true])},
      ...adapterApproval,
    ],e.sponsor,'0',{route:route.id,fundingRequest:funded[1].requestId})
  }
  const held=await call(route.ctf,'balanceOf(address,uint256) view returns (uint256)',[ep.address,tid])
  check(held>=amount,'Funded shares no longer cover the confirmed order')
  const sig=await signOpenSell({...opts,outcomeTokenId:tid,shares:amount})
  const openArgs=[ep.address,ep.address,tid,amount,deadline,marketKey,opts.usdtOpening,opts.sharesOpening,sig]
  return prepareSponsoredApproval(ep,[
    {target:route.session,data:sess.encodeFunctionData('openSellSessionFor',openArgs)},
    {target:route.ctf,data:allowanceAbi.encodeFunctionData('setApprovalForAll',[route.exchange,true])},
    {target:route.ctf,data:allowanceAbi.encodeFunctionData('setApprovalForAll',[route.session,true])},
    {target:cash.address,data:allowanceAbi.encodeFunctionData('approve',[route.session,amount])},
    ...adapterApproval,
  ],e.sponsor,'0',{route:route.id,fundingRequest:funded[1].requestId})
}
async function openTrade(t,e) {
  // Once either preparation is journaled, retries must follow that same request.
  if(!t.steps.prepare && (t.steps.open || t.refundRequested || !isSponsored(t) || process.env.PREDICT_SEPARATE_APPROVALS==='1'))return submitOpen(t,e)
  if(!t.steps.prepare){
    t.steps.prepare=await prepareOpenBatch(t,e)
    await e.save()
  }
  if(!t.steps.prepare.done && !await advanceRequest(t.steps.prepare,e.save))return false
  if(!t.sessionId){
    const receipt=await verifySponsoredOpen(t.steps.prepare,tradeRoute(t))
    return rememberSession(t,e,t.steps.prepare.hash,receipt)
  }
  return true
}
async function approve(t,e,name,token,spender,amount) {
  const ep=e.ephemeral, isCash=same(token,cash.address)
  let s=t.steps[name]
  if(isSponsored(t) && s?.body){
    const body=typeof s.body==='string'?JSON.parse(s.body):s.body
    if(!s.requestId){
      const durable=request('/ecosystem/predict/approval',approvalRoute(body),s.tx.to,s.tx.data)
      Object.assign(s,durable,{sponsor:e.sponsor});await e.save()
    }
    if(s.hash && !s.done){
      const state=await stepStatus(s.tx,s.hash,s.sponsor)
      check(state!=='reverted','Original sponsored approval reverted: '+s.hash)
      if(state!=='finalized')return false
      s.done=true;await e.save()
    }
    if(same(body.authorization?.address,historicalDelegate)){
      // Reconcile the original approval first. A refund can settle the existing session
      // without placing the venue order, even when the retired approval was never accepted.
      if(!s.done && !await advanceRequest(s,e.save,false)){
        t.message='Original approval is unresolved. Resume its receipt or refund the funded Session.';await e.save();return false
      }
      if(s.hash && !s.verified){await verifySponsoredApproval(s,token,spender,amount,isCash);s.verified=true;await e.save()}
      name+='-receiver';s=t.steps[name]
    }else if(s.done && !s.hash){
      // Older clients inferred approval from allowance. Retain that observation in the journal.
      name+='-receipt';s=t.steps[name]
    }
  }
  if(!s){
    if(isCash && amount===0n)return true
    const existing=isCash?await call(token,'allowance(address,address) view returns (uint256)',[ep.address,spender]):
      await call(token,'isApprovedForAll(address,address) view returns (bool)',[ep.address,spender])
    if((isCash?existing>=amount:existing) && (!isSponsored(t) || !await usesHistoricalDelegate(ep.address)))return true
    const data=allowanceAbi.encodeFunctionData(isCash?'approve':'setApprovalForAll',[spender,isCash?amount:true])
    if(isSponsored(t)){
      s=t.steps[name]=await prepareSponsoredApproval(ep,{target:token,data},e.sponsor,t.sessionId,{route:tradeRoute(t).id})
      await e.save()
    }else{
      const gas=BigInt(await rpc('eth_estimateGas',[{from:ep.address,to:token,data}]))*12n/10n+1n
      const gasPrice=BigInt(await rpc('eth_gasPrice',[]))
      check(gas<=100000n && gasPrice>0n && gasPrice<=50000000n,'Approval exceeds confirmed gas policy')
      const nonce=Number(BigInt(await rpc('eth_getTransactionCount',[ep.address,'pending'])))
      const raw=await ep.signTransaction({chainId:56,type:0,nonce,to:token,data,value:0n,gasLimit:gas,gasPrice})
      s=t.steps[name]={raw,hash:keccak256(raw),tx:{to:token,data,value:'0'},status:'signed'};await e.save()
    }
  }
  if(isSponsored(t)){
    if(s.verified)return true
    if(!await advanceRequest(s,e.save))return false
    await verifySponsoredApproval(s,token,spender,amount,isCash)
    s.verified=true;await e.save();return true
  }
  if(s.done)return true
  const result=await stepStatus(s.tx,s.hash,ep.address)
  if(result==='finalized'){s.done=true;s.status=result;await e.save();return true}
  check(result!=='reverted','Original approval reverted: '+s.hash)
  if(!await rpc('eth_getTransactionByHash',[s.hash])){
    const r=await fetch(config.relayer+'/ecosystem/predict/approval',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({session_id:t.sessionId,raw:s.raw}),signal:AbortSignal.timeout(30000)})
    check(r.ok && same((await r.json()).tx_hash,s.hash),'Relayer could not confirm signed approval; resume original trade')
  }
  s.status='pending';await e.save();return false
}
async function delegated(address) {
  const code=await rpc('eth_getCode',[address,'latest'])
  return !!code && code!=='0x'
}
async function clearDelegation(t,e) {
  const ep=e.ephemeral
  let s=t.steps['clear-delegation']
  if(!s){
    if(!await delegated(ep.address))return true
    s=t.steps['clear-delegation']=await prepareClearDelegation(ep,e.sponsor,t.sessionId,tradeRoute(t).id)
    await e.save()
  }
  if(s.verified)return true
  if(!s.done && !await advanceRequest(s,e.save))return false
  await verifySponsoredClear(s)
  s.verified=true;await e.save()
  return true
}

async function advanceOrder(t,e) {
  const market=t.terms.market, jwt=await login(e.ephemeral)
  if(!t.order){
    const fresh=await predictQuote(t.market,market.outcome,buy(t),BigInt(t.terms.netInputWei),t.slippage,market.binding)
    check(fresh.routeId===tradeRoute(t).id && fresh.tokenId===market.tokenId && fresh.marketKey===market.marketKey && BigInt(fresh.taker)>=BigInt(market.taker) && fresh.feeRateBps===market.feeRateBps,
      'Price moved beyond confirmed minimum; resume at the same limit or request a refund')
    t.order={...await signedOrder(market,e.ephemeral,buy(t)),status:'SIGNED'};await e.save()
  }
  const o=t.order
  if(isTerminal(o.status))return true
  let current
  if(o.attempted){
    try{current=await getOrder(o.hash,jwt)}
    catch(error){if(error.status!==404)throw error}
  }
  if(!current){
    if(t.refundRequested && o.attempted){t.message='Original order not yet located; reconcile before refund';return false}
    if(o.attempted && Date.now()-o.attempted>60000){
      t.message='Original submission is unresolved. Retain the signed order and reconcile with Predict by hash.';return false
    }
    const first=!o.attempted
    o.attempted ||= Date.now();o.status='SUBMITTING';await e.save()
    try {
      const ack=await placeOrder(o.body,jwt);o.id=String(ack.orderId ?? ack.id ?? '');o.status='SUBMITTED';await e.save()
    }catch(error){
      // A definite refusal on the first call is refundable. A later refusal may
      // follow an accepted POST whose response was lost; in that case query its hash.
      if(first && [400,401,403,422,451].includes(error.status)){
        o.status='REJECTED';o.httpStatus=error.status;o.refusal=error.code;o.refusalMessage=error.message
        t.refundRequested=true;await e.save();return true
      }
      throw error
    }
    return false
  }
  const status=String(current.status || current.orderStatus || current.state || '').toUpperCase()
  check(status,'Official order response has no status')
  if(current.hash || current.order?.hash)check(same(current.hash || current.order.hash,o.hash),'Unexpected Predict order hash')
  o.status=status;o.id=String(current.id ?? current.orderId ?? o.id ?? '')
  o.filled=String(current.amountFilled ?? current.filledAmount ?? current.executedAmount ?? '0')
  const hashes=current.transactionHashes || current.transactions || []
  if(Array.isArray(hashes))o.fillTxs=hashes.map(v=>typeof v==='string'?v:v.transactionHash).filter(v=>/^0x[\da-f]{64}$/i.test(v))
  await e.save()
  return isTerminal(status)
}
async function settlePredict(t,e) {
  const route=tradeRoute(t)
  const ep=e.ephemeral,tid=BigInt(t.terms.market.tokenId)
  await refreshMatches(t,ep.address)
  const [usdt,shares]=await Promise.all([call(cash.address,'balanceOf(address) view returns (uint256)',[ep.address]),
    call(route.ctf,'balanceOf(address,uint256) view returns (uint256)',[ep.address,tid])])
  if(t.order?.fillTxs?.length){
    for(const h of t.order.fillTxs){
      const rec=await rpc('eth_getTransactionReceipt',[h]), head=await rpc('eth_getBlockByNumber',['finalized',false])
      if(!rec || BigInt(rec.blockNumber)>BigInt(head.number))return false
      check(BigInt(rec.status)===1n && (await rpc('eth_getBlockByNumber',[rec.blockNumber,false])).hash===rec.blockHash,'Venue fill receipt differs')
    }
  }
  if(!t.steps.close && (t.order?.status==='FILLED' || /[1-9]/.test(t.order?.filled || '')) && (buy(t)?shares:usdt)===0n){
    t.message='Waiting for the filled position to reach the session address';return false
  }
  if(!t.steps.close){
    if(usdt && !await approve(t,e,'settle-cash',cash.address,route.session,usdt))return false
    if(shares && !await approve(t,e,'settle-shares',route.ctf,route.session,1n))return false
    const sig=await signClose({ephemeral:ep,provider:e.provider,sessionAddress:route.session,sessionId:BigInt(t.sessionId),outcomeTokenId:tid})
    t.steps.close=request('/ecosystem/submit',{operation:'predict-close',...routeField(route.id),session_id:t.sessionId,token_id:String(tid),signature:sig},
      route.session,sess.encodeFunctionData('closeSessionFor',[t.sessionId,tid,sig]));await e.save()
  }
  if(!await advanceRequest(t.steps.close,e.save))return false
  const receipt=await rpc('eth_getTransactionReceipt',[t.steps.close.hash]), log=events(receipt,route.session,sess,'SessionClosed')
  check(log.length===1 && String(log[0].sessionId)===t.sessionId && log[0].outcomeTokenId===tid,'Settlement receipt differs')
  recoverNotes(e.wasm,e.keys,t,receipt,[[cash.pool,t.cashOpening,null],[route.sharesPool,t.sharesOpening,String(tid)]])
  for(const [pool,units] of [[cash.pool,log[0].usdtIn/10n**12n],[route.sharesPool,log[0].sharesIn/10n**12n]]){
    if(units)check(t.notes.some(n=>same(n.pool,pool) && BigInt(n.note.value_sats)===units),'Settlement output missing or value differs')
  }
  t.approvalGas={payer:isSponsored(t)?'relayer':'temporary-address',address:ep.address,remainingWei:String(BigInt(await rpc('eth_getBalance',[ep.address,'latest'])))}
  t.stage='awaiting-root';t.message=undefined;await e.save();return true
}
async function refreshMatches(t,signer) {
  if(!t.order || t.order.fillTxs?.length || (!/[1-9]/.test(t.order.filled||'') && t.order.status!=='FILLED'))return
  try{
    t.order.fillTxs=await matchTransactions(t.order.hash,t.market,signer)
    t.order.matchEvidence=t.order.fillTxs.length?'available':'pending'
  }catch{t.order.matchEvidence='unavailable'}
}
async function finishNotes(t,e) {
  const a=await assetState('USDT')
  for(const item of t.notes){
    const path=await frozenPath(e.wasm,{pool:item.pool,at:a.at},item.note.cmx_hex)
    item.path=path?{position:path.position,anchor:path.anchor_hex,depth:path.siblings.length}:null
  }
  if(t.notes.every(n=>n.path))t.stage=t.refundRequested || (t.order && t.order.status!=='FILLED' && !/[1-9]/.test(t.order.filled || ''))?'refunded':'settled'
  await e.save();return summary(t)
}
export async function advanceTrade(t,e) {
  const route=tradeRoute(t)
  if(['settled','refunded','cancelled'].includes(t.stage)){await refreshMatches(t,e.ephemeral.address);await e.save();return summary(t)}
  if(t.stage==='awaiting-root')return finishNotes(t,e)
  const pancake=t.kind.startsWith('pancake')
  const retired=pancake && !same(t.terms.coordinator,ec.coordinator)
  if(retired && !t.steps.swap?.attempted && !t.steps.swap?.hash && !t.steps.swap?.done){
    t.stage='cancelled';t.message='Pancake coordinator changed before submission. Obtain a new quote with a new ID.'
    await e.save();return summary(t)
  }
  if(!retired){
    const discovery=await ecosystemReady(pancake?'pancake':'predict',isSponsored(t))
    if(t.stage==='authorized' && pancake && t.terms.token)check(discovery.pancakeTokenRoutes===true,'Relayer has not enabled verified Pancake token routes')
    if(!pancake) await verifyPredictRoute(discovery,route.id,t.terms.predictRoute,t.stage==='authorized')
    e.sponsor=discovery.predictSponsor?.relayer
  }
  if(t.stage==='authorized'){
    if(pancake)await preparePancake(t,e);else await preparePredict(t,e)
    t.stage='prepared';await e.save()
  }
  if(pancake){
    check(same(t.steps.swap.tx.to,t.terms.coordinator),'Saved swap destination differs from the confirmed quote')
    if(!await advanceRequest(t.steps.swap,e.save,!retired)){
      if(retired){t.message='Waiting for the original swap at the previous coordinator';await e.save()}
      return summary(t)
    }
    const receipt=await rpc('eth_getTransactionReceipt',[t.steps.swap.hash])
    const logs=events(receipt,t.terms.coordinator,pcs,'PancakeSwapExecuted')
    check(logs.length===1 && same(logs[0].context,t.context) && same(logs[0].inputPool,t.terms.inputPool) &&
      same(logs[0].outputPool,t.terms.outputPool) && logs[0].debitUnits===BigInt(t.terms.inputUnits) &&
      logs[0].minOut===BigInt(t.terms.minOutUnits) && logs[0].v>=logs[0].minOut,'Pancake receipt differs from confirmed quote')
    recoverNotes(e.wasm,e.keys,t,receipt,[[t.terms.outputPool,t.outputOpening,t.terms.outputMulti?t.terms.tokenOut:null]])
    check(t.notes.length===1 && BigInt(t.notes[0].note.value_sats)===logs[0].v,'Missing Pancake output note')
    t.stage='awaiting-root';t.message=undefined;await e.save();return finishNotes(t,e)
  }
  if(t.steps.gas && !await advanceRequest(t.steps.gas,e.save,!t.refundRequested))return summary(t)
  const funding=Object.entries(t.steps).filter(([name])=>name.startsWith('funding'))
  if(t.refundRequested && funding.every(([,s])=>s.definitelyFailed || !s.attempted && !s.hash)){
    t.approvalGas={payer:isSponsored(t)?'relayer':'temporary-address',address:e.ephemeral.address,remainingWei:String(BigInt(await rpc('eth_getBalance',[e.ephemeral.address,'latest'])))}
    t.stage='cancelled';t.message=isSponsored(t)?'Cancelled before principal submission.':'Principal was not submitted. Approval BNB is held by the local trade address.';await e.save();return summary(t)
  }
  for(const [,step] of funding){
    if(t.refundRequested && (step.definitelyFailed || !step.attempted && !step.hash))continue
    if(!await advanceRequest(step,e.save,!t.refundRequested))return summary(t)
  }
  if(!t.sessionId && !t.steps.open){
    const submitted = funding.map(([,step])=>step).filter(step=>step.done)
    if(!await fundingConfirmed(submitted)){t.message='Waiting for Relayer funding confirmation';await e.save();return summary(t)}
    t.message=undefined
  }
  if(!t.sessionId && !await openTrade(t,e))return summary(t)
  if(!t.refundRequested){
    if(!t.steps.prepare){
      const token=buy(t)?cash.address:route.ctf
      if(!await approve(t,e,'exchange-approval',token,route.exchange,BigInt(t.terms.market.maker)))return summary(t)
      if(route.adapter && !await approve(t,e,'adapter-approval',route.ctf,route.adapter,1n))return summary(t)
    }
    if(isSponsored(t) && !await clearDelegation(t,e))return summary(t)
  }else if(t.steps['clear-delegation'] && !await clearDelegation(t,e))return summary(t)
  if(!t.refundRequested || t.order?.attempted && !isTerminal(t.order.status))
    if(!await advanceOrder(t,e))return summary(t)
  if(!await settlePredict(t,e))return summary(t)
  return finishNotes(t,e)
}
export async function tradeCommand(command,args) {
  check(!args.route || command==='predict-position','--route 仅用于查询指定通道的份额')
  if (args.search !== undefined || args.item !== undefined || args.choice !== undefined) {
    check(['predict-buy','predict-sell'].includes(command),'仅 Predict 买卖报价接受列表选项。')
    const selection=await selectedOutcome(args)
    args={...args,selection,market:selection.marketId,outcome:selection.originalLabel}
  }
  if(command==='predict-preflight' || command==='pancake-preflight'){
    const venue=command.split('-')[0], live=await ecosystemReady(venue,venue==='predict')
    return {venue,chainId:live.chainId,cashPool:cash.pool,...(venue==='predict'
      ? {session:ec.session,sharesPool:ec.sharesPool,sponsor:live.predictSponsor.relayer,routes:[...availableRoutes(live)]}
      : {coordinator:ec.coordinator,adapter:ec.adapter,multiAssetPool:ec.multiAssetPool,tokenRoutesReady:live.pancakeTokenRoutes===true})}
  }
  return withVault(false,async seed=>{
    const account=Number(args.account)
    if(command==='predict-position' || command==='pancake-position'){
      const predict=command==='predict-position'
      let route=ordinaryRoute(), tokenId=args.token
      const savedId=predict && tokenId && !args.market && !args.route
        ? positionRouteId(await localJournals('trade'),account,tokenId) : null
      if(predict && (args.market || args.route || savedId && savedId!=='standard')) {
        const live=await ecosystemReady('predict')
        let id=args.route ?? savedId
        if(args.market) {
          const card=await marketDetails(args.market)
          check(card.routeId && (!id || id===card.routeId),'所选市场通道不一致')
          id=card.routeId
          if(args.outcome) {
            const side=card.outcomes.find(o=>[String(o.indexSet),o.label?.toLowerCase()].includes(args.outcome.toLowerCase()))
            check(side?.tokenId && (!tokenId || tokenId===side.tokenId),'份额与所选市场方向不一致')
            tokenId=side.tokenId
          }
          check(card.outcomes.some(o=>o.tokenId===tokenId),'请指定市场中的 YES/NO 方向或份额 ID')
        }
        route=await verifyPredictRoute(live,id)
      }
      if(predict)check(/^[1-9]\d*$/.test(tokenId || ''),'Supply a market and outcome, or the exact outcome token ID')
      const wasm=await wasmWallet(), keys=accountKeys(wasm,seed,account)
      const cashState=await assetState('USDT')
      const s=predict ? await sharesState(cashState,tokenId,route) : await legFor(getAddress(args.token || config.assets.BNB.wrapped),cashState.at)
      const result=await scan(wasm,keys,s,seed)
      const {rows,amounts}=accountBalance(result.notes,await reservations(s.pool),s)
      const notes=rows.map(x=>({cmx:asHex(x.note.cmx_hex),units:String(x.note.value_sats),status:x.state}))
      return {account,balanceScope:'account',tokenId:s.tokenId ?? s.token,pool:s.pool,...(predict?{route:route.id}:{}),...amounts,
        indexedThrough:result.indexedThrough,finalizedBlock:Number(BigInt(s.at)),...(predict || args.evidence ? {notes} : {})}
    }
    const file=tradePath(args.id)
    if(tradeKinds.includes(command))return quote(command,args,account,seed,file)
    const t=await fetched(file)
    check(t.account===account,'Select the original privacy account')
    const [venue,action]=command.split('-')
    check(t.kind.startsWith(venue+'-'),'This ID belongs to '+t.kind)
    if(action==='status')return summary(t)
    if(action==='execute'){
      const confirmed={kind:t.kind,id:t.id,account:t.account,amount:t.amount,market:t.market,outcome:t.outcome,slippage:t.slippage}
      if(t.token)confirmed.token=t.token
      check(args.quote===t.digest && t.digest===digest([confirmed,t.terms,t.privacyAddress]),'Confirmed quote digest differs')
    } else if(action==='refund'){
      check(venue==='predict','Pancake settles atomically; reconcile its original transaction')
      check(!['settled','refunded'].includes(t.stage),'Trade already closed')
      if(!Object.values(t.steps).some(s=>(s.attempted || s.hash) && !s.definitelyFailed)){
        t.stage='cancelled';await save(file,t);return summary(t)
      }
    } else check(action==='resume','Unknown trade command')
    check(t.stage!=='quoted' || action==='execute','Review the quote and confirm its digest before execution')
    const wallet = await requireAgentId(t.agentWallet)
    if (!t.agentWallet || t.stage==='quoted' || action==='refund') {
      t.agentWallet = wallet
      if (t.stage==='quoted') {
        check(Date.now()<t.terms.expiresAt,'Quote expired; obtain a fresh quote with a new ID')
        t.stage='authorized'
      }
      if (action==='refund') t.refundRequested=true
      await save(file,t)
    }
    const wasm=await wasmWallet(), keys=accountKeys(wasm,seed,t.account), provider=readProvider()
    try {
      return await advanceTrade(t,{seed,wasm,keys,provider,ephemeral:ephemeral(t,seed,provider),save:()=>save(file,t)})
    } finally{provider.destroy()}
  })
}
