import {
  canonicalJson,
  sha256Hex,
  signEd25519Hex,
  verifyEd25519Hex,
} from './crypto.js';
import {
  CONF_RANK,
  INTEG_RANK,
  type Confidentiality,
  type Integrity,
  type ProvNode,
  type ProvNodePayload,
  type ProvenanceOrigin,
} from './types.js';

export function maxConf(a: Confidentiality, b: Confidentiality): Confidentiality {
  return CONF_RANK[a] >= CONF_RANK[b] ? a : b;
}

export function minInteg(a: Integrity, b: Integrity): Integrity {
  return INTEG_RANK[a] <= INTEG_RANK[b] ? a : b;
}

/**
 * Construct and sign a hash-linked provenance node.
 * Lattice join automatically propagates confidentiality upward (max) and integrity downward (min)
 * across all parent nodes so an agent cannot strip taint by summarizing or wrapping.
 */
export function createProvNode(params: {
  parents: ProvNode[];
  origin: ProvenanceOrigin;
  ownConf: Confidentiality;
  ownInteg: Integrity;
  zoneId: string;
  createdAtMs: number;
  sourceRef: string;
  content: string;
  privateKeyHex: string;
}): ProvNode {
  let conf = params.ownConf;
  let integ = params.ownInteg;
  for (const parent of params.parents) {
    conf = maxConf(conf, parent.conf);
    integ = minInteg(integ, parent.integ);
  }

  const payload: ProvNodePayload = {
    parents: params.parents.map((p) => p.id).sort(),
    origin: params.origin,
    conf,
    integ,
    zoneId: params.zoneId,
    createdAtMs: params.createdAtMs,
    sourceRef: params.sourceRef,
    contentDigest: sha256Hex(params.content),
  };

  const id = sha256Hex(canonicalJson(payload));
  const sig = signEd25519Hex(id, params.privateKeyHex);
  return { ...payload, id, sig };
}

export interface ProvenanceVerification {
  ok: boolean;
  reason?: string;
  effectiveConf: Confidentiality;
  effectiveInteg: Integrity;
  taintSources: string[];
}

/**
 * Independently verify the entire provenance DAG reachable from `leafIds`:
 * 1. Every referenced node must exist (no missing ancestors).
 * 2. Every node's `id` must match `sha256(canonicalJson(payload))`.
 * 3. Every node's Ed25519 signature must validate against a trusted zone public key.
 * 4. Every node's declared `(conf, integ)` must obey the lattice invariant relative to its parents
 *    (a compromised emitter cannot downgrade confidentiality or upgrade integrity).
 * 5. Fail closed: empty ancestry defaults to `integ = 'unknown'`.
 */
export function verifyProvenanceAncestry(params: {
  leafIds: string[];
  nodes: ProvNode[];
  trustedZonePublicKeys: Record<string, string>;
}): ProvenanceVerification {
  if (params.leafIds.length === 0) {
    return {
      ok: true,
      effectiveConf: 'public',
      effectiveInteg: 'unknown',
      taintSources: ['fail_closed:empty_ancestry'],
    };
  }

  const byId = new Map<string, ProvNode>();
  for (const node of params.nodes) {
    byId.set(node.id, node);
  }

  const visited = new Set<string>();
  const visiting = new Set<string>();
  const taintSources: string[] = [];
  let effectiveConf: Confidentiality = 'public';
  let effectiveInteg: Integrity = 'human';

  const dfs = (nodeId: string): { ok: boolean; reason?: string; node?: ProvNode } => {
    if (visiting.has(nodeId)) {
      return { ok: false, reason: `Cycle detected in provenance DAG at ${nodeId}` };
    }
    const node = byId.get(nodeId);
    if (!node) {
      return { ok: false, reason: `Missing provenance ancestor node: ${nodeId}` };
    }
    if (visited.has(nodeId)) {
      return { ok: true, node };
    }

    visiting.add(nodeId);

    // 1. Recompute canonical hash ID
    const payload: ProvNodePayload = {
      parents: node.parents,
      origin: node.origin,
      conf: node.conf,
      integ: node.integ,
      zoneId: node.zoneId,
      createdAtMs: node.createdAtMs,
      sourceRef: node.sourceRef,
      contentDigest: node.contentDigest,
    };
    const expectedId = sha256Hex(canonicalJson(payload));
    if (expectedId !== node.id) {
      return { ok: false, reason: `Provenance hash mismatch on node ${node.id}` };
    }

    // 2. Verify Ed25519 signature from zone runtime key
    const pubKey = params.trustedZonePublicKeys[node.zoneId];
    if (!pubKey) {
      return { ok: false, reason: `Untrusted provenance zone: ${node.zoneId}` };
    }
    if (!verifyEd25519Hex(node.id, node.sig, pubKey)) {
      return { ok: false, reason: `Invalid Ed25519 signature on provenance node ${node.id}` };
    }

    // 3. Enforce origin integrity ceilings (a web/unattested node can never claim human integrity)
    if (node.origin === 'web' && INTEG_RANK[node.integ] > INTEG_RANK.untrusted) {
      return { ok: false, reason: `Web node ${node.id} illegally claimed integrity ${node.integ}` };
    }
    if (
      node.origin === 'unattested_session' &&
      INTEG_RANK[node.integ] > INTEG_RANK.unknown
    ) {
      return {
        ok: false,
        reason: `Unattested session node ${node.id} illegally claimed integrity ${node.integ}`,
      };
    }

    // 4. Verify all parents & lattice monotonicity
    for (const parentId of node.parents) {
      const parentRes = dfs(parentId);
      if (!parentRes.ok || !parentRes.node) {
        return parentRes;
      }
      if (CONF_RANK[node.conf] < CONF_RANK[parentRes.node.conf]) {
        return {
          ok: false,
          reason: `Confidentiality laundering detected at ${node.id}: ${node.conf} < parent ${parentRes.node.conf}`,
        };
      }
      if (INTEG_RANK[node.integ] > INTEG_RANK[parentRes.node.integ]) {
        return {
          ok: false,
          reason: `Integrity laundering detected at ${node.id}: ${node.integ} > parent ${parentRes.node.integ}`,
        };
      }
    }

    visiting.delete(nodeId);
    visited.add(nodeId);

    effectiveConf = maxConf(effectiveConf, node.conf);
    effectiveInteg = minInteg(effectiveInteg, node.integ);

    if (INTEG_RANK[node.integ] <= INTEG_RANK.unknown) {
      taintSources.push(`${node.origin}:${node.sourceRef}`);
    }

    return { ok: true, node };
  };

  for (const leafId of params.leafIds) {
    const res = dfs(leafId);
    if (!res.ok) {
      return {
        ok: false,
        reason: res.reason,
        effectiveConf: 'restricted',
        effectiveInteg: 'untrusted',
        taintSources: ['invalid_provenance_dag'],
      };
    }
  }

  return {
    ok: true,
    effectiveConf,
    effectiveInteg,
    taintSources: Array.from(new Set(taintSources)),
  };
}
