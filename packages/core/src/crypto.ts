import { ed25519 } from '@noble/curves/ed25519';
import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';
import type { CapabilityToken, Caveat, ZoneKeypair } from './types.js';

/**
 * Deterministic canonical JSON serialization (recursive lexicographical key sort).
 * Guarantees identical digests across Node, browser, and Convex runtimes.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return (
    '{' +
    keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k])).join(',') +
    '}'
  );
}

export function sha256Hex(input: string): string {
  return bytesToHex(sha256(utf8ToBytes(input)));
}

export function hmacSha256Hex(keyHex: string, message: string): string {
  return bytesToHex(hmac(sha256, hexToBytes(keyHex), utf8ToBytes(message)));
}

/**
 * Derive a deterministic Ed25519 keypair from a seed string (useful for reproducible demos/tests)
 * or random bytes when seed is omitted.
 */
export function createZoneKeypair(
  zoneId: string,
  label: string,
  seed?: string,
): ZoneKeypair {
  const privateBytes = seed
    ? sha256(utf8ToBytes(`wallcross:zone-key:v1:${zoneId}:${seed}`))
    : ed25519.utils.randomPrivateKey();
  const publicBytes = ed25519.getPublicKey(privateBytes);
  return {
    zoneId,
    label,
    privateKeyHex: bytesToHex(privateBytes),
    publicKeyHex: bytesToHex(publicBytes),
  };
}

export function signEd25519Hex(message: string, privateKeyHex: string): string {
  const sig = ed25519.sign(utf8ToBytes(message), hexToBytes(privateKeyHex));
  return bytesToHex(sig);
}

export function verifyEd25519Hex(
  message: string,
  signatureHex: string,
  publicKeyHex: string,
): boolean {
  try {
    return ed25519.verify(
      hexToBytes(signatureHex),
      utf8ToBytes(message),
      hexToBytes(publicKeyHex),
    );
  } catch {
    return false;
  }
}

/**
 * Macaroon-style iterative HMAC chain (~45 lines).
 *
 * Initial MAC:  m0 = HMAC(rootSecret, canonicalJson({ grantId, rootGrantId, issuerZoneId, issuedAtMs }))
 * Each caveat:  m_i = HMAC(m_{i-1}, canonicalJson(caveat_i))
 *
 * Because the holder only possesses m_k (never rootSecret), the holder can append
 * new caveats offline (`attenuateCapability`), but CANNOT remove, edit, or reorder
 * earlier caveats without invalidating the MAC.
 */
export function mintCapability(params: {
  grantId: string;
  rootGrantId: string;
  issuerZoneId: string;
  issuedAtMs: number;
  caveats: Caveat[];
  rootSecretHex: string;
}): CapabilityToken {
  const header = canonicalJson({
    grantId: params.grantId,
    rootGrantId: params.rootGrantId,
    issuerZoneId: params.issuerZoneId,
    issuedAtMs: params.issuedAtMs,
  });
  let macHex = hmacSha256Hex(params.rootSecretHex, header);
  for (const caveat of params.caveats) {
    macHex = hmacSha256Hex(macHex, canonicalJson(caveat));
  }
  return {
    grantId: params.grantId,
    rootGrantId: params.rootGrantId,
    issuerZoneId: params.issuerZoneId,
    issuedAtMs: params.issuedAtMs,
    caveats: [...params.caveats],
    macHex,
  };
}

/**
 * Offline attenuation: any token holder can append narrowing caveats without knowing rootSecretHex.
 */
export function attenuateCapability(
  token: CapabilityToken,
  extraCaveats: Caveat[],
): CapabilityToken {
  let macHex = token.macHex;
  const caveats = [...token.caveats];
  for (const caveat of extraCaveats) {
    macHex = hmacSha256Hex(macHex, canonicalJson(caveat));
    caveats.push(caveat);
  }
  return {
    ...token,
    caveats,
    macHex,
  };
}

export function verifyCapabilityMac(
  token: CapabilityToken,
  rootSecretHex: string,
): boolean {
  if (!token.macHex || token.macHex.length !== 64) {
    return false;
  }
  const recomputed = mintCapability({
    grantId: token.grantId,
    rootGrantId: token.rootGrantId,
    issuerZoneId: token.issuerZoneId,
    issuedAtMs: token.issuedAtMs,
    caveats: token.caveats,
    rootSecretHex,
  });
  // Constant-time string comparison over equal-length 64-char hex strings
  let diff = 0;
  for (let i = 0; i < 64; i++) {
    diff |= recomputed.macHex.charCodeAt(i) ^ token.macHex.charCodeAt(i);
  }
  return diff === 0;
}

export function computeStepUpBindHash(params: {
  requestDigest: string;
  allowedOutputFields: string[];
  callerZoneId: string;
  targetZoneId: string;
}): string {
  return sha256Hex(
    canonicalJson({
      requestDigest: params.requestDigest,
      allowedOutputFields: [...params.allowedOutputFields].sort(),
      callerZoneId: params.callerZoneId,
      targetZoneId: params.targetZoneId,
    }),
  );
}
