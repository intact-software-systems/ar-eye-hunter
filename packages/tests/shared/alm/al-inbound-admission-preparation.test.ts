import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_ACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodeALControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT, AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import {
    planALMessageHandling,
    type ALMessageHandlingPlan,
    type ALMessagePlanningObservations
} from '@shared/al-contracts/al-policy.ts';
import { createDefaultInMemoryALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { computeALInboundAdmission, computeALInboundBufferedRelease } from '@shared/alm/inbound/admission/compute-al-inbound-admission.ts';
import { validateALInboundCommitBundle } from '@shared/alm/inbound/admission/validate-al-inbound-commit-bundle.ts';
import type {
    ALInboundAdmissionRead,
    ALInboundAdmissionStore,
    ALInboundBufferedReleaseReadDto,
    ALInboundCommitBundle
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { toALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import { ALInboundMessageRuntime, type ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { computeALInboundPlanningObservations } from '@shared/alm/inbound/al-inbound-planner-snapshot.ts';
import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import {
    readALInboundEffectFacts,
    type ALInboundEffectFacts,
    type ALInboundEffectPreparationDependencies
} from '@shared/alm/inbound/prepare-al-inbound-commit-bundle.ts';
import { ALWAYS_OWNED_AL_DURABLE_WORK } from '@shared/alm/work/al-durable-work-ownership.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { DEFAULT_AL_SUPERSEDENCE_TRACK_TTL_MS } from '@shared/alm/ALStoreRetention.ts';
import { ALNewestLiveValues } from '@shared/alm/inbound/live-value/al-newest-live-values.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { restoreInboundWritesOnRetention, toInboundTestCompetingCommit } from './inbound-runtime-test-fixture.ts';

describe('inbound admission preparation boundary', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each(['msgId', 'senderId', 'dedup', 'ordering'] as const)('rejects a candidate with original observations from another %s scope', async (scope) => {
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const prepared = await readAdmission({ store: stores.admissionStore, message: createMessage(1) });
        const bundle = computeALInboundAdmission({
            ...prepared,
            canForward: false,
            recordedParentPresent: true,
            gapRenewalStretch: 1,
            retriedCopyNextHopPeerIds: []
        });
        const observations = {
            ...bundle.observations,
            ...(scope === 'msgId' ? { msgId: 'other-message' } : {}),
            ...(scope === 'senderId' ? { senderId: 'other-sender' } : {}),
            ...(scope === 'dedup' ? { dedup: undefined } : {}),
            ...(scope === 'ordering' ? { ordering: undefined } : {})
        };

        await expect(stores.admissionStore.commitBundle({ ...bundle, observations })).rejects.toThrow(TypeError);

        expect(await stores.admissionStore.commitBundle(bundle)).toBe('committed');
    });

    it.each([1, 2])('commits and emits controls for a long logical ID at sequence %i', async (seq) => {
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const controls: ALMessage[] = [];
        const runtime = new ALInboundMessageRuntime({
            ...createRuntimeDependencies(stores),
            sendControlMessages: async (messages) => {
                controls.push(...messages);
            },
            diagnostics: undefined
        });
        const original = createMessage(seq);
        const message = {
            ...original,
            id: { ...original.id, msgId: 'runtime-generated-message/'.repeat(12) },
            ordering: { orderingKey: 'runtime-ordering-stream/'.repeat(12), epoch: 7, seq }
        };
        try {
            expect(decodeALMessageValue(message).right).toBeDefined();
            const result = await runtime.admitIncomingMessage(message, {
                kind: 'ws-client',
                peerId: 'sender',
                authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' }
            });
            expect(result.left).toBeUndefined();
            await expect.poll(() => controls.map((control) => decodeALControlMessage(control).right!.type))
                .toEqual(expect.arrayContaining(seq === 1 ? ['ack'] : ['nack', 'repair']));
            const parsed = controls.map((control) => decodeALControlMessage(control).right!);
            for (const control of parsed) {
                expect(control.payload).toMatchObject(control.type === 'ack' ? { ackedMsgId: message.id.msgId } : { msgId: message.id.msgId });
            }
        }
        finally {
            await runtime.dispose();
        }
    });

    it('remembers an ordering track the default stores wrote for the hour its sender keeps the head', async () => {
        const clock = { nowMs: Date.now() };
        const startedAtMs = clock.nowMs;
        const stores = createDefaultInMemoryALInboundRuntimeStores({ nowMs: () => clock.nowMs });
        const prepared = await readAdmission({ store: stores.admissionStore, message: createMessage(1), nowMs: startedAtMs });
        const bundle = computeALInboundAdmission({
            ...prepared,
            canForward: false,
            recordedParentPresent: true,
            gapRenewalStretch: 1,
            retriedCopyNextHopPeerIds: []
        });
        expect(await stores.admissionStore.commitBundle(bundle)).toBe('committed');
        const readTrackAfter = async (elapsedMs: number) => {
            clock.nowMs = startedAtMs + elapsedMs;
            const next = await readAdmission({ store: stores.admissionStore, message: createMessage(2), nowMs: clock.nowMs });
            return next.read.orderingSnapshot;
        };

        expect(await readTrackAfter(5 * 60_000 + 1)).toMatchObject({ lastContiguousSeq: 1 });
        expect(await readTrackAfter(60 * 60_000 + 1)).toBeUndefined();
    });

    it('computes one repeatable final bundle from captured read, policy, and effect facts', async () => {
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const prepared = await readAdmission({ store: stores.admissionStore, message: createMessage(1) });
        vi.spyOn(Date, 'now').mockReturnValue(100);
        vi.spyOn(Temporal.Now, 'plainDateTimeISO').mockImplementation(() => {
            throw new Error('Admission computation must not read the clock');
        });

        const first = computeALInboundAdmission({
            ...prepared,
            canForward: false,
            recordedParentPresent: true,
            gapRenewalStretch: 1,
            retriedCopyNextHopPeerIds: []
        });
        vi.spyOn(Date, 'now').mockReturnValue(200);
        const second = computeALInboundAdmission({
            ...prepared,
            canForward: false,
            recordedParentPresent: true,
            gapRenewalStretch: 1,
            retriedCopyNextHopPeerIds: []
        });

        expect(second).toEqual(first);
        // The ACK alone: this multicast leaf owns no child, so it never asks its sender to retransmit (R-S2c-ii-9).
        expect(first.durableEffects.map((effect) => effect.payload.kind)).toEqual([
            'dispatch-local',
            'send-control'
        ]);
        expect(first.durableEffects.every((effect) => Number.isSafeInteger(effect.expireAtTimestamp))).toBe(true);
        // The ACK names the admitted message, so it carries that message's trace.
        expect(first.durableEffects.flatMap((effect) => effect.payload.kind === 'send-control' ? [effect.payload.msg.id.traceId] : []))
            .toEqual([prepared.read.msg.id.traceId]);
        expect(first.observations).toEqual(prepared.read.observations);
        expect(first.mutations.find((mutation) => mutation.kind === 'set-msg-owner')?.value).toEqual({
            msgId: prepared.read.msg.id.msgId,
            senderId: 'sender',
            source: { kind: 'ws-client', peerId: 'sender', authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
            supersedenceKey: null,
            deliveredLocally: true
        });
    });

    it('computes a repeatable final buffered-release bundle from captured values', async () => {
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const message = createMessage(1);
        const prepared = await readAdmission({ store: stores.admissionStore, message });
        const read = {
            kind: 'buffered-release' as const,
            orderingTrackTtlMs: prepared.read.orderingTrackTtlMs,
            namespace: prepared.read.namespace,
            nowMs: prepared.read.nowMs,
            source: prepared.read.source,
            observations: prepared.read.observations,
            snapshot: {
                trackKey: 'sender:chat',
                seq: 1,
                msg: message,
                plan: prepared.plan,
                carrier: 'ws' as const,
                copyCarriers: [{ carrier: 'ws' as const, ackToPeerId: message.id.senderId }],
                completesThrough: 1,
                ownerRetainUntilMs: prepared.read.nowMs + prepared.read.retention.msgOwnerTtlMs
            },
            supersedence: {},
            supersedenceTrackTtlMs: prepared.read.supersedenceTrackTtlMs,
            pendingAck: prepared.read.pendingAck,
            acks: prepared.read.acks,
            controlOwners: prepared.read.controlOwners,
            retention: prepared.read.retention,
            durability: prepared.read.durability
        };
        vi.spyOn(Date, 'now').mockReturnValue(100);
        vi.spyOn(Temporal.Now, 'plainDateTimeISO').mockImplementation(() => {
            throw new Error('Buffered computation must not read the clock');
        });

        const first = computeALInboundBufferedRelease({ read, plan: prepared.plan, facts: prepared.facts, orderingObserver: 'addressed' });
        vi.spyOn(Date, 'now').mockReturnValue(200);
        const second = computeALInboundBufferedRelease({ read, plan: prepared.plan, facts: prepared.facts, orderingObserver: 'addressed' });

        expect(second).toEqual(first);
        expect(first.durableEffects.every((effect) => Number.isSafeInteger(effect.expireAtTimestamp))).toBe(true);
    });

    it.each(
        [
            { durability: 'volatile', keptForMs: 10_000 + 30_000 },
            { durability: 'durable', keptForMs: 60 * 60_000 }
        ] as const
    )('keeps a buffered release owner row $keptForMs ms on the $durability pair', async ({ durability, keptForMs }) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: { topicId: 'chat', resourceId: 'buffered-owner', contextId: 'room' },
                groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
                typeId: 'chat.message.v1',
                resource: { text: 'buffered owner' },
                options: { seq: 1, ack: 'receiver', reliability: 'at-least-once', ttlMs: 10_000, qos: { durability: { algo: 'volatile' } } }
            }
        );
        const prepared = await readAdmission({ store: stores.admissionStore, message });

        const release = computeALInboundBufferedRelease({
            orderingObserver: 'addressed',
            read: toBufferedReleaseRead(prepared, message, durability),
            plan: prepared.plan,
            facts: prepared.facts
        });

        expect(release.mutations.find((mutation) => mutation.kind === 'set-msg-owner')?.expireAtTimestamp)
            .toBe(1_800_000_000_000 + keptForMs);
    });

    it.each(
        [
            { algo: 'fresh-until', callerTtlMs: undefined },
            { algo: 'fresh-until', callerTtlMs: 500 },
            { algo: 'fresh-until', callerTtlMs: 2_000 },
            { algo: 'expires-at', callerTtlMs: undefined },
            { algo: 'expires-at', callerTtlMs: 500 },
            { algo: 'expires-at', callerTtlMs: 2_000 }
        ] as const
    )('carries the admitted $algo deadline into every message when caller TTL is $callerTtlMs', async ({ algo, callerTtlMs }) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const admittedAtMs = 1_800_000_000_000;
        vi.setSystemTime(admittedAtMs);
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const message: ALMessage = Object.freeze({
            ...createMessage(1),
            constraints: Object.freeze({
                ttlHops: 5,
                ...(callerTtlMs === undefined ? {} : { expiresAtMs: admittedAtMs + callerTtlMs })
            })
        });
        const original = JSON.stringify(message);
        const prepared = await readAdmission({ store: stores.admissionStore, message });
        const plan: ALMessageHandlingPlan = {
            ...prepared.plan,
            effective: {
                ...prepared.plan.effective,
                expiry: {
                    algo,
                    opts: algo === 'fresh-until' ? { maxStalenessMs: 1_000 } : { expiresAtMs: admittedAtMs + 1_000 }
                }
            },
            forwarding: { ...prepared.plan.forwarding, enabled: true, nextHopPeerIds: ['peer-b'] }
        };
        const deadline = admittedAtMs + Math.min(callerTtlMs ?? 1_000, 1_000);
        const bundle = computeALInboundAdmission({
            ...prepared,
            plan,
            canForward: true,
            recordedParentPresent: true,
            gapRenewalStretch: 1,
            retriedCopyNextHopPeerIds: []
        });
        const dispatch = bundle.durableEffects.find((effect) => effect.payload.kind === 'dispatch-local');
        const forward = bundle.durableEffects.find((effect) => effect.payload.kind === 'forward-message');
        const buffered = bundle.mutations.find((mutation) => mutation.kind === 'set-buffered');
        const canonical = bundle.mutations.find((mutation) => mutation.kind === 'set-inbound-message');
        if (
            dispatch?.payload.kind !== 'dispatch-local' || forward?.payload.kind !== 'forward-message' || !buffered ||
            canonical?.kind !== 'set-inbound-message'
        ) {
            throw new Error('This admitted message must own dispatch, forwarding and ordered replay');
        }
        // Every effect names the one retained copy instead of carrying its own envelope.
        for (const reference of [dispatch.payload.message, forward.payload.message]) {
            expect(reference).toEqual({ senderId: message.id.senderId, msgId: message.id.msgId });
        }
        for (const admitted of [canonical.value.msg, buffered.snapshot.msg]) {
            expect(admitted).toEqual({ ...message, constraints: { ttlHops: 5, expiresAtMs: deadline } });
        }
        // A session keeps the copy's delivery row a claim's lease past the deadline, as AppInbox keeps a row past its
        // claim.
        expect(dispatch.deliverableUntilMs).toBe(deadline);
        expect(dispatch.expireAtTimestamp).toBe(deadline + AL_INBOUND_WORK_LEASE_MS);
        expect(forward.expireAtTimestamp).toBe(deadline);
        expect(await stores.admissionStore.commitBundle(bundle)).toBe('committed');
        expect(JSON.stringify(message)).toBe(original);

        vi.setSystemTime(admittedAtMs + 100);
        const read = await stores.admissionStore.readBufferedRelease({
            trackKey: buffered.snapshot.trackKey,
            seq: buffered.snapshot.seq,
            nowMs: Date.now()
        });
        if (!read) {
            throw new Error('The admitted message must survive for ordered replay');
        }
        // Removing the old topic expiry policy must not renew the admitted message.
        const replayPlan = planIncomingMessage(read.snapshot.msg, read.source, { nowMs: Date.now() });
        const replay = computeALInboundBufferedRelease({
            orderingObserver: 'addressed',
            read,
            plan: replayPlan,
            facts: readALInboundEffectFacts(Date.now(), createPreparationDependencies(), () => AL_GAP_NACK_RELAY_HOP_LIMIT)
        });
        expect(replay.localDelivery?.message).toEqual({ senderId: message.id.senderId, msgId: message.id.msgId });
        const replayed = replay.mutations.find((mutation) => mutation.kind === 'set-inbound-message');
        expect(replayed?.kind === 'set-inbound-message' ? replayed.value.msg.constraints?.expiresAtMs : undefined)
            .toBe(deadline);
    });

    it('uses the buffered message deadline for release work created by a later predecessor', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const admittedAtMs = 1_800_000_000_000;
        vi.setSystemTime(admittedAtMs);
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const message = { ...createMessage(2), constraints: { expiresAtMs: admittedAtMs + 1_000 } };
        const waiting = await readAdmission({ store: stores.admissionStore, message });
        expect(
            await stores.admissionStore.commitBundle(
                computeALInboundAdmission({
                    ...waiting,
                    canForward: false,
                    recordedParentPresent: true,
                    gapRenewalStretch: 1,
                    retriedCopyNextHopPeerIds: []
                })
            )
        )
            .toBe('committed');

        vi.setSystemTime(admittedAtMs + 500);
        const predecessor = await readAdmission({ store: stores.admissionStore, message: createMessage(1) });
        const bundle = computeALInboundAdmission({
            ...predecessor,
            canForward: false,
            recordedParentPresent: true,
            gapRenewalStretch: 1,
            retriedCopyNextHopPeerIds: []
        });
        const release = bundle.durableEffects.find((effect) => effect.payload.kind === 'release-buffered');

        expect(release).toBeDefined();
        expect(release?.deliverableUntilMs).toBe(admittedAtMs + 1_000);
        expect(release?.expireAtTimestamp).toBe(admittedAtMs + 1_000 + AL_INBOUND_WORK_LEASE_MS);
    });

    it('rejects a deadline-expanded envelope before it can poison buffered admission', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const message = toMessageWithEnvelopeSize(createMessage(2), AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes);
        expect(decodeALMessageValue(message).right).toBeDefined();
        const prepared = await readAdmission({ store: stores.admissionStore, message });
        const plan = withFreshnessPolicy(prepared.plan);
        const candidate = computeALInboundAdmission({
            ...prepared,
            plan,
            canForward: false,
            recordedParentPresent: true,
            gapRenewalStretch: 1,
            retriedCopyNextHopPeerIds: []
        });
        expect(validateALInboundCommitBundle(candidate, prepared.read.namespace, 'witnessed').left?.code).toBe('oversized');

        const runtime = new ALInboundMessageRuntime({
            ...createRuntimeDependencies(stores),
            planIncomingMessage: (message, source, observations) => withFreshnessPolicy(planIncomingMessage(message, source, observations)),
            diagnostics: undefined
        });
        try {
            const result = await runtime.admitIncomingMessage(message, {
                kind: 'ws-client',
                peerId: 'sender',
                authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' }
            });
            expect(result.left?.code).toBe('oversized');
            const untouched = await readAdmission({ store: stores.admissionStore, message });
            expect(untouched.read.observations.messageOwner).toBeUndefined();
            expect(untouched.read.bufferedSnapshots).toEqual([]);
            expect(await stores.workQueue.getAllKeys()).toEqual([]);
        }
        finally {
            await runtime.dispose();
        }
    });

    it('counts the deadline-bearing message before deciding whether an ordered buffer has room', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        let freshnessEnabled = false;
        const runtime = new ALInboundMessageRuntime({
            ...createRuntimeDependencies(stores),
            planIncomingMessage: (message, source, observations) => {
                const plan = planIncomingMessage(message, source, observations);
                return freshnessEnabled ? withFreshnessPolicy(plan) : plan;
            },
            diagnostics: undefined
        });
        try {
            for (let seq = 2; seq <= 9; seq++) {
                const message = toMessageWithEnvelopeSize(createMessage(seq), 130_000);
                expect(
                    (await runtime.admitIncomingMessage(message, {
                        kind: 'ws-client',
                        peerId: 'sender',
                        authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' }
                    })).right?.kind
                )
                    .toBe('admitted');
            }
            const message = toMessageWithEnvelopeSize(createMessage(10), AL_MESSAGE_RESOURCE_LIMITS.bufferedBytes - 8 * 130_000);
            const prepared = await readAdmission({ store: stores.admissionStore, message });
            const candidate = computeALInboundAdmission({
                ...prepared,
                plan: withFreshnessPolicy(prepared.plan),
                canForward: false,
                recordedParentPresent: true,
                gapRenewalStretch: 1,
                retriedCopyNextHopPeerIds: []
            });
            expect(validateALInboundCommitBundle(candidate, prepared.read.namespace, 'witnessed').left?.code).toBe('oversized');

            freshnessEnabled = true;
            const result = await runtime.admitIncomingMessage(message, {
                kind: 'ws-client',
                peerId: 'sender',
                authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' }
            });
            expect(result.right?.kind).toBe('resync-required');
            const remaining = await readAdmission({ store: stores.admissionStore, message });
            expect(remaining.read.observations.messageOwner).toBeUndefined();
            expect(remaining.read.bufferedSnapshots).toHaveLength(8);
            expect(remaining.read.bufferedSnapshots.reduce((bytes, snapshot) => bytes + new TextEncoder().encode(JSON.stringify(snapshot.msg)).length, 0))
                .toBe(8 * 130_000);
        }
        finally {
            await runtime.dispose();
        }
    });

    it('retains authenticated source and frozen audience for the full owned-work lifetime', async () => {
        vi.useFakeTimers();
        const admittedAtMs = 1_800_000_000_000;
        vi.setSystemTime(admittedAtMs);
        const stores = createDefaultInMemoryALInboundRuntimeStores({
            retention: {
                msgOwnerTtlMs: 10,
                durableEffectTtlMs: 10_000,
                bufferedMessageTtlMs: 20_000
            }
        });
        const message = createMessage(2);
        const source = {
            kind: 'ws-client' as const,
            peerId: 'sender',
            authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
            groupRecipientPeerIds: ['receiver', 'peer-b']
        };
        const prepared = await readAdmission({ store: stores.admissionStore, message, source, nowMs: admittedAtMs });
        const bundle = computeALInboundAdmission({
            ...prepared,
            canForward: false,
            recordedParentPresent: true,
            gapRenewalStretch: 1,
            retriedCopyNextHopPeerIds: []
        });
        const ownerMutation = bundle.mutations.find((mutation) => mutation.kind === 'set-msg-owner');
        if (!ownerMutation) {
            throw new Error('Admission must compute the message provenance before writing');
        }
        Object.freeze(source.groupRecipientPeerIds);
        Object.freeze(ownerMutation.value.source);
        Object.freeze(ownerMutation.value);
        Object.freeze(ownerMutation);
        expect(await stores.admissionStore.commitBundle(bundle)).toBe('committed');
        const ownedWorkExpiry = Math.max(...bundle.durableEffects.map((effect) => effect.expireAtTimestamp));
        expect(ownerMutation?.expireAtTimestamp).toBeGreaterThanOrEqual(ownedWorkExpiry);

        vi.setSystemTime(admittedAtMs + 1_000);
        const retained = await stores.admissionStore.readDeliverySurface(
            toALInboundMessageReference(message),
            admittedAtMs + 1_000
        );
        expect(retained).toMatchObject({ source, supersedenceKey: null });
    });

    it('retains a conflicted candidate and admits it through one fresh QueueBox attempt', async () => {
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const candidates: ALInboundCommitBundle[] = [];
        const statuses: ('committed' | 'conflict' | 'expired')[] = [];
        const commitBundle = stores.admissionStore.commitBundle.bind(stores.admissionStore);
        let injectConflict = true;
        // Until the arrival is retained, every attempt's write is lost: the first to a real competing commit, every
        // later one without a write, so the arrival is retained however often it looks again.
        let arrivalWritesLost = true;
        let arrivalCandidates = 0;
        restoreInboundWritesOnRetention(stores, () => {
            arrivalCandidates = candidates.length;
            arrivalWritesLost = false;
        });
        vi.spyOn(stores.admissionStore, 'commitBundle').mockImplementation(async (bundle) => {
            const admissionCandidate = bundle.durableEffects.some((effect) => effect.payload.kind === 'send-control');
            if (admissionCandidate) {
                candidates.push(bundle);
            }
            if (admissionCandidate && arrivalWritesLost && !injectConflict) {
                statuses.push('conflict');
                return 'conflict';
            }
            if (admissionCandidate && injectConflict) {
                injectConflict = false;
                await commitBundle(toInboundTestCompetingCommit(bundle));
            }
            const status = await commitBundle(bundle);
            if (admissionCandidate) {
                statuses.push(status);
            }
            return status;
        });
        const controls: ALMessage[] = [];
        const runtime = new ALInboundMessageRuntime({
            ...createRuntimeDependencies(stores),
            sendControlMessages: async (messages) => {
                controls.push(...messages);
            },
            diagnostics: undefined
        });
        try {
            const first = await runtime.admitIncomingMessage(createMessage(1), {
                kind: 'ws-client',
                peerId: 'sender',
                authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' }
            });
            expect(first.right).toEqual({ kind: 'pending-admission' });
            expect(controls).toEqual([]);

            await expect.poll(() => controls.length).toBeGreaterThan(0);
            // Each of the arrival's attempts lost; the one fresh QueueBox attempt committed one more candidate.
            expect(statuses).toEqual([...Array.from({ length: arrivalCandidates }, () => 'conflict'), 'committed']);
            expect(candidates).toHaveLength(arrivalCandidates + 1);
            const toSentControls = (candidate: ALInboundCommitBundle) =>
                candidate.durableEffects.flatMap((effect) => effect.payload.kind === 'send-control' ? [effect.payload.msg] : []);
            expect(controls).toEqual(toSentControls(candidates[arrivalCandidates]!));
            // The lost first candidate's controls are never sent: the committed attempt prepared its own.
            expect(controls).not.toEqual(toSentControls(candidates[0]!));
        }
        finally {
            await runtime.dispose();
        }
    });

    it('retries the same durable control envelope through QueueBox after a transport failure', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const controls: ALMessage[] = [];
        let sendCalls = 0;
        const runtime = new ALInboundMessageRuntime({
            ...createRuntimeDependencies(stores),
            sendControlMessages: async (messages) => {
                controls.push(...messages);
                sendCalls += 1;
                if (sendCalls === 1) {
                    throw new Error('Temporary control transport failure');
                }
            },
            diagnostics: undefined
        });
        try {
            await runtime.admitIncomingMessage(createMessage(1), {
                kind: 'ws-client',
                peerId: 'sender',
                authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' }
            });
            await expect.poll(() => controls.some((message) => message.payload.typeId === AL_CONTROL_ACK_TYPE_ID)).toBe(true);
            const firstAck = controls.find((message) => message.payload.typeId === AL_CONTROL_ACK_TYPE_ID);
            vi.setSystemTime(Date.now() + 10_000);
            await expect.poll(() => controls.filter((message) => message.payload.typeId === AL_CONTROL_ACK_TYPE_ID))
                .toEqual([firstAck, firstAck]);
        }
        finally {
            await runtime.dispose();
        }
    });

    it('materializes controls through the strict canonical decoder', async () => {
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const prepared = await readAdmission({ store: stores.admissionStore, message: createMessage(1) });
        const bundle = computeALInboundAdmission({
            ...prepared,
            canForward: false,
            recordedParentPresent: true,
            gapRenewalStretch: 1,
            retriedCopyNextHopPeerIds: []
        });
        const controls = bundle.durableEffects.flatMap((effect) => effect.payload.kind === 'send-control' ? [decodeALControlMessage(effect.payload.msg)] : []);

        expect(controls.length).toBeGreaterThan(0);
        expect(controls.every((control) => control.right !== undefined)).toBe(true);
    });
});

