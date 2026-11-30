// Sign an ephemeral's exact token approval. The queue ID is known before any POST.
import {ZeroAddress, getBytes, Interface, keccak256, verifyAuthorization} from 'ethers'
import {check,config} from './local.mjs'
import {ordinaryRoute,routeField} from './predict-routes.mjs'
import {rpc} from './protocol.mjs'
import {batchHash,ephemeralCallsAbi} from './ecosystem-codec.mjs'
import {request,same} from './trade-chain.mjs'

const delegate=new Interface(ephemeralCallsAbi)
const approvals=new Interface([
  'function approve(address,uint256)',
  'function setApprovalForAll(address,bool)',
  'event Approval(address indexed owner,address indexed spender,uint256 value)',
  'event ApprovalForAll(address indexed account,address indexed operator,bool approved)',
])
const ec=config.ecosystem
export const historicalDelegate='0xAc18945832284e733bD60368faB6149b52758ef9'
const historicalRuntime='0x00c8277e9fbf046f275d6aacd7ce86a169d472863ddcc808c16211f042b20874'
const delegationCode=address=>'0xef0100'+address.slice(2).toLowerCase()
export const usesHistoricalDelegate=async owner=>same(await rpc('eth_getCode',[owner,'latest']),delegationCode(historicalDelegate))
export function approvalRoute(body) {
  const {mode,chain_id,...approval}=body
  return {...approval,session_id:String(approval.session_id??'0')}
}

export async function prepareSponsoredApproval(wallet,call,relayer,sessionId,extra={}) {
  const address=wallet.address
  const calls=Array.isArray(call)?call:[call]
  const [code,accountNonce,runtime]=await Promise.all([
    rpc('eth_getCode',[address,'pending']),rpc('eth_getTransactionCount',[address,'pending']),
    rpc('eth_getCode',[ec.ephemeralCalls,'latest'])])
  check(keccak256(runtime)===ec.ephemeralCallsHash,'EphemeralCalls deployment changed')
  if(same(code,delegationCode(historicalDelegate))){
    check(keccak256(await rpc('eth_getCode',[historicalDelegate,'latest']))===historicalRuntime,'Historical delegation code changed')
  }else check(code==='0x' || same(code,delegationCode(ec.ephemeralCalls)),'Unexpected delegation on temporary address')
  // Slot 0 survives after the delegation is cleared, so do not assume zero from empty code.
  const stored=await rpc('eth_getStorageAt',[address,'0x0','pending'])
  const nonce=BigInt(!stored || stored==='0x'?0:stored)
  const signature=await wallet.signMessage(getBytes(batchHash(address,nonce,calls)))
  const auth=wallet.authorizeSync({address:ec.ephemeralCalls,nonce:BigInt(accountNonce),chainId:56})
  const body={mode:'delegated',...routeField(extra.route),chain_id:56,ephemeral:address,calls,nonce:String(nonce),signature,
    authorization:{address:auth.address,chainId:String(auth.chainId),nonce:String(auth.nonce),
      r:auth.signature.r,s:auth.signature.s,yParity:String(auth.signature.yParity)},
    max_gas:calls.length>1?2000000:200000,max_fee_per_gas_wei:50000000,
    ...(sessionId?{session_id:String(sessionId)}:{}),
    ...(extra.fundingRequest?{funding_request:extra.fundingRequest}:{})}
  const step=request('/ecosystem/predict/approval',approvalRoute(body),address,delegate.encodeFunctionData('execute',[calls,nonce,signature]))
  step.sponsor=relayer
  return step
}

export async function prepareClearDelegation(wallet,relayer,sessionId,routeId) {
  const address=wallet.address
  const accountNonce=await rpc('eth_getTransactionCount',[address,'pending'])
  const auth=wallet.authorizeSync({address:ZeroAddress,nonce:BigInt(accountNonce),chainId:56})
  const body={mode:'clear',...routeField(routeId),chain_id:56,ephemeral:address,clear:true,
    authorization:{address:auth.address,chainId:String(auth.chainId),nonce:String(auth.nonce),
      r:auth.signature.r,s:auth.signature.s,yParity:String(auth.signature.yParity)},
    max_gas:200000,max_fee_per_gas_wei:50000000,...(sessionId?{session_id:String(sessionId)}:{})}
  const step=request('/ecosystem/predict/approval',approvalRoute(body),address,'0x')
  step.sponsor=relayer
  return step
}

