// apps/predict/src/runtime/pancake.ts
import { AbiCoder, Contract, keccak256, toUtf8Bytes } from "ethers";
var PANCAKE_CONTEXT_DOMAIN = keccak256(toUtf8Bytes("PERC20.PancakeSwap.v1"));
var PANCAKE_CONTEXT_DOMAIN_V2 = keccak256(toUtf8Bytes("PERC20.PancakeSwap.v2"));
var CONTEXT_TYPES = [
  "bytes32",
  "uint256",
  "address",
  "address",
  "address",
  "address",
  "address",
  "address",
  "uint64",
  "uint64",
  "uint256",
  "uint256",
  "uint256",
  "uint256",
  "uint256",
  "uint256",
  "uint256"
];
function pancakeContextV2(input) {
  const o = input.opening;
  const openingHash = keccak256(
    AbiCoder.defaultAbiCoder().encode(
      ["uint256", "uint256", "uint256", "uint256", "uint256", "uint256", "uint256"],
      [BigInt(o.gdX), BigInt(o.gdY), BigInt(o.pkdX), BigInt(o.pkdY), BigInt(o.psi), BigInt(o.rho), BigInt(o.rcm)]
    )
  );
  return keccak256(
    AbiCoder.defaultAbiCoder().encode(
      [
        "bytes32",
        "uint256",
        "address",
        "address",
        "address",
        "address",
        "address",
        "address",
        "address",
        "address",
        "uint64",
        "uint64",
        "uint256",
        "uint256",
        "bytes32"
      ],
      [
        PANCAKE_CONTEXT_DOMAIN_V2,
        input.chainId,
        input.coordinator,
        input.inputPool,
        input.outputPool,
        input.adapter,
        input.pair,
        input.tokenIn,
        input.tokenOut,
        input.treasury,
        input.debitUnits,
        input.minOut,
        input.scaleIn,
        input.scaleOut,
        openingHash
      ]
    )
  );
}
function pancakeContext(input) {
  const o = input.opening;
  return keccak256(
    AbiCoder.defaultAbiCoder().encode([...CONTEXT_TYPES], [
      PANCAKE_CONTEXT_DOMAIN,
      input.chainId,
      input.coordinator,
      input.inputPool,
      input.outputPool,
      input.adapter,
      input.pair,
      input.treasury,
      input.debitUnits,
      input.minOut,
      BigInt(o.gdX),
      BigInt(o.gdY),
      BigInt(o.pkdX),
      BigInt(o.pkdY),
      BigInt(o.psi),
      BigInt(o.rho),
      BigInt(o.rcm)
    ])
  );
}
function pancakeAmountOut(amountIn, reserveIn, reserveOut) {
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) {
    throw new Error("BUG: pancake quote needs a positive amount and reserves");
  }
  const withFee = amountIn * 9975n;
  return withFee * reserveOut / (reserveIn * 10000n + withFee);
}
function pancakeMinOut(amountOutWei, scaleOut, slippageBps) {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 1e4) {
    throw new Error("slippageBps must be an integer between 0 and 10000");
  }
  const divisor = 10000n * scaleOut;
  const minimum = (amountOutWei * (10000n - BigInt(slippageBps)) + divisor - 1n) / divisor;
  if (minimum === 0n || minimum * scaleOut > amountOutWei) {
    throw new Error("No positive whole note amount satisfies this quote and slippage limit");
  }
  return minimum;
}
var PAIR_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32)"
];
var POOL_ABI = [
  "function underlying() view returns (address)",
  "function scale() view returns (uint256)",
  "function unshieldFeeOf(uint256) view returns (uint256)"
];
var MULTI_POOL_ABI = [
  "function scaleOf(address) view returns (uint256)",
  "function unshieldFeeOf(address,uint256) view returns (uint256)"
];
var COORD_ABI = [
  "function adapter() view returns (address)",
  "function treasury() view returns (address)"
];
async function quoteIntent(provider, intent) {
  const pair = new Contract(intent.pair, PAIR_ABI, provider);
  const [token0, token1, reserves] = await Promise.all([
    pair.token0(),
    pair.token1(),
    pair.getReserves()
  ]);
  const multi = intent.multiAssetPool?.toLowerCase();
  const inputMulti = multi !== void 0 && intent.inputPool.toLowerCase() === multi;
  const outputMulti = multi !== void 0 && intent.outputPool.toLowerCase() === multi;
  let tokenIn;
  let tokenOut;
  let scaleIn;
  let scaleOut;
  let fee;
  if (!inputMulti && !outputMulti) {
    const inputPool = new Contract(intent.inputPool, POOL_ABI, provider);
    const outputPool = new Contract(intent.outputPool, POOL_ABI, provider);
    [tokenIn, tokenOut, scaleIn, scaleOut, fee] = await Promise.all([
      inputPool.underlying(),
      outputPool.underlying(),
      inputPool.scale(),
      outputPool.scale(),
      inputPool.unshieldFeeOf(intent.debitUnits)
    ]);
  } else if (inputMulti === outputMulti) {
    throw new Error("BUG: a multi-asset swap has the same pool on both sides");
  } else {
    const singlePool = new Contract(inputMulti ? intent.outputPool : intent.inputPool, POOL_ABI, provider);
    const multiPool = new Contract(intent.multiAssetPool, MULTI_POOL_ABI, provider);
    const singleToken = await singlePool.underlying();
    const other = singleToken.toLowerCase() === token0.toLowerCase() ? token1 : token0;
    tokenIn = inputMulti ? other : singleToken;
    tokenOut = inputMulti ? singleToken : other;
    if (inputMulti) {
      [scaleIn, fee, scaleOut] = await Promise.all([
        multiPool.scaleOf(tokenIn),
        multiPool.unshieldFeeOf(tokenIn, intent.debitUnits),
        singlePool.scale()
      ]);
    } else {
      [scaleIn, fee, scaleOut] = await Promise.all([
        singlePool.scale(),
        singlePool.unshieldFeeOf(intent.debitUnits),
        multiPool.scaleOf(tokenOut)
      ]);
    }
  }
  if (fee >= intent.debitUnits) {
    throw new Error(`BUG: unshieldFeeOf(${intent.debitUnits}) = ${fee}. The pool fee consumes the whole debit.`);
  }
  const tokens = /* @__PURE__ */ new Set([token0.toLowerCase(), token1.toLowerCase()]);
  if (!tokens.has(tokenIn.toLowerCase()) || !tokens.has(tokenOut.toLowerCase()) || tokenIn.toLowerCase() === tokenOut.toLowerCase()) {
    throw new Error("BUG: intent pools do not match the pair tokens");
  }
  const reserveIn = tokenIn.toLowerCase() === token0.toLowerCase() ? reserves[0] : reserves[1];
  const reserveOut = tokenIn.toLowerCase() === token0.toLowerCase() ? reserves[1] : reserves[0];
  const amountInWei = (intent.debitUnits - fee) * scaleIn;
  const amountOutWei = pancakeAmountOut(amountInWei, reserveIn, reserveOut);
  const floor = pancakeMinOut(amountOutWei, scaleOut, intent.slippageBps);
  if (intent.minOut !== void 0 && intent.minOut < floor) {
    throw new Error(`BUG: minOut ${intent.minOut} is below the slippage floor ${floor}`);
  }
  return { amountOutWei, minOut: intent.minOut ?? floor, tokenIn, tokenOut, scaleIn, scaleOut, feeUnits: fee, dustWei: amountOutWei % scaleOut };
}
async function readCoordinator(provider, coordinator) {
  const c = new Contract(coordinator, COORD_ABI, provider);
  const [adapter, treasury] = await Promise.all([c.adapter(), c.treasury()]);
  return { adapter, treasury };
}
function routeData(pair, tokenIn, tokenOut) {
  return AbiCoder.defaultAbiCoder().encode(["address", "address", "address"], [pair, tokenIn, tokenOut]);
}
var PANCAKE_SWAP_ABI = [
  "function swap((address pair,address inputPool,address outputPool,uint64 debitUnits,uint64 minOut,(uint256 gdX,uint256 gdY,uint256 pkdX,uint256 pkdY,uint256 psi,uint256 rho,uint256 rcm) opening) plan, bytes routeData, (bytes actions, uint256[8] bindingProof) unshieldCall) returns (bytes32)",
  "event PancakeSwapExecuted(bytes32 indexed context, address indexed pair, address indexed inputPool, address outputPool, uint64 debitUnits, uint64 minOut, uint64 v, uint256 dust)"
];