interface PreparedAdmission {
    readonly read: ALInboundAdmissionRead;
    readonly plan: ALMessageHandlingPlan;
    readonly facts: ALInboundEffectFacts;
}

function withFreshnessPolicy(plan: ALMessageHandlingPlan): ALMessageHandlingPlan {
    return {
        ...plan,
        effective: { ...plan.effective, expiry: { algo: 'fresh-until', opts: { maxStalenessMs: 1_000 } } }
    };
}

function toMessageWithEnvelopeSize(message: ALMessage, bytes: number): ALMessage {
    const empty = { ...message, id: { ...message.id, sessionId: '' } };
    return {
        ...empty,
        id: { ...empty.id, sessionId: 'x'.repeat(bytes - new TextEncoder().encode(JSON.stringify(empty)).length) }
    };
}

interface AdmissionReadInput {
    readonly store: ALInboundAdmissionStore;
    readonly message: ALMessage;
    readonly source?: ALInboundMessageRuntime.Source;
    readonly nowMs?: number;
}

async function readAdmission(input: AdmissionReadInput): Promise<PreparedAdmission> {
    const {
        store,
        message,
        source = { kind: 'ws-client', peerId: 'sender', authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
        nowMs = Date.now()
    } = input;
    const prePlan = planIncomingMessage(message, source, { nowMs });
    const read = await store.readIncomingMessage({ selfPeerId: 'receiver', orderingObserver: 'addressed', msg: message, source, nowMs, prePlan });
    const plan = planIncomingMessage(message, source, computeALInboundPlanningObservations(read));
    return {
        read,
        plan,
        facts: readALInboundEffectFacts(nowMs, createPreparationDependencies(), () => AL_GAP_NACK_RELAY_HOP_LIMIT)
    };
}

function createPreparationDependencies(): ALInboundEffectPreparationDependencies {
    return {
        newControlId: crypto.randomUUID.bind(crypto),
        selfPeerId: 'receiver',
        createInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
    };
}

function createRuntimeDependencies(stores: ALInboundRuntimeStores): ALInboundMessageRuntime.Dependencies {
    return {
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        onOrderingSkip: () => {},
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: { kind: 'carrier-authenticated' },
        admissionStore: stores.admissionStore,
        workQueue: stores.workQueue,
        storageHealth: undefined,
        createStorageRecovery: undefined,
        volatileStores: undefined,
        newestLiveValues: new ALNewestLiveValues(DEFAULT_AL_SUPERSEDENCE_TRACK_TTL_MS),
        carrier: 'ws',
        orderingObserver: 'addressed',
        planIncomingMessage,
        dispatchInboxEntry: async () => {},
        sendControlMessages: async () => {},
        effectPreparation: createPreparationDependencies(),
        effectWorkerId: 'test-worker',
        clock: { nowMs: () => Date.now() },
        workClock: { nowMs: () => Date.now() },
        random: () => 0.5,
        queueEngine: new InboxOutboxEngine(),
        ownsQueueEngine: true,
        durableWorkOwnership: ALWAYS_OWNED_AL_DURABLE_WORK,
        diagnostics: undefined
    };
}

function createMessage(seq: number): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: `message-${seq}`, contextId: 'room' },
            groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
            typeId: 'chat.message.v1',
            resource: { text: `message ${seq}` },
            options: { seq, ack: 'receiver', reliability: 'at-least-once', qos: { durability: { algo: 'volatile' } } }
        }
    );
}

