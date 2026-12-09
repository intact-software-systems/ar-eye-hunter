import { describe, expect, it } from 'vitest';

import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import {
    newALAckControlMessage,
    newALNackControlMessage,
    newALServerControlMessage
} from '@shared/al-contracts/al-control.ts';
import { normalizeALQosPolicy, type ALQosNormalizationInput } from '@shared/al-contracts/al-policy.ts';
import { createVolatileALOutboundMemory, createVolatileALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundDispatchPlan } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';
import {
    AL_VOLATILE_SESSION_LIMITS,
    AL_VOLATILE_SESSION_MAX_ADMISSIONS,
    AL_VOLATILE_SESSION_MAX_AGE_MS,
    AL_VOLATILE_SESSION_OWN_SHARE,
    ALVolatileSessionBudget
} from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';

import {
    createDefaultOutboundTestRuntime,
    createOutboundMessage
} from '../outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../outbound-test-payload.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../../al-control-test-payloads.ts';

const DURABLE_TYPE_ID = 'chat.durable.v1';

/**
 * Volatile unless the message's type says durable, with one prepared send and the envelope every browser
 * planner states: `toALOutboundMessage` over the normalized policy, which gives a message without a deadline
 * the default lifetime.
 */
function planByTypeId(
    msg: ALMessage,
    normalization: ALQosNormalizationInput = {}
): ALOutboundDispatchPlan<OutboundTestPayload> {
    return {
        msg: toALOutboundMessage(msg, normalizeALQosPolicy(msg, normalization).effective),
        dropReasonCode: undefined,
        lane: msg.payload.typeId === DURABLE_TYPE_ID ? 'durable' : 'volatile',
        preparedMessages: [{ kind: 'send' }]
    };
}

function createBudgetedRuntime(
    budget: ALVolatileSessionBudget,
    carrier: ALDeliveryCarrier = 'ws',
    planOutgoingMessage: (msg: ALMessage) => ALOutboundDispatchPlan<OutboundTestPayload> = planByTypeId
) {
    return createDefaultOutboundTestRuntime({
        carrier,
        volatileStores: createVolatileALOutboundRuntimeStores({
            decodePrepared: decodeOutboundTestPayload
        }, createVolatileALOutboundMemory({}, budget)),
        planOutgoingMessage,
        sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
    });
}

function createDefaultBudget(): ALVolatileSessionBudget {
    return new ALVolatileSessionBudget(AL_VOLATILE_SESSION_LIMITS);
}

/** Arrivals that hold the whole count limit, as a room flooding this session does. */
function recordArrivalsAtTheLimit(budget: ALVolatileSessionBudget): void {
    const nowMs = Date.now();
    for (let index = 0; index < AL_VOLATILE_SESSION_MAX_ADMISSIONS; index += 1) {
        budget.record({
            msgId: `received-${index}`,
            bytes: 1,
            deadlineAtMs: nowMs + 60_000,
            nowMs,
            trackKey: undefined
        });
    }
}

/** A budget of one, filled by one volatile data admission of the runtime under test. */
async function createFullRuntime() {
    const budget = new ALVolatileSessionBudget({ ...AL_VOLATILE_SESSION_LIMITS, maxAdmissions: 1 });
    const runtime = createBudgetedRuntime(budget);
    expect((await runtime.enqueueIfAbsent(createOutboundMessage('fills-the-bound'))).verdict.kind)
        .toBe('admitted');
    return { budget, runtime };
}

