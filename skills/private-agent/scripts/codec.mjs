// src/issuance/evm.ts
import { keccak_256 } from "@noble/hashes/sha3";
var enc = new TextEncoder();
function toHex(bytes2) {
  let out = "";
  for (const b of bytes2) out += b.toString(16).padStart(2, "0");
  return out;
}
function keccakHex(input) {
  const bytes2 = typeof input === "string" ? enc.encode(input) : input;
  return "0x" + toHex(keccak_256(bytes2));
}
function selector(signature) {
  return keccakHex(signature).slice(0, 10);
}
function topic0(eventSignature) {
  return keccakHex(eventSignature);
}
var PERC20_CREATED_TOPIC0 = topic0(
  "Perc20Created(address,address,string,string,uint8)"
);

// src/issuance/bundleCodec.ts
function toPlain(x) {
  if (x instanceof Map) {
    const o = {};
    for (const [k, v] of x) o[String(k)] = toPlain(v);
    return o;
  }
  if (Array.isArray(x)) return x.map(toPlain);
  if (x && typeof x === "object") {
    const o = {};
    for (const [k, v] of Object.entries(x)) o[k] = toPlain(v);
    return o;
  }
  return x;
}
function toPlainBundle(input) {
  return toPlain(input);
}
function isDynamic(x) {
  switch (x.t) {
    case "bytes":
    case "array":
      return true;
    case "tuple":
    case "fixedArray":
      return x.v.some(isDynamic);
    default:
      return false;
  }
}
function staticSize(x) {
  switch (x.t) {
    case "uint":
    case "fixed":
      return 32;
    case "tuple":
    case "fixedArray":
      return x.v.reduce((n, m) => n + staticSize(m), 0);
    default:
      throw new Error(`staticSize on dynamic type ${x.t}`);
  }
}
function word(n) {
  const out = new Uint8Array(32);
  let v = n;
  for (let i = 31; i >= 0 && v > 0n; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}
function padRight(data) {
  const rem = data.length % 32;
  if (rem === 0) return data;
  const out = new Uint8Array(data.length + (32 - rem));
  out.set(data);
  return out;
}
function concat(parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}
function encodeStatic(x) {
  switch (x.t) {
    case "uint":
      return word(x.v);
    case "fixed":
      if (x.v.length !== 32) throw new Error("fixed must be 32 bytes");
      return x.v;
    case "tuple":
    case "fixedArray":
      return concat(x.v.map(encodeStatic));
    default:
      throw new Error(`encodeStatic on dynamic type ${x.t}`);
  }
}
function encodeTail(x) {
  switch (x.t) {
    case "bytes":
      return concat([word(BigInt(x.v.length)), padRight(x.v)]);
    case "array":
      return concat([word(BigInt(x.v.length)), encodeSequence(x.v)]);
    case "tuple":
    case "fixedArray":
      return encodeSequence(x.v);
    default:
      throw new Error(`encodeTail on static type ${x.t}`);
  }
}
function encodeSequence(values) {
  let headLen = 0;
  for (const v of values) headLen += isDynamic(v) ? 32 : staticSize(v);
  const heads = [];
  const tails = [];
  let dynOffset = headLen;
  for (const v of values) {
    if (isDynamic(v)) {
      heads.push(word(BigInt(dynOffset)));
      const tail = encodeTail(v);
      tails.push(tail);
      dynOffset += tail.length;
    } else {
      heads.push(encodeStatic(v));
    }
  }
  return concat([...heads, ...tails]);
}
function bytes(n) {
  return Uint8Array.from((n ?? []).map((x) => Number(x) & 255));
}
function fixed32(n) {
  const u = bytes(n);
  if (u.length !== 32) throw new Error(`expected 32-byte field, got ${u.length}`);
  return { t: "fixed", v: u };
}
function bytesToBigInt(n) {
  let v = 0n;
  for (const b of n) v = v << 8n | BigInt(b) & 0xffn;
  return v;
}
function actionToTuple(a, fallbackAnchor) {
  if (!a.proof_bn254) throw new Error("action missing proof_bn254 \u2014 prover did not finalize");
  if (!a.pub_fields_bn254 || a.pub_fields_bn254.length !== 8) {
    throw new Error("action missing pub_fields_bn254 (expected 8)");
  }
  const pubFields = {
    t: "fixedArray",
    v: a.pub_fields_bn254.map((w) => ({ t: "uint", v: bytesToBigInt(w) }))
  };
  const anchor = a.pub_fields_bn254[0] ?? fallbackAnchor;
  return {
    t: "tuple",
    v: [
      fixed32(a.cmx),
      { t: "bytes", v: bytes(a.enc_ciphertext) },
      { t: "bytes", v: bytes(a.out_ciphertext) },
      fixed32(a.ephemeral_key),
      fixed32(a.nullifier),
      fixed32(anchor),
      fixed32(a.recipient_tag && a.recipient_tag.length === 32 ? a.recipient_tag : Array(32).fill(0)),
      { t: "bytes", v: bytes(a.proof_bn254) },
      pubFields
    ]
  };
}
function encodeBundleActions(bundleInput) {
  const bundle = toPlainBundle(bundleInput);
  const arr = {
    t: "array",
    v: bundle.actions.map((a) => actionToTuple(a, bundle.anchor_orchard))
  };
  return encodeSequence([arr]);
}
function encodePrivacyCall(bundle) {
  if (!bundle.binding_proof_bn254 || bundle.binding_proof_bn254.length !== 8) {
    throw new Error("bundle missing binding_proof_bn254 (expected 8)");
  }
  if (bundle.binding_proof_bn254.some((word2) => word2.length !== 32)) {
    throw new Error("binding_proof_bn254 words must each be 32 bytes");
  }
  const actions = encodeBundleActions(bundle);
  const bindingProof = {
    t: "fixedArray",
    v: bundle.binding_proof_bn254.map((w) => ({ t: "uint", v: bytesToBigInt(w) }))
  };
  return { t: "tuple", v: [{ t: "bytes", v: actions }, bindingProof] };
}
function bodyToHex(body) {
  let hex = "";
  for (const b of body) hex += b.toString(16).padStart(2, "0");
  return hex;
}
function encodeWrappedShieldCalldata(amountUnits, bundleInput) {
  const bundle = toPlainBundle(bundleInput);
  const body = encodeSequence([{ t: "uint", v: amountUnits }, encodePrivacyCall(bundle)]);
  return selector("shield(uint256,(bytes,uint256[8]))") + bodyToHex(body);
}
function encodeNativeEthShieldCalldata(amountUnits, bundleInput) {
  const bundle = toPlainBundle(bundleInput);
  const body = encodeSequence([{ t: "uint", v: amountUnits }, encodePrivacyCall(bundle)]);
  return selector("shieldETH(uint256,(bytes,uint256[8]))") + bodyToHex(body);
}
function encodeTransferCalldata(bundleInput) {
  const bundle = toPlainBundle(bundleInput);
  const body = encodeSequence([encodePrivacyCall(bundle)]);
  return selector("transfer((bytes,uint256[8]))") + bodyToHex(body);
}
export {
  encodeNativeEthShieldCalldata,
  encodeTransferCalldata,
  encodeWrappedShieldCalldata
};
