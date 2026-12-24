import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it
} from 'vitest';

import { AppOutboxType } from '@shared-server/rallar-system/app-outbox/app-outbox-type.ts';
import { decodeTopologyPromotionWork } from '@shared-server/rallar-system/group-state/topology-promotion-outbox-entry.ts';
import { decodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { resolveGroupTopologyConfig } from '@shared-server/rallar-system/topology/config/group-topology-config.ts';
import { computeTopologyMutation } from '@shared-server/rallar-system/topology/mutation/rtc-topology-mutations.ts';
import type { RtcTopologyGroupRevisionWork } from '@shared-server/rallar-system/topology/mutation/rtc-topology-outbox-entry.ts';
import { decodeRtcTopologySnapshot } from '@shared-server/rallar-system/topology/persistence/decode-rtc-topology-snapshot.ts';
import { toStoredRtcTopologySnapshotRow } from '@shared-server/rallar-system/topology/persistence/rtc-topology-snapshot-repository.ts';
import {
    computeTopologyReshapeGate,
    UNCHANGED_TOPOLOGY_RESHAPE_GATE
} from '@shared-server/rallar-system/topology/planning/reshape-gate/compute-topology-reshape-gate.ts';
import { toTopologyReshapeBounds } from '@shared-server/rallar-system/topology/planning/reshape-gate/to-topology-reshape-bounds.ts';
import { decodeRtcTopologyPublication } from '@shared-server/rallar-system/topology/publication/decode-rtc-topology-publication.ts';
import { createRtcTopologyExecutionReceipt } from '@shared-server/rallar-system/topology/publication/rtc-topology-publication-repository-contracts.ts';
import {
    computeRtcTopologyReplayWrite,
    computeRtcTopologyWorkWrite,
    validateRtcTopologyReplayWrite,
    validateRtcTopologyWorkWrite,
    type AcceptedRtcTopologyWork,
    type ComputeRtcTopologyWorkWriteInput
} from '@shared-server/rallar-system/topology/replay/work/compute-rtc-topology-work-write.ts';
import {
    computeRtcTopologyWork,
    validateRtcTopologyWork,
    type ComputeRtcTopologyWorkInput
} from '@shared-server/rallar-system/topology/replay/work/compute-rtc-topology-work.ts';
import { computeCoalescedRtcTopologyGroupRevisionWork } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-coalesced-group-revision-work.ts';
import {
    computeAuthorityTopologyInputFingerprint,
    type StoredRtcTopologyInputFingerprintRow
} from '@shared-server/rallar-system/topology/replay/work/rtc-topology-input-fingerprint.ts';
import { readRtcTopologyWorkEnvelope, toRtcTopologyExecutionId } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-work-codec.ts';
import { WS_OUTBOX_PROVENANCE_NAMESPACE } from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { createDefaultGroupLifecyclePolicy } from '@shared/api/group-lifecycle/group-lifecycle-policy-presets.ts';
import { toCanonicalGroupTopologyConfigPatch } from '@shared/api/group-topology-config-canonical.ts';
import { toCanonicalGroupRef, type GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { decodeStateSnapshotPage } from '@shared/api/state-snapshot-page.ts';
import type { HeldTopologyReshapeReason, TopologyReshapeGateState } from '@shared/api/topology-plan/topology-reshape-gate.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    createGroupRef,
    createPublication,
    createTopologySnapshot
} from '../../rtc-topology-repository-test-fixtures.ts';
import { createRtcTopologyGroupSnapshot } from '../../rtc-topology-test-fixtures.ts';

describe('RTC topology complete write computation', () => {
    it('serializes current presence consistently into planned state, publication, delivery and promotion', () => {
        const fixture = createCompleteWorkInput();
        const initial = createRtcTopologyGroupSnapshot('group-1', ['session-1', 'session-2', 'session-3']);
        const initialGroup = {
            ...initial,
            causalRevision: { groupRevision: 43, presenceRevision: 35 },
            group: {
                ...initial.group,
                snapshotVersion: 43,
                presenceVersion: 35,
                formationElectorate: ['session-1', 'session-2', 'session-3'],
                acceptedLayoutIdentity: { groupRevision: 43, presenceRevision: 35, version: 34, state: 'active' }
            }
        } as const;
        const initialSnapshot: RallarOverlayTopologySnapshot = {
            ...createCandidateSnapshot(initialGroup),
            activeSessionIds: ['session-1', 'session-2', 'session-3'],
            nextHopsBySessionId: {
                'session-1': ['session-2', 'session-3'],
                'session-2': ['session-1', 'session-3'],
                'session-3': ['session-1', 'session-2']
            },
            createdByClientId: 'owner',
            version: 34
        };
        const departed = {
            ...initialGroup,
            causalRevision: { groupRevision: 43, presenceRevision: 36 },
            group: { ...initialGroup.group, presenceVersion: 36 },
            activeSessions: initialGroup.activeSessions.filter((session) => session.sessionId !== 'session-2'),
            onlineMemberCount: 2
        };
        const returned = {
            ...initialGroup,
            causalRevision: { groupRevision: 43, presenceRevision: 37 },
            group: { ...initialGroup.group, presenceVersion: 37 }
        };
        const queued = createCoalescedReturnEntry(departed, returned);
        const entry = { ...queued, status: EntityStatus.RESERVED, dequeueAudit: { attempts: 1 } };
        const workEnvelope = readRtcTopologyWorkEnvelope(
            decodePersistedALMessage(entry.resource),
            AppOutboxType.RTC_TOPOLOGY_RECOMPUTE
        );
        expect(workEnvelope.data).toMatchObject({
            kind: 'group-revision',
            sourceGroupStateCausalRevision: { groupRevision: 43, presenceRevision: 37 }
        });
        const initialAuthority = { ...fixture.read.authority, group: initialGroup };
        const input: ComputeRtcTopologyWorkInput = {
            ...fixture,
            facts: {
                traceId: 'trace-compute-rtc-topology-work-write',
                workEnvelope,
                workId: toRtcTopologyExecutionId(workEnvelope, decodePersistedALMessage(entry.resource).id.ts),
                attemptCount: entry.dequeueAudit.attempts,
                derivedExpireAtEpochMs: entry.audit.expiryTs.epochMilliseconds,
                finishedRetentionMs: 3_600_000
            },
            entry,
            reservationFinish: { ...fixture.reservationFinish, key: entry.key, expectedAttempts: 1, completedAt: new Date(2_000) },
            publicationExpireAtTimestamp: 10_000,
            read: {
                mutation: {
                    snapshot: {
                        value: initialSnapshot,
                        entry: {
                            ...toStoredRtcTopologySnapshotRow(initialSnapshot),
                            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
                            updatedTimestamp: '2026-01-02T03:04:05.000Z',
                            revision: 1
                        }
                    },
                    publicationClaim: null
                },
                authority: { ...initialAuthority, group: returned, nowEpochMs: 2_000 },
                promotion: { group: returned.group, policy: { status: 'present', policy: createDefaultGroupLifecyclePolicy() } },
                storedInputFingerprint: { fingerprint: computeAuthorityTopologyInputFingerprint(initialAuthority), revision: 0 },
                reshapeGate: null
            }
        };

        const computation = computeRtcTopologyWork(input);
        if (computation.right === undefined) {
            throw new Error('Current presence requires accepted topology work');
        }
        const computed = computation.right;
        const transaction = computed.write.kind === 'transaction' ? computed.write.transaction : null;
        expect(transaction?.mutation).toMatchObject({
            snapshotGuard: { candidate: { sourceGroupStateCausalRevision: { groupRevision: 43, presenceRevision: 37 } } }
        });
        if (transaction?.mutation?.outcome !== 'write') {
            throw new Error('Latest presence coverage requires a prepared durable topology snapshot');
        }
        const stored = decodeRtcTopologySnapshot(
            decodeJsonWireValue(JSON.parse(transaction.mutation.persistence.snapshot.value), 'Prepared topology snapshot'),
            returned.group
        );
        expect(stored).toMatchObject({
            sourceGroupStateCausalRevision: { groupRevision: 43, presenceRevision: 37 },
            state: 'active',
            name: 'group-1',
            topology: 'star',
            degreeLimit: 5,
            activeSessionIds: ['session-1', 'session-2', 'session-3'],
            nextHopsBySessionId: {
                'session-1': ['session-2', 'session-3'],
                'session-2': ['session-1', 'session-3'],
                'session-3': ['session-1', 'session-2']
            }
        });
        if (transaction.mutation.persistence.publication === null || transaction.delivery === null || transaction.promotionWrite === null) {
            throw new Error('Latest presence coverage requires publication, delivery and promotion');
        }
        const publication = decodeRtcTopologyPublication(
            JSON.parse(transaction.mutation.persistence.publication.value),
            returned.group
        ).fold((message) => {
            throw new Error(message);
        }, (decoded) => decoded);
        expect(publication.sourceGroupStateCausalRevision).toEqual({ groupRevision: 43, presenceRevision: 37 });
        expect(publication.snapshot).toEqual(stored);
        const pages = transaction.delivery.outboxWrites.map((write) =>
            decodeStateSnapshotPage(decodePersistedALMessage(write.entry.resource), returned.group).fold(
                (issue) => {
                    throw new Error(issue.message);
                },
                (page) => page
            )
        );
        expect(pages.length).toBeGreaterThan(0);
        const delivered = decodeRtcTopologySnapshot(
            decodeJsonWireValue(JSON.parse(pages.map((page) => page.chunk).join('')), 'Prepared topology delivery'),
            returned.group
        );
        expect(delivered).toEqual(stored);
        expect(decodeTopologyPromotionWork(transaction.promotionWrite.entry.resource)).toEqual({
            groupRef: stored.groupRef,
            formationEpoch: 0,
            expectedLayout: { groupRevision: 43, presenceRevision: 37, version: stored.version, state: 'active' }
        });
    });

    it.each(
        [
            { stored: 'no row', storedInputFingerprint: null, write: { operation: 'insert' } },
            { stored: 'other inputs', storedInputFingerprint: toStoredInputFingerprint('b'), write: { operation: 'update', expectedRevision: 7 } },
            { stored: 'the same inputs', storedInputFingerprint: toStoredInputFingerprint('a'), write: { operation: 'update', expectedRevision: 7 } }
        ] as const
    )('writes the plan inputs with every layout, at the revision the work read, when the room holds $stored', ({ storedInputFingerprint, write }) => {
        expect(readInputFingerprintWrite({ ...createWriteInput(), storedInputFingerprint })).toMatchObject(write);
    });

    it('leaves the row of the plan inputs when the layout stays and the row already says them', () => {
        const input = toUnchangedWork(createWriteInput());

        expect(readInputFingerprintWrite({ ...input, storedInputFingerprint: toStoredInputFingerprint('b') })).toMatchObject({ operation: 'update' });
        expect(readInputFingerprintWrite({ ...input, storedInputFingerprint: toStoredInputFingerprint('a') })).toBeNull();
    });

    it('leaves the row of the plan inputs when a newer layout is stored and the plan is only published', () => {
        const fixture = createCompleteWorkInput();
        const newer = {
            ...createCandidateSnapshot(fixture.read.authority.group),
            sourceGroupStateCausalRevision: { groupRevision: 1, presenceRevision: 1 },
            degreeLimit: 4
        };
        const input: ComputeRtcTopologyWorkInput = {
            ...fixture,
            publicationExpireAtTimestamp: 10_000,
            facts: { ...fixture.facts, workEnvelope: { ...fixture.facts.workEnvelope, data: { ...fixture.facts.workEnvelope.data, publish: true } } },
            read: {
                ...fixture.read,
                mutation: {
                    publicationClaim: null,
                    snapshot: {
                        value: newer,
                        entry: {
                            ...toStoredRtcTopologySnapshotRow(newer),
                            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
                            updatedTimestamp: '2026-01-02T03:04:05.000Z',
                            revision: 1
                        }
                    }
                },
                storedInputFingerprint: toStoredInputFingerprint('b')
            }
        };

        expect(computeRtcTopologyWork(input).right?.write).toMatchObject({
            kind: 'transaction',
            transaction: { mutation: { outcome: 'publish-superseded' }, fingerprint: null }
        });
    });

    it.each(['matching', 'absent'] as const)('preserves newer stored presence when queued authority is older and fingerprint is %s', (fingerprint) => {
        const fixture = createCompleteWorkInput();
        const group = fixture.read.authority.group;
        const snapshot = {
            ...createCandidateSnapshot(group),
            sourceGroupStateCausalRevision: { groupRevision: 1, presenceRevision: 1 }
        };
        const entry = createCoalescedReturnEntry(group, group);
        const workEnvelope = readRtcTopologyWorkEnvelope(
            decodePersistedALMessage(entry.resource),
            AppOutboxType.RTC_TOPOLOGY_RECOMPUTE
        );
        const input: ComputeRtcTopologyWorkInput = {
            ...fixture,
            facts: { ...fixture.facts, workEnvelope },
            read: {
                ...fixture.read,
                mutation: {
                    publicationClaim: null,
                    snapshot: {
                        value: snapshot,
                        entry: {
                            ...toStoredRtcTopologySnapshotRow(snapshot),
                            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
                            updatedTimestamp: '2026-01-02T03:04:05.000Z',
                            revision: 1
                        }
                    }
                },
                storedInputFingerprint: fingerprint === 'matching'
                    ? { fingerprint: computeAuthorityTopologyInputFingerprint(fixture.read.authority), revision: 0 }
                    : null
            }
        };

        const computed = computeRtcTopologyWork(input);

        expect(computed.right?.accepted).toMatchObject({ criterionPetition: { planned: snapshot } });
        expect(computed.right?.write).toMatchObject(
            fingerprint === 'matching'
                ? { kind: 'completion-only' }
                : { kind: 'transaction', transaction: { mutation: null, delivery: null } }
        );
        expect(validateRtcTopologyWork(input, computed)).toEqual([]);
    });

    it.each(['left', 'right'] as const)('rejects an accessor-backed %s envelope field without evaluating it', (field) => {
        const input = createCompleteWorkInput();
        const computed = computeRtcTopologyWork(input);
        const expectedValue = computed[field];
        let propertyReads = 0;
        Object.defineProperty(computed, field, {
            get() {
                propertyReads += 1;
                return expectedValue;
            }
        });

        const issues = validateRtcTopologyWork(input, computed);

        expect.soft(issues).toEqual(expect.arrayContaining([expect.objectContaining({ path: `computed.${field}` })]));
        expect(propertyReads).toBe(0);
    });

    it('reports a throwing envelope getter as validation issues without invoking it', () => {
        const input = createCompleteWorkInput();
        const computed = computeRtcTopologyWork(input);
        let propertyReads = 0;
        Object.defineProperty(computed, 'right', {
            get() {
                propertyReads += 1;
                throw new Error('Envelope getter must not execute');
            }
        });

        expect.soft(validateRtcTopologyWork(input, computed)).toEqual(
            expect.arrayContaining([expect.objectContaining({ path: 'computed.right' })])
        );
        expect(propertyReads).toBe(0);
    });

    it('rejects a proxy envelope without invoking value or reflection traps', () => {
        const input = createCompleteWorkInput();
        const computed = computeRtcTopologyWork(input);
        let traps = 0;
        const trap = () => {
            traps += 1;
            throw new Error('Envelope proxy trap must not execute');
        };
        const candidate = new Proxy(computed, {
            get: trap,
            getPrototypeOf: trap,
            ownKeys: trap,
            getOwnPropertyDescriptor: trap
        });

        expect.soft(validateRtcTopologyWork(input, candidate)).toEqual(
            expect.arrayContaining([expect.objectContaining({ path: 'computed' })])
        );
        expect(traps).toBe(0);
    });

    it('rejects an envelope with a foreign prototype even when its branch contents match', () => {
        const input = createCompleteWorkInput();
        const computed = computeRtcTopologyWork(input);
        Object.setPrototypeOf(computed, { unrelatedClass: true });

        expect(validateRtcTopologyWork(input, computed)).toEqual(
            expect.arrayContaining([expect.objectContaining({ path: 'computed' })])
        );
    });

    it('rejects missing or additional own envelope fields', () => {
        const input = createCompleteWorkInput();
        const missing = computeRtcTopologyWork(input);
        Reflect.deleteProperty(missing, 'left');
        const extra = computeRtcTopologyWork(input);
        Object.defineProperty(extra, 'unvalidated', { value: 'must not be ignored' });

        expect(validateRtcTopologyWork(input, missing)).toEqual(
            expect.arrayContaining([expect.objectContaining({ path: 'computed.left' })])
        );
        expect(validateRtcTopologyWork(input, extra)).toEqual(
            expect.arrayContaining([expect.objectContaining({ path: 'computed.unvalidated' })])
        );
    });

    it('returns an incomparable causal tuple as a typed retry that validates without throwing', () => {
        const fixture = createCompleteWorkInput();
        const work = fixture.facts.workEnvelope.data;
        if (work.kind !== 'group-revision') {
            throw new Error('Expected group revision work');
        }
        const group = {
            ...fixture.read.authority.group,
            causalRevision: { groupRevision: 1, presenceRevision: 2 },
            group: { ...fixture.read.authority.group.group, snapshotVersion: 1, presenceVersion: 2 }
        };
        const stored = {
            ...createCandidateSnapshot(group),
            sourceGroupStateCausalRevision: { groupRevision: 2, presenceRevision: 1 }
        };
        const input: ComputeRtcTopologyWorkInput = {
            ...fixture,
            facts: {
                ...fixture.facts,
                workEnvelope: {
                    ...fixture.facts.workEnvelope,
                    data: { ...work, groupRef: toCanonicalGroupRef(group.group), sourceGroupStateCausalRevision: group.causalRevision }
                }
            },
            read: {
                ...fixture.read,
                authority: { ...fixture.read.authority, group },
                mutation: {
                    publicationClaim: null,
                    snapshot: {
                        value: stored,
                        entry: { ...toStoredRtcTopologySnapshotRow(stored), expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP, updatedTimestamp: 'now', revision: 1 }
                    }
                }
            }
        };

        expect(computeRtcTopologyWork(input)).toMatchObject({
            left: { outcome: 'retry', reason: 'incomparable-causal-revision' },
            right: undefined
        });
        const computed = computeRtcTopologyWork(input);
        expect(validateRtcTopologyWork(input, computed)).toEqual([]);
        expect(validateRtcTopologyWork(input, Either.ofLeft({ outcome: 'retry', reason: 'publication-ahead-of-snapshot' })))
            .toEqual(expect.arrayContaining([expect.objectContaining({ path: 'computed.left.reason' })]));
    });

    it('rejects a changed persistence-ready publication proof before transaction entry', () => {
        const fixture = createCompleteWorkInput();
        const input = {
            ...fixture,
            publicationExpireAtTimestamp: 10_000,
            facts: { ...fixture.facts, workEnvelope: { ...fixture.facts.workEnvelope, data: { ...fixture.facts.workEnvelope.data, publish: true } } }
        };
        const computation = computeRtcTopologyWork(input);
        const computed = computation.right;
        if (computed === undefined || computed.write.kind !== 'transaction' || !computed.write.transaction.delivery) {
            throw new Error('Expected publication delivery');
        }
        const { delivery } = computed.write.transaction;
        expect(delivery.outboxWrites.map(({ provenance }) => provenance)).toEqual([expect.objectContaining({ namespace: WS_OUTBOX_PROVENANCE_NAMESPACE })]);
        const altered = {
            ...computed,
            write: {
                ...computed.write,
                transaction: {
                    ...computed.write.transaction,
                    delivery: { ...delivery, outboxWrites: delivery.outboxWrites.map((write) => ({ ...write, provenance: null })) }
                }
            }
        };
        expect(validateRtcTopologyWork(input, Either.ofRight(altered))).toEqual(expect.arrayContaining([
            expect.objectContaining({ path: expect.stringContaining('provenance') })
        ]));
    });

    it('recomputes the complete decision and persistence-ready write from explicit input', () => {
        const input = createCompleteWorkInput();
        const computation = computeRtcTopologyWork(input);
        const computed = computation.right;
        if (computed === undefined || computed.write.kind !== 'transaction') {
            throw new Error('Expected a topology transaction fixture');
        }
        const altered = {
            ...computed,
            write: {
                ...computed.write,
                transaction: {
                    ...computed.write.transaction,
                    promotionWrite: null
                }
            }
        } as const;

        expect(validateRtcTopologyWork(input, Either.ofRight(altered))).not.toEqual([]);
        expect(computeRtcTopologyWork(input)).toEqual(computation);
    });

    it('rejects a write whose precomputed promotion request was removed', () => {
        const input = createWriteInput();
        const computed = computeRtcTopologyWorkWrite(input);
        if (computed.kind !== 'transaction' || computed.transaction.promotionWrite === null) {
            throw new Error('Expected a promotion transaction fixture');
        }
        const altered = {
            ...computed,
            transaction: {
                ...computed.transaction,
                promotionWrite: null
            }
        } as const;

        expect(validateRtcTopologyWorkWrite(input, altered)).not.toEqual([]);
        expect(computeRtcTopologyWorkWrite(input)).toEqual(computed);
    });

    it('gives each coalesced source generation a distinct publication wake identity', () => {
        const firstInput = {
            ...createWriteInput(),
            sourceWorkId: 'rtc-topology:group-1:coalesced-work:1',
            formationAutomationEnabled: true
        };
        const secondInput = {
            ...firstInput,
            sourceWorkId: 'rtc-topology:group-1:coalesced-work:2'
        };

        const first = computeRtcTopologyWorkWrite(firstInput);
        const second = computeRtcTopologyWorkWrite(secondInput);
        if (first.kind !== 'transaction' || second.kind !== 'transaction') {
            throw new Error('Expected topology transaction fixtures');
        }

        expect(first.transaction.connectWrites).toHaveLength(1);
        expect(second.transaction.connectWrites).toHaveLength(1);
        expect(first.transaction.connectWrites[0]!.entry.key.resourceId).not.toBe(
            second.transaction.connectWrites[0]!.entry.key.resourceId
        );
    });

    it('gives each coalesced source generation a distinct promotion request identity', () => {
        const firstInput = {
            ...createWriteInput(),
            sourceWorkId: 'rtc-topology:group-1:coalesced-work:1'
        };
        const secondInput = {
            ...firstInput,
            sourceWorkId: 'rtc-topology:group-1:coalesced-work:2'
        };

        const first = computeRtcTopologyWorkWrite(firstInput);
        const second = computeRtcTopologyWorkWrite(secondInput);
        if (
            first.kind !== 'transaction' ||
            second.kind !== 'transaction' ||
            first.transaction.promotionWrite === null ||
            second.transaction.promotionWrite === null
        ) {
            throw new Error('Expected topology promotion transaction fixtures');
        }

        expect(first.transaction.promotionWrite.entry.key.resourceId).not.toBe(
            second.transaction.promotionWrite.entry.key.resourceId
        );
    });

    it('leaves durable replay checks to validation', () => {
        const snapshot = createTopologySnapshot(createGroupRef(), 1);
        const publication = createPublication(snapshot, 'work-1');
        const input = {
            read: {
                mutation: {
                    snapshot: {
                        entry: {
                            key: 'snapshot',
                            value: JSON.stringify(snapshot),
                            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
                            updatedTimestamp: 'now',
                            revision: 1
                        },
                        value: snapshot
                    },
                    publicationClaim: {
                        receipt: createRtcTopologyExecutionReceipt(publication, {
                            commandHash: `sha256:${'a'.repeat(64)}`,
                            attemptCount: 1,
                            acceptedStorageRevision: 1
                        }),
                        publication
                    }
                },
                outbox: [createReservedEntry()],
                delivery: null
            },
            reservationFinish: {
                key: createReservedEntry().key,
                expectedAttempts: 2,
                status: EntityStatus.COMPLETED,
                completedAt: new Date('2026-01-02T03:05:00.000Z')
            },
            publisherStreamId: undefined
        } as const;

        const computed = computeRtcTopologyReplayWrite(input);

        expect(validateRtcTopologyReplayWrite(input, computed)).toEqual([
            expect.objectContaining({ message: expect.stringContaining('has a conflicting durable outbox') })
        ]);
    });
});

describe('RTC topology reshape wake-up', () => {
    it('the first hold of a period inserts one reshape-due row due when the gate opens', () => {
        const input = withHeldReshapeGate(createWriteInput(), {
            previous: { gate: { lastPassAtEpochMs: 100_000, consecutiveHeldPasses: 0, heldAtEpochMs: null }, wantedReasons: [] },
            heldReasons: ['kind-change'],
            nowEpochMs: 103_000
        });

        const computed = computeRtcTopologyWorkWrite(input);

        if (computed.kind !== 'transaction' || computed.transaction.reshapeDueWrite === null) {
            throw new Error('The first hold of a period must queue its wake-up');
        }
        const { entry } = computed.transaction.reshapeDueWrite;
        const envelope = readRtcTopologyWorkEnvelope(decodePersistedALMessage(entry.resource), AppOutboxType.RTC_TOPOLOGY_RECOMPUTE);
        expect(envelope.resourceId.endsWith(':reshape-due:100000')).toBe(true);
        expect(entry.dequeueAudit.nextTs?.epochMilliseconds).toBe(115_000);
        expect(envelope.data).toMatchObject({
            kind: 'reshape-due',
            periodStartedAtEpochMs: 100_000,
            notBeforeEpochMs: 115_000,
            requestedAtEpochMs: 103_000
        });
        expect(entry.audit.expiryTs.epochMilliseconds).toBe(input.derivedExpireAtEpochMs);
        expect(validateRtcTopologyWorkWrite(input, computed)).toEqual([]);
    });

    it('a reshape-due row lives its retention past the instant it is due', () => {
        const input = withHeldReshapeGate({ ...createWriteInput(), derivedExpireAtEpochMs: 110_000 }, {
            previous: { gate: { lastPassAtEpochMs: 100_000, consecutiveHeldPasses: 0, heldAtEpochMs: null }, wantedReasons: [] },
            heldReasons: ['kind-change'],
            nowEpochMs: 103_000
        });

        const computed = computeRtcTopologyWorkWrite(input);

        expect(computed.kind === 'transaction' ? computed.transaction.reshapeDueWrite?.entry.audit.expiryTs.epochMilliseconds : null)
            .toBe(115_000 + input.finishedRetentionMs);
    });

    it('a second hold of the period inserts no row', () => {
        const input = withHeldReshapeGate(createWriteInput(), {
            previous: {
                gate: { lastPassAtEpochMs: 100_000, consecutiveHeldPasses: 0, heldAtEpochMs: 103_000 },
                wantedReasons: ['kind-change']
            },
            heldReasons: ['leader-rooting'],
            nowEpochMs: 106_000
        });

        const computed = computeRtcTopologyWorkWrite(input);

        expect(computed.kind === 'transaction' ? computed.transaction.reshapeGate : null).not.toBeNull();
        expect(computed.kind === 'transaction' ? computed.transaction.reshapeDueWrite : undefined).toBeNull();
    });
});

function toStoredInputFingerprint(digit: string): StoredRtcTopologyInputFingerprintRow {
    return { fingerprint: `sha256:${digit.repeat(64)}`, revision: 7 };
}

function readInputFingerprintWrite(input: ComputeRtcTopologyWorkWriteInput) {
    const write = computeRtcTopologyWorkWrite(input);
    return write.kind === 'transaction' ? write.transaction.fingerprint : undefined;
}

/** The same work, had its plan equalled the stored layout. */
function toUnchangedWork(input: ComputeRtcTopologyWorkWriteInput): ComputeRtcTopologyWorkWriteInput {
    if (input.accepted.decision !== 'accepted') {
        throw new Error('The write fixture must hold an accepted work');
    }
    const { work, group, inputFingerprint, promotionRead, criterionPetition, planningObservation, reshape, reshapeGate } = input.accepted;
    return {
        ...input,
        accepted: {
            decision: 'skipped-unchanged',
            work,
            group,
            inputFingerprint,
            promotionRead,
            criterionPetition,
            planningObservation,
            reshape,
            reshapeGate
        }
    };
}

interface HeldReshapeGate {
    readonly previous: TopologyReshapeGateState;
    readonly heldReasons: readonly HeldTopologyReshapeReason[];
    readonly nowEpochMs: number;
}

/** The accepted work held a reshape against the given gate state, as the planner reports it. */
function withHeldReshapeGate(input: ComputeRtcTopologyWorkWriteInput, held: HeldReshapeGate): ComputeRtcTopologyWorkWriteInput {
    if (input.accepted.decision !== 'accepted') {
        throw new Error('The write fixture must hold an accepted work');
    }
    const reshapeGate = computeTopologyReshapeGate({
        previous: held.previous,
        bounds: toTopologyReshapeBounds({ status: 'absent' }),
        nowEpochMs: held.nowEpochMs,
        outcome: { kind: 'kept', heldReasons: held.heldReasons }
    });
    return { ...input, accepted: { ...input.accepted, reshapeGate }, storedReshapeGateRevision: 4 };
}

function createCompleteWorkInput(): ComputeRtcTopologyWorkInput {
    const group = createRtcTopologyGroupSnapshot('group-1', ['session-1']);
    const entry = createReservedEntry();
    const work = createGroupRevisionWork(group);
    return {
        facts: {
            traceId: 'trace-compute-rtc-topology-work-write',
            workEnvelope: {
                type: 'RTC_TOPOLOGY_RECOMPUTE',
                topicId: entry.key.topicId,
                resourceId: entry.key.resourceId,
                contextId: entry.key.contextId,
                senderId: entry.audit.createdBy,
                data: work
            },
            workId: 'work-1',
            attemptCount: entry.dequeueAudit.attempts,
            derivedExpireAtEpochMs: entry.audit.expiryTs.epochMilliseconds,
            finishedRetentionMs: 3_600_000
        },
        read: {
            mutation: { snapshot: null, publicationClaim: null },
            authority: {
                group,
                config: resolveGroupTopologyConfig({}),
                kindHysteresisWidths: { meshExitWidth: 4, treeExitWidth: 0 },
                rttReportingDegreeLimit: 5,
                rttMeasurements: [],
                deadLinkReports: [],
                deadLinkEndSessionIds: [],
                rttReplanMinimumLayoutAgeMs: 15_000,
                replanning: 'auto',
                reshapeBounds: toTopologyReshapeBounds({ status: 'absent' }),
                nowEpochMs: 1
            },
            promotion: { group: group.group, policy: { status: 'absent' } },
            storedInputFingerprint: null,
            reshapeGate: null
        },
        publicationExpireAtTimestamp: null,
        entry,
        reservationFinish: {
            key: entry.key,
            expectedAttempts: entry.dequeueAudit.attempts,
            status: EntityStatus.COMPLETED,
            completedAt: new Date('2026-01-02T03:05:00.000Z')
        },
        formationAutomationEnabled: false,
        serviceId: 'topology-service',
        publisherStreamId: undefined
    };
}

function createWriteInput(): ComputeRtcTopologyWorkWriteInput {
    const group = createRtcTopologyGroupSnapshot('group-1', ['session-1']);
    const candidate = createCandidateSnapshot(group);
    const mutationInput = {
        read: { snapshot: null, publicationClaim: null },
        candidate,
        publication: null,
        facts: {
            publicationExpireAtTimestamp: null,
            commandHash: null,
            attemptCount: null
        }
    } as const;
    const computed = computeTopologyMutation(mutationInput);
    if (computed.outcome === 'loaded' || computed.outcome === 'retry') {
        throw new Error('Expected an accepted topology mutation fixture');
    }
    const entry = createReservedEntry();
    const accepted: AcceptedRtcTopologyWork = {
        decision: 'accepted',
        work: createGroupRevisionWork(group),
        group,
        computed,
        mutationInput,
        publication: null,
        inputFingerprint: `sha256:${'a'.repeat(64)}`,
        promotionRead: { group: group.group, policy: { status: 'absent' } },
        criterionPetition: null,
        planningObservation: null,
        rttReplanPromotion: null,
        reshape: 'allowed',
        reshapeGate: UNCHANGED_TOPOLOGY_RESHAPE_GATE
    };
    return {
        traceId: 'trace-compute-rtc-topology-work-write',
        accepted,
        entry,
        sourceWorkId: 'rtc-topology:group-1:work-1:0',
        derivedExpireAtEpochMs: entry.audit.expiryTs.epochMilliseconds,
        finishedRetentionMs: 3_600_000,
        reservationFinish: {
            key: entry.key,
            expectedAttempts: entry.dequeueAudit.attempts,
            status: EntityStatus.COMPLETED,
            completedAt: new Date('2026-01-02T03:05:00.000Z')
        },
        formationAutomationEnabled: false,
        serviceId: 'topology-service',
        publisherStreamId: undefined,
        storedReshapeGateRevision: null,
        storedInputFingerprint: null
    };
}

function createCandidateSnapshot(group: GroupSnapshot): RallarOverlayTopologySnapshot {
    return {
        sourceGroupStateCausalRevision: group.causalRevision,
        state: 'active',
        overlayId: toScopedOverlayId(group.group),
        groupRef: toCanonicalGroupRef(group.group),
        name: 'group-1',
        topology: 'star',
        activeSessionIds: ['session-1'],
        nextHopsBySessionId: { 'session-1': [] },
        degreeLimit: 5,
        version: 1,
        createdByClientId: 'session-1',
        createdAtEpochMs: 1,
        updatedAtEpochMs: 1
    };
}

function createReservedEntry(): ResourceEntry {
    const createdTs = Temporal.PlainDateTime.from('2026-01-02T03:04:05');
    return {
        key: {
            topicId: 'rtc-topology',
            resourceId: 'work-1',
            contextId: 'group-1'
        },
        resource: '{"work":1}',
        typeId: 'APP_OUTBOX',
        status: EntityStatus.RESERVED,
        audit: {
            date: createdTs.toPlainTime(),
            createdBy: 'topology-service',
            createdTs,
            expiryTs: Temporal.Instant.from('2026-01-02T04:04:05Z')
        },
        dequeueAudit: { attempts: 2 }
    };
}

function createCoalescedReturnEntry(
    departed: GroupSnapshot,
    returned: GroupSnapshot
): ResourceEntry {
    const common = {
        aggregateRef: returned.group,
        expireAtEpochMs: 10_000,
        timing: { window: { debounceMs: 500, maxWaitMs: 5_000 }, replanNotBeforeEpochMs: null, expectedMembersArrived: false, sessionDrainStarted: false },
        senderId: 'topology-service',
        origin: 'automatic',
        traceId: 'trace-compute-rtc-topology-work-write'
    } as const;
    const departure = computeCoalescedRtcTopologyGroupRevisionWork({
        ...common,
        groupSnapshot: departed,
        requestedAtEpochMs: 100,
        previousEntry: null
    });
    return computeCoalescedRtcTopologyGroupRevisionWork({
        ...common,
        groupSnapshot: returned,
        requestedAtEpochMs: 200,
        previousEntry: departure.entryWrite.entry
    }).entryWrite.entry;
}

function createGroupRevisionWork(group: GroupSnapshot): RtcTopologyGroupRevisionWork {
    return {
        kind: 'group-revision',
        overlayId: toScopedOverlayId(group.group),
        groupRef: toCanonicalGroupRef(group.group),
        sourceGroupStateCausalRevision: group.causalRevision,
        requestedAtEpochMs: 1,
        requestOptions: toCanonicalGroupTopologyConfigPatch({}),
        origin: 'automatic',
        publish: false
    };
}