describe('the session volatile bound at the outbound admission (D74, D78)', () => {
    it('admits its own share of volatile sends while arrivals hold the count limit, and refuses the next with capacity (D189)', async () => {
        const budget = createDefaultBudget();
        recordArrivalsAtTheLimit(budget);
        const runtime = createBudgetedRuntime(budget);
        const ownShare = AL_VOLATILE_SESSION_MAX_ADMISSIONS * AL_VOLATILE_SESSION_OWN_SHARE;

        const admitted = await runtime.enqueueAllIfAbsent(
            Array.from({ length: ownShare }, (_, index) => createOutboundMessage(`volatile-${index + 1}`)),
            null
        );
        const refused = await runtime.enqueueIfAbsent(createOutboundMessage('volatile-past-the-share'));

        expect(admitted.filter(({ verdict }) => verdict.kind === 'admitted')).toHaveLength(ownShare);
        expect(refused.verdict).toMatchObject({ kind: 'refused', reason: 'capacity', limit: 'admissions' });
        expect(refused.reason).toContain(`its own sends hold ${ownShare} admissions`);
        expect(refused.entries).toEqual([]);
        expect(budget.readReport(Date.now())).toMatchObject({
            usage: { admissions: AL_VOLATILE_SESSION_MAX_ADMISSIONS + ownShare },
            own: { admissions: ownShare },
            inbound: { admissions: AL_VOLATILE_SESSION_MAX_ADMISSIONS }
        });
    });

    it('counts each member of a group this session sends, in order', async () => {
        const budget = new ALVolatileSessionBudget({ ...AL_VOLATILE_SESSION_LIMITS, maxAdmissions: 2 });
        const runtime = createBudgetedRuntime(budget);

        const results = await runtime.enqueueAllIfAbsent([
            createOutboundMessage('group-1'),
            createOutboundMessage('group-2'),
            createOutboundMessage('group-3')
        ], null);

        expect(results.map(({ verdict }) => verdict.kind)).toEqual([
            'admitted',
            'admitted',
            'refused'
        ]);
        expect(results[2]?.verdict).toMatchObject({ kind: 'refused', reason: 'capacity' });
    });

    it('counts a msgId once when a second carrier re-admits it, as the WS leg of a fallback does', async () => {
        const budget = new ALVolatileSessionBudget({ ...AL_VOLATILE_SESSION_LIMITS, maxAdmissions: 1 });
        const rtc = createBudgetedRuntime(budget, 'rtc');
        const ws = createBudgetedRuntime(budget, 'ws');
        const message = createOutboundMessage('handed-over');

        expect((await rtc.enqueueIfAbsent(message)).verdict.kind).toBe('admitted');
        expect((await ws.enqueueIfAbsent(message)).verdict.kind).toBe('admitted');
        expect(budget.readReport(Date.now()).usage.admissions).toBe(1);
    });

    it('never counts an ACK batch, even one that carries a deadline', async () => {
        const { budget, runtime } = await createFullRuntime();
        const ack = newALAckControlMessage(
            { v: 4, msgId: 'ack-at-the-bound', senderId: 'self', ts: Date.now(), traceId: 'trace-al-outbound-volatile-budget' },
            toTestALAckPayload({
                ackedMsgId: 'received-message',
                fromPeerId: 'self',
                toPeerId: 'peer-1',
                originPeerId: 'peer-1',
                logicalRecipientPeerId: 'self',
                carrier: 'ws',
                status: 'delivered',
                observedAtEpochMs: Date.now()
            })
        );
        // A deadline, so only the control rule can exempt it.
        const [acked] = await runtime.enqueueAllIfAbsent([{
            ...ack,
            constraints: { expiresAtMs: Date.now() + 30_000 }
        }], null);

        expect(acked?.verdict.kind).toBe('admitted');
        expect(budget.readReport(Date.now()).usage.admissions).toBe(1);
    });

    it.each([
        [
            'a NACK',
            newALNackControlMessage(
                { v: 4, msgId: 'nack-at-the-bound', senderId: 'self', ts: Date.now(), traceId: 'trace-al-outbound-volatile-budget' },
                toTestALNackPayload({
                    fromPeerId: 'self',
                    logicalRecipientPeerId: 'self',
                    toPeerId: 'peer-1',
                    msgId: 'received-message',
                    reason: 'gap',
                    orderingKey: 'track',
                    expectedSeq: 1,
                    missingRanges: [{ from: 1, to: 1 }],
                    observedAtEpochMs: Date.now()
                })
            )
        ],
        [
            'a receipt',
            newALServerControlMessage({ v: 4, msgId: 'receipt-at-the-bound', senderId: 'self', ts: Date.now(), traceId: 'trace-al-outbound-volatile-budget' }, {
                type: 'receipt',
                payload: {
                    msgId: 'received-message',
                    originPeerId: 'peer-1',
                    expectedRecipientPeerIds: ['self'],
                    confirmedRecipientPeerIds: ['self'],
                    outsideAudienceRecipientPeerIds: [],
                    snapshotVersion: 1,
                    phase: 'complete',
                    observedAtEpochMs: Date.now()
                }
            })
        ]
    ])('never counts %s this session sends at a full bound, even one that carries a deadline', async (_, control) => {
        const { budget, runtime } = await createFullRuntime();

        const [sent] = await runtime.enqueueAllIfAbsent([{
            ...control,
            constraints: { expiresAtMs: Date.now() + 30_000 }
        }], null);

        expect(sent?.verdict.kind).toBe('admitted');
        expect(budget.readReport(Date.now()).usage.admissions).toBe(1);
    });

    it('never counts a relay forward, whose admission carries its plan', async () => {
        const { budget, runtime } = await createFullRuntime();
        const forward = createOutboundMessage('relayed');

        expect((await runtime.enqueueIfAbsent(forward, planByTypeId(forward))).verdict)
            .toMatchObject({ kind: 'admitted', durable: false });
        expect(budget.readReport(Date.now()).usage.admissions).toBe(1);
    });

    it('never counts a durable send', async () => {
        const { budget, runtime } = await createFullRuntime();
        const durable = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: { topicId: 'chat', resourceId: 'durable', contextId: 'conversation-1' },
                toPeerId: 'peer-1',
                typeId: DURABLE_TYPE_ID,
                resource: { text: 'durable' },
                options: { ttlMs: 30_000 }
            }
        );

        expect((await runtime.enqueueIfAbsent(durable)).verdict).toMatchObject({
            kind: 'admitted',
            durable: true
        });
        expect(budget.readReport(Date.now()).usage.admissions).toBe(1);
    });

    it('never counts a volatile message without a deadline, as an RTC signal is sent', async () => {
        const { budget, runtime } = await createFullRuntime();
        const signal = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: { topicId: 'rtc-signaling', resourceId: 'offer', contextId: 'peer-1' },
                toPeerId: 'peer-1',
                typeId: 'rtc-signaling',
                resource: { kind: 'offer' }
            }
        );

        expect((await runtime.enqueueIfAbsent(signal)).verdict).toMatchObject({
            kind: 'admitted',
            durable: false
        });
        expect(budget.readReport(Date.now()).usage.admissions).toBe(1);
    });

    it('releases a counted send at its planned deadline, which the effective QoS expiry may bring forward', async () => {
        const budget = createDefaultBudget();
        const runtime = createBudgetedRuntime(
            budget,
            'ws',
            (msg) => planByTypeId(msg, { defaults: { expiry: { algo: 'fresh-until', opts: { maxStalenessMs: 5_000 } } } })
        );
        const message = createOutboundMessage('fresh-for-five-seconds');

        expect((await runtime.enqueueIfAbsent(message)).verdict.kind).toBe('admitted');

        expect(budget.readReport(message.id.ts + 4_999).usage.admissions).toBe(1);
        expect(budget.readReport(message.id.ts + 5_000).usage.admissions).toBe(0);
    });

    it('never counts a retransmission, which carries its own plan', async () => {
        const budget = new ALVolatileSessionBudget({ ...AL_VOLATILE_SESSION_LIMITS, maxAdmissions: 1 });
        const runtime = createBudgetedRuntime(budget);
        const relayed = createOutboundMessage('relayed-then-retried');
        expect((await runtime.enqueueIfAbsent(relayed, planByTypeId(relayed))).verdict.kind).toBe('admitted');
        budget.record({ msgId: 'received', bytes: 1, deadlineAtMs: Date.now() + 10_000, nowMs: Date.now(), trackKey: undefined });

        const retried = await runtime.retransmitAdmittedMessage({
            msg: relayed,
            plan: planByTypeId(relayed),
            attemptIdentity: 'retry-1'
        });

        expect(retried.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(budget.readReport(Date.now()).usage.admissions).toBe(1);
    });

    it('refuses a volatile send whose deadline lies past the age bound with the limit age, and counts nothing', async () => {
        const budget = createDefaultBudget();
        const runtime = createBudgetedRuntime(budget);

        const refused = await runtime.enqueueIfAbsent(
            createOutboundMessage('too-far-ahead', { ttlMs: AL_VOLATILE_SESSION_MAX_AGE_MS + 1_000 })
        );
        const admitted = await runtime.enqueueIfAbsent(
            createOutboundMessage('inside-the-age-bound', { ttlMs: AL_VOLATILE_SESSION_MAX_AGE_MS - 1_000 })
        );

        expect(refused.verdict).toEqual({
            kind: 'refused',
            reason: 'capacity',
            limit: 'age',
            detail: expect.stringContaining('(age)')
        });
        expect(refused.entries).toEqual([]);
        expect(admitted.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(budget.readReport(Date.now()).usage.admissions).toBe(1);
    });

    it('refuses for capacity an RTC send whose plan states the recipients its copy serves', async () => {
        const budget = new ALVolatileSessionBudget({ ...AL_VOLATILE_SESSION_LIMITS, maxBytes: 1 });
        const runtime = createBudgetedRuntime(budget, 'rtc', (msg) => ({
            ...planByTypeId(msg),
            servedRecipientPeerIds: [['peer-1']]
        }));

        const refused = await runtime.enqueueIfAbsent(createOutboundMessage('past-the-byte-bound'));

        expect(refused.verdict).toMatchObject({ kind: 'refused', reason: 'capacity', limit: 'bytes' });
    });

    it('refuses the ordered send that opens a track past the track bound with the limit tracks', async () => {
        const budget = new ALVolatileSessionBudget({ ...AL_VOLATILE_SESSION_LIMITS, maxTracks: 1 });
        const runtime = createBudgetedRuntime(budget);
        const toOrdered = (resourceId: string, orderingKey: string, seq: number): ALMessage => ({
            ...createOutboundMessage(resourceId),
            ordering: { orderingKey, seq }
        });

        const first = await runtime.enqueueIfAbsent(toOrdered('moves-1', 'moves', 1));
        const opening = await runtime.enqueueIfAbsent(toOrdered('chat-1', 'chat', 1));
        const following = await runtime.enqueueIfAbsent(toOrdered('moves-2', 'moves', 2));
        const unordered = await runtime.enqueueIfAbsent(createOutboundMessage('unordered'));

        expect(first.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(opening.verdict).toMatchObject({ kind: 'refused', reason: 'capacity', limit: 'tracks' });
        expect(following.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(unordered.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(budget.readReport(Date.now()).usage).toMatchObject({ admissions: 3, tracks: 1 });
    });
});
