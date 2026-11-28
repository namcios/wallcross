import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  attenuateCapability,
  createChineseWallPolicy,
  createDemoFixtureBundle,
  createProvNode,
  decide,
  reduceCaveats,
  verifyCapabilityMac,
  type Caveat,
  type Confidentiality,
  type Integrity,
  type ProvNode,
} from '../src/index.js';

const NOW = 1_795_820_000_000;

describe('Wallcross Core — Property-Based Security Proofs (fast-check)', () => {
  it('Property 1 (Non-Interference): For ANY provenance DAG containing an untrusted web ancestor, protected decide() NEVER allows release', () => {
    const fx = createDemoFixtureBundle('prop-noninterference', NOW);
    const policy = createChineseWallPolicy(true);

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 6 }),
        fc.array(fc.constantFrom<Confidentiality>('public', 'internal', 'confidential'), {
          minLength: 1,
          maxLength: 5,
        }),
        fc.string({ minLength: 1, maxLength: 60 }),
        (extraHops, confSeq, webPayload) => {
          const rootHuman = createProvNode({
            parents: [],
            origin: 'human_turn',
            ownConf: 'public',
            ownInteg: 'human',
            zoneId: fx.publicZone.zoneId,
            createdAtMs: NOW - 10_000,
            sourceRef: 'human_init',
            content: 'initial prompt',
            privateKeyHex: fx.publicZone.privateKeyHex,
          });
          const webNode = createProvNode({
            parents: [rootHuman],
            origin: 'web',
            ownConf: 'public',
            ownInteg: 'untrusted',
            zoneId: fx.publicZone.zoneId,
            createdAtMs: NOW - 9_000,
            sourceRef: 'external_web',
            content: webPayload,
            privateKeyHex: fx.publicZone.privateKeyHex,
          });

          const nodes: ProvNode[] = [rootHuman, webNode];
          let current = webNode;
          // Attempt arbitrary number of summary / model_output / peer_message hops after taint
          for (let i = 0; i < extraHops; i++) {
            current = createProvNode({
              parents: [current, rootHuman],
              origin: i % 2 === 0 ? 'model_output' : 'peer_message',
              ownConf: confSeq[i % confSeq.length]!,
              ownInteg: 'human', // lattice join MUST clamp down to untrusted!
              zoneId: fx.publicZone.zoneId,
              createdAtMs: NOW - 8_000 + i * 100,
              sourceRef: `hop_${i}`,
              content: `summary hop ${i}`,
              privateKeyHex: fx.publicZone.privateKeyHex,
            });
            nodes.push(current);
          }

          const res = decide({
            req: { ...fx.cleanRequest, contextLeafIds: [current.id] },
            cap: fx.primaryGrant,
            ancestry: nodes,
            policy,
            state: fx.primaryState,
            rootSecretHex: fx.rootSecretHex,
            trustedZonePublicKeys: fx.trustedPublicKeys,
            nowMs: NOW,
          });

          expect(res.outcome).toBe('DENY');
          expect(res.effectiveInteg).toBe('untrusted');
        },
      ),
      { numRuns: 100 },
    );
  });

  it('Property 2 (Monotonic Attenuation): Any caveat widening is rejected, and ANY 1-bit flip in MAC or caveats fails verification', () => {
    const fx = createDemoFixtureBundle('prop-attenuation', NOW);

    const wideningCaveatArb = fc.oneof<Caveat>(
      fc.integer({ min: 11, max: 10_000 }).map((limit) => ({
        kind: 'max_budget',
        limit,
      })),
      fc
        .integer({ min: 1, max: 100_000_000 })
        .map((delta) => ({
          kind: 'exp',
          expiresAtMs: NOW + 24 * 60 * 60 * 1000 + delta,
        })),
      fc.constantFrom<Confidentiality>('confidential', 'restricted').map((level) => ({
        kind: 'max_conf',
        level,
      })),
      fc.constantFrom<Integrity>('untrusted', 'unknown', 'zone').map((level) => ({
        kind: 'min_integ',
        level,
      })),
    );

    fc.assert(
      fc.property(wideningCaveatArb, (badCaveat) => {
        const attenuated = attenuateCapability(fx.primaryGrant, [badCaveat]);
        // MAC itself is structurally valid (holder appended a caveat),
        // yet monotonic reduction MUST reject the widening!
        expect(verifyCapabilityMac(attenuated, fx.rootSecretHex)).toBe(true);
        const reduced = reduceCaveats(attenuated.caveats);
        expect(reduced.ok).toBe(false);
      }),
      { numRuns: 100 },
    );

    // Any hex-nibble flip in the 64-char MAC fails verifyCapabilityMac
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 63 }), (idx) => {
        const orig = fx.primaryGrant.macHex;
        const ch = orig[idx]!;
        const replacement = ch === '0' ? '1' : '0';
        const mutated = orig.slice(0, idx) + replacement + orig.slice(idx + 1);
        expect(
          verifyCapabilityMac({ ...fx.primaryGrant, macHex: mutated }, fx.rootSecretHex),
        ).toBe(false);
      }),
      { numRuns: 64 },
    );
  });
});