async function sponsoredReceipt(step) {
  const [tx,receipt]=await Promise.all([rpc('eth_getTransactionByHash',[step.hash]),rpc('eth_getTransactionReceipt',[step.hash])])
  const body=JSON.parse(step.body), signed=body.authorization, auth=tx?.authorizationList?.[0]
  check(receipt && BigInt(receipt.status)===1n && tx && BigInt(tx.type)===4n && BigInt(tx.chainId)===56n &&
    same(tx.from,step.sponsor) && same(tx.to,body.ephemeral) && same(tx.input,step.tx.data) && BigInt(tx.value)===0n &&
    BigInt(tx.gas)<=BigInt(body.max_gas??300000) && BigInt(tx.maxFeePerGas)<=BigInt(body.max_fee_per_gas_wei??50000000),
    'Finalized transaction differs from sponsored approval or fee cap')
  check(auth && tx.authorizationList.length===1 && same(auth.address,signed.address) &&
    BigInt(auth.nonce)===BigInt(signed.nonce) && BigInt(auth.chainId)===56n &&
    BigInt(auth.r)===BigInt(signed.r) && BigInt(auth.s)===BigInt(signed.s) && BigInt(auth.yParity??auth.v)===BigInt(signed.yParity) &&
    same(verifyAuthorization({chainId:56,address:signed.address,nonce:BigInt(signed.nonce)},
      {r:signed.r,s:signed.s,yParity:Number(signed.yParity)}),body.ephemeral),'Unexpected EIP-7702 authorization')
  if(same(signed.address,ZeroAddress)){
    check(await rpc('eth_getCode',[body.ephemeral,receipt.blockNumber])==='0x','Delegation remained at the clear block')
    return receipt
  }
  const expectedRuntime=same(signed.address,ec.ephemeralCalls)?ec.ephemeralCallsHash:same(signed.address,historicalDelegate)?historicalRuntime:null
  check(expectedRuntime && keccak256(await rpc('eth_getCode',[signed.address,receipt.blockNumber]))===expectedRuntime &&
    same(await rpc('eth_getCode',[body.ephemeral,receipt.blockNumber]),delegationCode(signed.address)),'Delegation missing at confirmation block')
  return receipt
}

function requireApproval(receipt,owner,token,spender,amount,isCash) {
  const emitted=receipt.logs.some(log=>{
    if(!same(log.address,token))return false
    try {
      const e=approvals.parseLog(log)
      return e?.name===(isCash?'Approval':'ApprovalForAll') && same(e.args[0],owner) &&
        same(e.args[1],spender) && (isCash?e.args[2]===BigInt(amount):e.args[2]===true)
    }catch{return false}
  })
  check(emitted,'Missing exact token approval in sponsored receipt')
}

export async function verifySponsoredApproval(step,token,spender,amount,isCash) {
  const receipt=await sponsoredReceipt(step)
  requireApproval(receipt,step.tx.to,token,spender,amount,isCash)
}

export async function verifySponsoredOpen(step,route=ordinaryRoute()) {
  const receipt=await sponsoredReceipt(step)
  const [calls]=delegate.decodeFunctionData('execute',step.tx.data)
  check(calls.length===(route.adapter?5:4) && same(calls[0].target,route.session),'Unexpected sponsored Session batch')
  for(const call of calls.slice(1)){
    const approval=approvals.parseTransaction({data:call.data})
    const isCash=same(call.target,config.assets.USDT.address)
    check(approval?.name===(isCash?'approve':'setApprovalForAll') && (isCash || same(call.target,route.ctf) && approval.args[1]===true),
      'Unexpected token or call in Session batch')
    check([route.session,route.exchange,...(isCash || !route.adapter ? [] : [route.adapter])].some(a=>same(a,approval.args[0])),
      'Unexpected approval spender in Session batch')
    requireApproval(receipt,step.tx.to,call.target,approval.args[0],approval.args[1],isCash)
  }
  return receipt
}

export async function verifySponsoredClear(step) {
  check(same(JSON.parse(step.body).authorization.address,ZeroAddress),'Unexpected delegation clear target')
  await sponsoredReceipt(step)
}
