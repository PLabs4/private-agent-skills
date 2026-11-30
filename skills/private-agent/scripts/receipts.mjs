import {createHash} from 'node:crypto'
import {check} from './local.mjs'
import {rpc} from './protocol.mjs'
const validHash = h => typeof h==='string' && /^0x[0-9a-f]{64}$/i.test(h)
const same = (a,b) => typeof a==='string' && typeof b==='string' && a.toLowerCase()===b.toLowerCase()
export async function stepStatus(tx,hash,from) {
  check(validHash(hash),'Expected the original 32-byte transaction hash')
  const obj=await rpc('eth_getTransactionByHash',[hash])
  if (!obj) return 'pending'
  check(same(obj.to,tx.to) && same(obj.input,tx.data) && BigInt(obj.value)===BigInt(tx.value) && (!from||same(obj.from,from)),
    'Transaction differs from the prepared chain, sender, destination, value or calldata')
  const receipt=await rpc('eth_getTransactionReceipt',[hash])
  if (!receipt) return 'pending'
  const [header,final]=await Promise.all([rpc('eth_getBlockByNumber',[receipt.blockNumber,false]),
    rpc('eth_getBlockByNumber',['finalized',false])])
  check(header && header.hash===receipt.blockHash,'Receipt block is not canonical')
  if (BigInt(final.number)<BigInt(receipt.blockNumber)) return 'pending'
  return BigInt(receipt.status)===1n ? 'finalized' : 'reverted'
}
// Mirrors the deployed Relayer's request_fingerprint. The same signed intent
// can be looked up after a timeout even when the POST response never arrived.
export function relayRequestId(tx) {
  const u64=v=>{ const buf=Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(v)); return buf }
  const target=Buffer.from(tx.to.toLowerCase()), data=Buffer.from(tx.data.slice(2),'hex')
  const hash=createHash('sha256').update('PERC20_RELAYER_TX_V1\0')
  for (const field of [u64(56),u64(target.length),target,u64(tx.value),u64(data.length),data]) hash.update(field)
  return 'txreq_'+hash.digest('hex')
}