// apps/predict/src/runtime/sessionMetaTx.ts
import { Contract as Contract2 } from "ethers";

// apps/predict/src/runtime/sessionAbi.ts
var PREDICT_TRADE_SESSION_ABI = [
  "function openBuySession(address shieldRecipient, uint256 budget, uint64 deadline, bytes32 marketKey, (uint256 gdX,uint256 gdY,uint256 pkdX,uint256 pkdY,uint256 psi,uint256 rho,uint256 rcm) usdtOpening, (uint256 gdX,uint256 gdY,uint256 pkdX,uint256 pkdY,uint256 psi,uint256 rho,uint256 rcm) sharesOpening) returns (uint256 sessionId)",
  "function openBuySessionFor(address ephemeral, address shieldRecipient, uint256 budget, uint64 deadline, bytes32 marketKey, (uint256 gdX,uint256 gdY,uint256 pkdX,uint256 pkdY,uint256 psi,uint256 rho,uint256 rcm) usdtOpening, (uint256 gdX,uint256 gdY,uint256 pkdX,uint256 pkdY,uint256 psi,uint256 rho,uint256 rcm) sharesOpening, bytes signature) returns (uint256 sessionId)",
  "function openSellSession(address shieldRecipient, uint256 outcomeTokenId, uint256 shares, uint64 deadline, bytes32 marketKey, (uint256 gdX,uint256 gdY,uint256 pkdX,uint256 pkdY,uint256 psi,uint256 rho,uint256 rcm) usdtOpening, (uint256 gdX,uint256 gdY,uint256 pkdX,uint256 pkdY,uint256 psi,uint256 rho,uint256 rcm) sharesOpening) returns (uint256 sessionId)",
  "function openSellSessionFor(address ephemeral, address shieldRecipient, uint256 outcomeTokenId, uint256 shares, uint64 deadline, bytes32 marketKey, (uint256 gdX,uint256 gdY,uint256 pkdX,uint256 pkdY,uint256 psi,uint256 rho,uint256 rcm) usdtOpening, (uint256 gdX,uint256 gdY,uint256 pkdX,uint256 pkdY,uint256 psi,uint256 rho,uint256 rcm) sharesOpening, bytes signature) returns (uint256 sessionId)",
  "function closeSession(uint256 sessionId, uint256 outcomeTokenId)",
  "function closeSessionFor(uint256 sessionId, uint256 outcomeTokenId, bytes signature)",
  "function sweepExpired(uint256 sessionId, uint256 outcomeTokenId)",
  "function nonces(address) view returns (uint256)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "event SessionClosed(uint256 indexed sessionId, uint256 usdtIn, uint256 sharesIn, uint256 outcomeTokenId)",
  "function usdtCredit(address) view returns (uint256)",
  "function sessions(uint256) view returns (address ephemeral, address shieldRecipient, uint8 side, bytes32 marketKey, uint256 budgetOrShares, uint64 deadline, bool active, uint256 outcomeTokenId)",
  "function privacyPool() view returns (address)",
  "function sharesPool() view returns (address)",
  "function nextSessionId() view returns (uint256)"
];
var ERC20_SHIELD_PREDICT_ABI = [
  "function setPredictCoordinator(address coordinator, bytes32 expectedCodehash)",
  "function predictCoordinatorCodehash(address) view returns (bytes32)",
  "function admin() view returns (address)"
];
var ERC1155_SHIELD_PREDICT_ABI = [
  "function setPredictCoordinator(address coordinator, bytes32 expectedCodehash)",
  "function predictCoordinatorCodehash(address) view returns (bytes32)",
  "function tokenIdOf(bytes32 cmx) view returns (uint256)",
  "function unshield(uint256 tokenId, uint256 amountUnits, address recipient, bytes32 context, address executor, (bytes actions, uint256[8] bindingProof) call)",
  "function ctf() view returns (address)",
  "function scale() view returns (uint256)",
  "function admin() view returns (address)"
];

