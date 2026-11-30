import {formatUnits, getAddress, ZeroAddress} from 'ethers'
import {check, config} from './local.mjs'
import {assetState, call} from './protocol.mjs'
import {ecosystemReady, same} from './trade-chain.mjs'
import {coreSymbol, PANCAKE_V2_FACTORY} from './trade.mjs'

export async function pancakePair(address = config.assets.BNB.wrapped, {
  readCash = () => assetState('USDT'), readDeployment = () => ecosystemReady('pancake'), contractCall = call,
} = {}) {
  const token = getAddress(address), core = coreSymbol(token)
  check(core !== 'USDT', 'Choose the token paired against USDT')
  const [cash, discovery] = await Promise.all([readCash(), readDeployment()])
  const {at} = cash, pool = core ? config.assets[core].pool : config.ecosystem.multiAssetPool
  const read = (target, signature, args = []) => contractCall(target, signature, args, at)
  const [pair, scale, fee, cashFee, symbol, decimals, grant] = await Promise.all([
    read(PANCAKE_V2_FACTORY, 'getPair(address,address) view returns (address)', [cash.address, token]),
    core ? read(pool, 'scale() view returns (uint256)') : read(pool, 'scaleOf(address) view returns (uint256)', [token]),
    core ? read(pool, 'unshieldFeeBps() view returns (uint16)') : read(pool, 'unshieldFeeBpsOf(address) view returns (uint16)', [token]),
    read(cash.pool, 'unshieldFeeBps() view returns (uint16)'),
    read(token, 'symbol() view returns (string)').catch(() => null),
    read(token, 'decimals() view returns (uint8)'),
    read(pool, 'predictCoordinatorCodehash(address) view returns (bytes32)', [config.ecosystem.coordinator]),
  ])
  const card = {view: 'pancake-pair', chainId: 56, block: Number(BigInt(at)), observedAt: new Date().toISOString(),
    token, symbol: symbol || (core === 'BNB' ? 'WBNB' : core) || null, decimals: Number(decimals), quoteToken: cash.address,
    pool, cashPool: cash.pool, type: core ? 'single-asset' : 'multi-asset', registered: scale > 0n,
    scale: scale > 0n ? String(scale) : null, sellPoolFeeBps: scale > 0n ? Number(fee) : null, buyPoolFeeBps: Number(cashFee),
    pair: same(pair, ZeroAddress) ? null : pair, reserves: null, spotUsdt: null, blockers: []}
  if (!same(grant, config.ecosystem.coordinatorHash)) card.blockers.push('pool-grant-missing')
  if (address.toLowerCase() !== config.assets.BNB.wrapped.toLowerCase() && discovery.pancakeTokenRoutes !== true) card.blockers.push('token-routes-disabled')
  if (!card.registered) card.blockers.push('registration-required')
  if (!core && (card.decimals < 6 || card.decimals > 18) && !card.registered) card.blockers.push('unsupported-decimals')
  if (!card.pair) {
    card.blockers.push('no-direct-usdt-v2-pair')
    return card
  }
  const [t0, t1, [r0, r1]] = await Promise.all([
    read(pair, 'token0() view returns (address)'), read(pair, 'token1() view returns (address)'),
    read(pair, 'getReserves() view returns (uint112,uint112,uint32)'),
  ])
  const tokenFirst = same(t0, token)
  check(same(tokenFirst ? t1 : t0, cash.address) && same(tokenFirst ? t0 : t1, token), 'Unexpected tokens in the factory pair')
  const [base, usd] = tokenFirst ? [r0, r1] : [r1, r0]
  card.reserves = {token: formatUnits(base, card.decimals), usdt: formatUnits(usd, cash.publicDecimals)}
  if (base === 0n || usd === 0n) card.blockers.push('empty-reserves')
  else card.spotUsdt = formatUnits(usd * 10n ** BigInt(card.decimals + 18) / (base * 10n ** BigInt(cash.publicDecimals)), 18)
  return card
}