function planIncomingMessage(
    message: ALMessage,
    source: ALInboundMessageRuntime.Source,
    observations: ALMessagePlanningObservations
): ALMessageHandlingPlan {
    return planALMessageHandling(message, {
        selfPeerId: 'receiver',
        fromPeerId: source.kind === 'trusted-server' ? undefined : source.peerId,
        connectedPeerIds: ['sender'],
        groupMemberPeerIds: ['sender', 'receiver'],
        overlayNeighborPeerIds: [],
        ...observations
    });
}

function toBufferedReleaseRead(
    prepared: PreparedAdmission,
    message: ALMessage,
    durability: 'volatile' | 'durable'
): ALInboundBufferedReleaseReadDto {
    return {
        kind: 'buffered-release',
        orderingTrackTtlMs: prepared.read.orderingTrackTtlMs,
        namespace: prepared.read.namespace,
        nowMs: prepared.read.nowMs,
        source: prepared.read.source,
        observations: prepared.read.observations,
        snapshot: {
            trackKey: 'sender:chat',
            seq: 1,
            msg: message,
            plan: prepared.plan,
            carrier: 'ws',
            copyCarriers: [{ carrier: 'ws', ackToPeerId: message.id.senderId }],
            completesThrough: 1,
            ownerRetainUntilMs: prepared.read.nowMs + prepared.read.retention.msgOwnerTtlMs
        },
        supersedence: {},
        supersedenceTrackTtlMs: prepared.read.supersedenceTrackTtlMs,
        pendingAck: prepared.read.pendingAck,
        controlOwners: prepared.read.controlOwners,
        retention: prepared.read.retention,
        durability
    };
}