// apps/predict/src/runtime/sessionMetaTx.ts
var OPENING_TYPES = {
  Opening: [
    { name: "gdX", type: "uint256" },
    { name: "gdY", type: "uint256" },
    { name: "pkdX", type: "uint256" },
    { name: "pkdY", type: "uint256" },
    { name: "psi", type: "uint256" },
    { name: "rho", type: "uint256" },
    { name: "rcm", type: "uint256" }
  ]
};
var OPEN_BUY_TYPES = {
  ...OPENING_TYPES,
  OpenBuySession: [
    { name: "ephemeral", type: "address" },
    { name: "shieldRecipient", type: "address" },
    { name: "budget", type: "uint256" },
    { name: "deadline", type: "uint64" },
    { name: "marketKey", type: "bytes32" },
    { name: "usdtOpening", type: "Opening" },
    { name: "sharesOpening", type: "Opening" },
    { name: "nonce", type: "uint256" }
  ]
};
var OPEN_SELL_TYPES = {
  ...OPENING_TYPES,
  OpenSellSession: [
    { name: "ephemeral", type: "address" },
    { name: "shieldRecipient", type: "address" },
    { name: "outcomeTokenId", type: "uint256" },
    { name: "shares", type: "uint256" },
    { name: "deadline", type: "uint64" },
    { name: "marketKey", type: "bytes32" },
    { name: "usdtOpening", type: "Opening" },
    { name: "sharesOpening", type: "Opening" },
    { name: "nonce", type: "uint256" }
  ]
};
var CLOSE_TYPES = {
  CloseSession: [
    { name: "ephemeral", type: "address" },
    { name: "sessionId", type: "uint256" },
    { name: "outcomeTokenId", type: "uint256" },
    { name: "nonce", type: "uint256" }
  ]
};
function openingTuple(o) {
  return {
    gdX: BigInt(o.gdX),
    gdY: BigInt(o.gdY),
    pkdX: BigInt(o.pkdX),
    pkdY: BigInt(o.pkdY),
    psi: BigInt(o.psi),
    rho: BigInt(o.rho),
    rcm: BigInt(o.rcm)
  };
}
async function domain(sessionAddress, provider) {
  const net = await provider.getNetwork();
  return {
    name: "PredictTradeSession",
    version: "1",
    chainId: Number(net.chainId),
    verifyingContract: sessionAddress
  };
}
async function signOpenBuy(input) {
  const session = new Contract2(input.sessionAddress, PREDICT_TRADE_SESSION_ABI, input.provider);
  const ephemeralAddress = await input.ephemeral.getAddress();
  const nonce = await session.nonces(ephemeralAddress);
  const d = await domain(input.sessionAddress, input.provider);
  return input.ephemeral.signTypedData(d, OPEN_BUY_TYPES, {
    ephemeral: ephemeralAddress,
    shieldRecipient: input.shieldRecipient,
    budget: input.budget,
    deadline: input.deadline,
    marketKey: input.marketKey,
    usdtOpening: input.usdtOpening,
    sharesOpening: input.sharesOpening,
    nonce
  });
}
async function signOpenSell(input) {
  const session = new Contract2(input.sessionAddress, PREDICT_TRADE_SESSION_ABI, input.provider);
  const ephemeralAddress = await input.ephemeral.getAddress();
  const nonce = await session.nonces(ephemeralAddress);
  const d = await domain(input.sessionAddress, input.provider);
  return input.ephemeral.signTypedData(d, OPEN_SELL_TYPES, {
    ephemeral: ephemeralAddress,
    shieldRecipient: input.shieldRecipient,
    outcomeTokenId: input.outcomeTokenId,
    shares: input.shares,
    deadline: input.deadline,
    marketKey: input.marketKey,
    usdtOpening: input.usdtOpening,
    sharesOpening: input.sharesOpening,
    nonce
  });
}
async function signClose(input) {
  const session = new Contract2(input.sessionAddress, PREDICT_TRADE_SESSION_ABI, input.provider);
  const ephemeralAddress = await input.ephemeral.getAddress();
  const nonce = await session.nonces(ephemeralAddress);
  const d = await domain(input.sessionAddress, input.provider);
  return input.ephemeral.signTypedData(d, CLOSE_TYPES, {
    ephemeral: ephemeralAddress,
    sessionId: input.sessionId,
    outcomeTokenId: input.outcomeTokenId,
    nonce
  });
}

// apps/predict/src/runtime/binaryBook.ts
import { formatEther, parseEther } from "ethers";
function bookForOutcome(book, indexSet) {
  if (indexSet === 1) return book;
  if (indexSet !== 2) throw new Error("Unsupported binary outcome indexSet");
  const complement = ([price, size]) => {
    const inverse = 10n ** 18n - parseEther(String(price));
    return [Number(formatEther(inverse)), size];
  };
  return {
    ...book,
    asks: book.bids.map(complement).sort((a, b) => a[0] - b[0]),
    bids: book.asks.map(complement).sort((a, b) => b[0] - a[0])
  };
}

// apps/predict/src/runtime/sponsorCodec.ts
import { AbiCoder as AbiCoder2, keccak256 as keccak2562 } from "ethers";
var coder = AbiCoder2.defaultAbiCoder();
function batchHash(ephemeral, nonce, calls) {
  let acc = keccak2562(
    coder.encode(
      ["uint256", "address", "uint256", "uint256"],
      [56n, ephemeral, nonce, BigInt(calls.length)]
    )
  );
  for (const call of calls) {
    acc = keccak2562(coder.encode(["bytes32", "address", "bytes32"], [acc, call.target, keccak2562(call.data)]));
  }
  return acc;
}
var ephemeralCallsAbi = ["function execute((address target,bytes data)[] calls,uint256 nonce,bytes signature)", "function nextNonce() view returns (uint256)"];
export {
  ERC1155_SHIELD_PREDICT_ABI,
  ERC20_SHIELD_PREDICT_ABI,
  PANCAKE_CONTEXT_DOMAIN,
  PANCAKE_CONTEXT_DOMAIN_V2,
  PANCAKE_SWAP_ABI,
  PREDICT_TRADE_SESSION_ABI,
  batchHash,
  bookForOutcome,
  ephemeralCallsAbi,
  openingTuple,
  pancakeAmountOut,
  pancakeContext,
  pancakeContextV2,
  pancakeMinOut,
  quoteIntent,
  readCoordinator,
  routeData,
  signClose,
  signOpenBuy,
  signOpenSell
};
