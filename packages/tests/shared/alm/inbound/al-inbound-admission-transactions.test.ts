import '../../../setup-browser-indexeddb.ts';

import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { createTestALInboundControlAdmission } from '@shared-test/shared/create-test-al-inbound-work-port.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { toALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import type { ALInboundMessageAdmission } from '@shared/alm/inbound/al-inbound-message-admission.ts';
import type { ALInboundMessageRuntime, ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundPendingAdmission } from '@shared/alm/inbound/al-inbound-pending-admission.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    createInboundTestDispatch,
    readInboundTestDispatchEffect
} from '../create-inbound-test-dispatch.ts';
import {
    createInboundTestAdmission,
    createInboundTestBackendStores,
    createInboundTestMessage,
    createInboundTestStores,
    INBOUND_TEST_HELD_CLAIM,
    INBOUND_TEST_SOURCE,
    planInboundTestMessage,
    readInboundTestAdmission,
    readInboundTestDecisionSurface,
    readInboundTestWorkRows,
    setNextAdmissionWritePhaseInterleaved,
    setNextInboundCommitConflicted
} from '../inbound-runtime-test-fixture.ts';
import { recordIndexedDbTransactions } from '../record-indexed-db-transactions.ts';

import { toTestALAckPayload } from '../../../al-control-test-payloads.ts';

afterEach(() => {
    vi.restoreAllMocks();
});

const TRANSACTION_NAMESPACE = 'inbound-admission-transactions';
const SUPERSEDENCE_KEY = 'shared-topic';
const ACKNOWLEDGING_PEER_ID = 'downstream';
/** Every acknowledgement here reaches the WS runtime of a browser, which receives it from the server. */
const WS_ARRIVAL: ALInboundMessageRuntime.Source = { kind: 'trusted-server' };

/**
 * One readonly session per decision surface. Each surface below opened between 3 and 12 transactions
 * before the inbound owner read its whole chain from one session; that is what these pins guard.
 */
const ONE_DECISION_SURFACE: readonly IDBTransactionMode[] = ['readonly'];

/**
 * What a control admission that reaches its commit owes: one decision surface, the write phase's own
 * fence snapshot, then the conditional write. The fence re-read is not a duplicate of the surface --
 * it has to observe a store state later than the one it fences, so it can see a commit in between.
 */
const COMMITTING_CONTROL_ADMISSION: readonly IDBTransactionMode[] = ['readonly', 'readonly', 'readwrite'];

/**
 * What a data admission that reaches its commit owes: the one decision surface `attempt` reads, the
 * write phase's own fence snapshot, then the conditional write.
 */
const COMMITTING_ADMISSION_ATTEMPT: readonly IDBTransactionMode[] = ['readonly', 'readonly', 'readwrite'];

/**
 * What the second phase of a conflicted admission costs today: the retained row's own absence guard
 * and the row itself, then a whole second attempt.
 *
 * The conclusion this measurement was written to reach: a conflict means at least one
 * authority-bearing observation moved, so everything the fence compares -- message owner, dedup,
 * ordering snapshot, supersedence pair, delivery progress, acks, control owners -- has to be read
 * again, and the replay's decision surface stays. What the replay repeats beyond that is immutable
 * and already carried: `retainPending` persists the decoded message with its resolved deadline and
 * the validated source, and re-deriving the pre-plan, the deadline and the effect facts from them
 * opens no transaction. Carrying them in the retained payload would therefore save no storage, so
 * the persisted contract is left as it stands and this pin is the whole of the second phase's cost.
 */
const RETAIN_THEN_REPLAY: readonly IDBTransactionMode[] = [
    'readonly',
    'readwrite',
    ...COMMITTING_ADMISSION_ATTEMPT
];

/**
 * What one unordered `dispatch-local` row owes from the readiness read that clears it to the page it
 * reaches: one session, holding both the retained message and the stored planning surface they
 * decide on. The claim the rotation takes between them separates nothing -- the dispatch decides on
 * the surface that one read carried.
 */
const ONE_DISPATCHED_MESSAGE: readonly IDBTransactionMode[] = ['readonly'];

/**
 * The same round for a claim that carries nothing, which is what every claim behind a replay's commit
 * gets: the replay restarts the scan, so the dispatch opens for itself the one session its own
 * eligibility read already opened.
 */
const DISPATCH_WITHOUT_ITS_OBSERVATION: readonly IDBTransactionMode[] = [
    ...ONE_DISPATCHED_MESSAGE,
    'readonly'
];

async function createAdmissionFixture(): Promise<ALInboundRuntimeStores> {
    const stores = createInboundTestStores({
        namespace: TRANSACTION_NAMESPACE,
        storage: 'indexeddb',
        observer: createPassThroughIndexedDbOperationObserver()
    });
    // Opening the database is the fixture's cost, never the read chain's.
    await stores.admissionStore.ready();
    return stores;
}

async function admitIncomingMessage(admissionStore: ALInboundAdmissionStore, msg: ALMessage): Promise<void> {
    expect(await admissionStore.commitBundle(await readInboundTestAdmission(admissionStore, msg))).toBe('committed');
}

/** Two messages past the gap the track opens at seq 1: both are buffered, neither is released. */
async function bufferTwoOrderedMessages(admissionStore: ALInboundAdmissionStore): Promise<void> {
    await admitIncomingMessage(admissionStore, createInboundTestMessage({ msgId: 'buffered-2', seq: 2 }));
    await admitIncomingMessage(admissionStore, createInboundTestMessage({ msgId: 'buffered-3', seq: 3 }));
}

function createOrderedIngressMessage(): ALMessage {
    return createInboundTestMessage({ msgId: 'ordered-ingress', seq: 4, supersedenceKey: SUPERSEDENCE_KEY });
}

/** A committed message whose downstream peer still owes an acknowledgement: what a control reads. */
async function seedAcknowledgeableMessage(admissionStore: ALInboundAdmissionStore): Promise<ALMessage> {
    const message = createInboundTestMessage({ msgId: 'control-transactions' });
    const expireAtTimestamp = Date.now() + 60_000;
    const read = await readInboundTestDecisionSurface(admissionStore, message);
    expect(
        await admissionStore.commitBundle({
            admissionExpiresAtMs: null,
            senderId: message.id.senderId,
            observations: read.observations,
            mutations: [{
                kind: 'set-msg-owner',
                value: {
                    msgId: message.id.msgId,
                    senderId: message.id.senderId,
                    source: INBOUND_TEST_SOURCE,
                    supersedenceKey: null,
                    deliveredLocally: true
                },
                expireAtTimestamp
            }, {
                kind: 'set-control-pending',
                msgId: message.id.msgId,
                senderId: message.id.senderId,
                value: {
                    kind: 'pending',
                    value: {
                        toPeerId: message.id.senderId,
                        status: 'subtree-complete',
                        localReady: true,
                        expectedFromPeerIds: [ACKNOWLEDGING_PEER_ID],
                        ackedFromPeerIds: [],
                        outsideAudiencePeerIds: [],
                        expireAtTimestamp,
                        carrier: 'ws'
                    }
                },
                expireAtTimestamp
            }, {
                kind: 'set-control-owners',
                msgId: message.id.msgId,
                value: {
                    ambiguous: false,
                    values: [{ peerId: ACKNOWLEDGING_PEER_ID, senderId: message.id.senderId }]
                },
                expireAtTimestamp
            }],
            durableEffects: []
        })
    ).toBe('committed');
    return message;
}

function newAcknowledgement(message: ALMessage): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `ack-${message.id.msgId}`, senderId: ACKNOWLEDGING_PEER_ID, ts: Date.now(), traceId: 'trace-al-inbound-admission-transactions' },
        toTestALAckPayload({
            fromPeerId: ACKNOWLEDGING_PEER_ID,
            toPeerId: message.id.senderId,
            ackedMsgId: message.id.msgId,
            originPeerId: message.id.senderId,
            logicalRecipientPeerId: ACKNOWLEDGING_PEER_ID,
            status: 'delivered',
            observedAtEpochMs: Date.now(),
            carrier: 'ws'
        })
    );
}

/** Lands the competing row an attempt then loses to, and returns the pending value it left behind. */
async function writeConflictedPendingAdmission(
    admission: ALInboundMessageAdmission,
    admissionStore: ALInboundAdmissionStore,
    msg: ALMessage
): Promise<ALInboundPendingAdmission> {
    setNextInboundCommitConflicted(admissionStore);
    const attempt = await admission.attempt(msg, INBOUND_TEST_SOURCE, planInboundTestMessage);
    const conflicted = attempt.right;
    if (conflicted?.kind !== 'conflict' || conflicted.pending === undefined) {
        throw new Error('Expected the competing writer to force a retained conflict');
    }
    return conflicted.pending;
}

it('reads a first inbound decision surface in 1 readonly transaction', async () => {
    const { admissionStore } = await createAdmissionFixture();

    const recorded = recordIndexedDbTransactions();
    await readInboundTestDecisionSurface(admissionStore, createInboundTestMessage({ msgId: 'first-ingress' }));

    expect(recorded.modes(), 'readIncomingMessage, first ingress').toEqual(ONE_DECISION_SURFACE);
});

it('reads both buffered rows and the supersedence pair of an ordered, tracked surface', async () => {
    const { admissionStore } = await createAdmissionFixture();
    await bufferTwoOrderedMessages(admissionStore);

    const read = await readInboundTestDecisionSurface(admissionStore, createOrderedIngressMessage());

    // Every dependent hop the pin below counts ran: the track carries both buffered rows, each with
    // its own canonical message, and the supersedence pair is read for the key the plan named.
    expect(read.observations.ordering?.buffered.map((entry) => entry.seq)).toEqual([2, 3]);
    expect(read.supersedence.key).toBe(SUPERSEDENCE_KEY);
});

it('reads an ordered, supersedence-tracked surface in 1 readonly transaction', async () => {
    const { admissionStore } = await createAdmissionFixture();
    await bufferTwoOrderedMessages(admissionStore);

    const recorded = recordIndexedDbTransactions();
    await readInboundTestDecisionSurface(admissionStore, createOrderedIngressMessage());

    expect(recorded.modes(), 'readIncomingMessage, ordered and tracked').toEqual(ONE_DECISION_SURFACE);
});

it('reads the buffered message a release surface is asked for', async () => {
    const { admissionStore } = await createAdmissionFixture();
    await bufferTwoOrderedMessages(admissionStore);

    const read = await admissionStore.readBufferedRelease({
        trackKey: toALOrderingTrackKey(createInboundTestMessage({ msgId: 'buffered-2', seq: 2 }))!,
        seq: 2,
        nowMs: Date.now()
    });

    expect(read?.snapshot.msg.id.msgId).toBe('buffered-2');
});

it('reads a buffered release surface in 1 readonly transaction', async () => {
    const { admissionStore } = await createAdmissionFixture();
    await bufferTwoOrderedMessages(admissionStore);
    const trackKey = toALOrderingTrackKey(createInboundTestMessage({ msgId: 'buffered-2', seq: 2 }))!;

    const recorded = recordIndexedDbTransactions();
    await admissionStore.readBufferedRelease({ trackKey, seq: 2, nowMs: Date.now() });

    expect(recorded.modes(), 'readBufferedRelease').toEqual(ONE_DECISION_SURFACE);
});

it('reads the supersedence key an admitted message was stored under', async () => {
    const { admissionStore } = await createAdmissionFixture();
    const message = createInboundTestMessage({ msgId: 'stored-planning', supersedenceKey: SUPERSEDENCE_KEY });
    await admitIncomingMessage(admissionStore, message);

    const read = await admissionStore.readDeliverySurface(toALInboundMessageReference(message), Date.now());

    expect(read?.supersedenceKey).toBe(SUPERSEDENCE_KEY);
});

it('reads a delivery surface in 1 readonly transaction', async () => {
    const { admissionStore } = await createAdmissionFixture();
    const message = createInboundTestMessage({ msgId: 'stored-planning', supersedenceKey: SUPERSEDENCE_KEY });
    await admitIncomingMessage(admissionStore, message);

    const recorded = recordIndexedDbTransactions();
    await admissionStore.readDeliverySurface(toALInboundMessageReference(message), Date.now());

    expect(recorded.modes(), 'readDeliverySurface').toEqual(ONE_DECISION_SURFACE);
});

it('commits the acknowledgement its control owner index resolves to a tracked message', async () => {
    const stores = await createAdmissionFixture();
    const message = await seedAcknowledgeableMessage(stores.admissionStore);
    const control = createTestALInboundControlAdmission({ carrier: 'ws', ...stores, nowMs: Date.now, newControlId: () => 'control' });

    expect((await control.admit(newAcknowledgement(message), WS_ARRIVAL)).kind).toBe('committed');
});

it('admits a control message in 1 surface, 1 fence and 1 write', async () => {
    const stores = await createAdmissionFixture();
    const message = await seedAcknowledgeableMessage(stores.admissionStore);
    const control = createTestALInboundControlAdmission({ carrier: 'ws', ...stores, nowMs: Date.now, newControlId: () => 'control' });
    const ack = newAcknowledgement(message);

    const recorded = recordIndexedDbTransactions();
    await control.admit(ack, WS_ARRIVAL);

    expect(recorded.modes(), 'ALInboundControlAdmission.admit').toEqual(COMMITTING_CONTROL_ADMISSION);
});

it('commits one bundle with one fence snapshot and one write, neither queued behind the other', async () => {
    const { admissionStore } = await createAdmissionFixture();
    const bundle = await readInboundTestAdmission(
        admissionStore,
        createInboundTestMessage({ msgId: 'commit-bundle' })
    );

    const recorded = recordIndexedDbTransactions();
    expect(await admissionStore.commitBundle(bundle)).toBe('committed');

    // Each one starts on an unlocked store: the fence snapshot is closed before the conditional
    // write is created, so the readwrite never queues behind an idle readonly.
    expect(recorded.liveWhenOpened()).toEqual([0, 0]);
});

it.each(['indexeddb', 'memory'] as const)(
    'commits two disjoint admissions interleaved across one fence, over %s storage',
    async (storage) => {
        const { backend, stores } = createInboundTestBackendStores({
            namespace: TRANSACTION_NAMESPACE,
            storage,
            observer: createPassThroughIndexedDbOperationObserver()
        });
        await stores.admissionStore.ready();
        const fenced = await readInboundTestAdmission(
            stores.admissionStore,
            createInboundTestMessage({ msgId: 'fenced-admission' })
        );
        const admitTheOtherMessage = async (): Promise<void> =>
            await admitIncomingMessage(
                stores.admissionStore,
                createInboundTestMessage({ msgId: 'interleaved-admission' })
            );
        // The memory backend serializes its writers, so a write phase there has no window to
        // interleave into: the competing commit lands before the fenced one opens.
        storage === 'memory'
            ? await admitTheOtherMessage()
            : setNextAdmissionWritePhaseInterleaved(backend, admitTheOtherMessage);

        expect(
            await stores.admissionStore.commitBundle(fenced),
            'a commit whose read and write sets no other writer touched must not conflict'
        ).toBe('committed');
    }
);

it('conflicts when an interleaved commit moves a row the fenced attempt read', async () => {
    const { backend, stores } = createInboundTestBackendStores({
        namespace: TRANSACTION_NAMESPACE,
        storage: 'indexeddb',
        observer: createPassThroughIndexedDbOperationObserver()
    });
    await stores.admissionStore.ready();
    const contended = createInboundTestMessage({ msgId: 'contended-admission' });
    const fenced = await readInboundTestAdmission(stores.admissionStore, contended);
    setNextAdmissionWritePhaseInterleaved(backend, async () => {
        await admitIncomingMessage(stores.admissionStore, contended);
    });

    expect(
        await stores.admissionStore.commitBundle(fenced),
        'a commit whose own provenance row was taken in between must conflict'
    ).toBe('conflict');
});

it('admits one message in 1 surface, 1 fence and 1 write', async () => {
    const admission = createInboundTestAdmission(await createAdmissionFixture());
    const msg = createInboundTestMessage({ msgId: 'single-attempt' });

    const recorded = recordIndexedDbTransactions();
    await admission.attempt(msg, INBOUND_TEST_SOURCE, planInboundTestMessage);

    expect(recorded.modes(), 'ALInboundMessageAdmission.attempt').toEqual(COMMITTING_ADMISSION_ATTEMPT);
});

// The admission's commit ends at its work row; the final outbox row is written by the dispatch that claims it, in a
// later transaction, because it depends on what only the dispatch reads.
it('commits an admitted message as a dispatch-local work row, and dispatches it only from that row', async () => {
    const stores = await createAdmissionFixture();
    const admission = createInboundTestAdmission(stores);
    const dispatch = createInboundTestDispatch(stores, Date.now);
    const msg = createInboundTestMessage({ msgId: 'two-steps' });

    expect((await admission.attempt(msg, INBOUND_TEST_SOURCE, planInboundTestMessage)).right)
        .toEqual({ kind: 'completed', acceptance: { kind: 'admitted' }, wroteWork: true });

    const rows = await readInboundTestWorkRows(stores);
    expect(rows.map((row) => ({ kind: row.payload.kind, status: row.entry.status })))
        .toEqual([{ kind: 'dispatch-local', status: EntityStatus.NEW }]);
    expect(dispatch.dispatched).toEqual([]);
    const readiness = await dispatch.delivery.readReadiness(rows[0]!, Date.now());
    expect(await dispatch.delivery.deliver(rows[0]!, readiness.observed, INBOUND_TEST_HELD_CLAIM)).toEqual({ kind: 'completed', position: undefined });
    expect(dispatch.dispatched).toEqual(['two-steps']);
});

it('retains a conflicted admission and replays it to completion', async () => {
    const stores = await createAdmissionFixture();
    const admission = createInboundTestAdmission(stores);
    const pending = await writeConflictedPendingAdmission(
        admission,
        stores.admissionStore,
        createInboundTestMessage({ msgId: 'conflicted-replay' })
    );

    expect(await admission.retainPending(pending)).toEqual({ kind: 'pending-admission' });
    // The replay's own commit wrote the dispatch its batch's page read could not see.
    expect(await admission.replay(pending, Date.now())).toEqual({
        outcome: 'completed',
        wroteWork: true,
        admission: expect.objectContaining({ right: { kind: 'admitted' } })
    });
});

it('retains and replays a conflicted admission in 1 guarded row and 1 second attempt', async () => {
    const stores = await createAdmissionFixture();
    const admission = createInboundTestAdmission(stores);
    const pending = await writeConflictedPendingAdmission(
        admission,
        stores.admissionStore,
        createInboundTestMessage({ msgId: 'conflicted-cost' })
    );

    const recorded = recordIndexedDbTransactions();
    await admission.retainPending(pending);
    // Inside the measured window, and opening nothing: the count below is a successful replay's.
    expect(await admission.replay(pending, Date.now()), 'the measured replay').toEqual({
        outcome: 'completed',
        wroteWork: true,
        admission: expect.objectContaining({ right: { kind: 'admitted' } })
    });

    expect(recorded.modes(), 'retainPending then replay').toEqual(RETAIN_THEN_REPLAY);
});

it('dispatches the unordered row its readiness read cleared', async () => {
    const stores = await createAdmissionFixture();
    const dispatch = createInboundTestDispatch(stores, Date.now);
    const effect = await readInboundTestDispatchEffect(
        stores,
        createInboundTestMessage({ msgId: 'ready-then-dispatched' })
    );

    const readiness = await dispatch.delivery.readReadiness(effect, Date.now());

    expect(readiness.ready).toBe(true);
    expect(await dispatch.delivery.deliver(effect, readiness.observed, INBOUND_TEST_HELD_CLAIM)).toEqual({ kind: 'completed', position: undefined });
    expect(dispatch.dispatched).toEqual(['ready-then-dispatched']);
});

it('reads the message and its planning surface in 1 readonly transaction, readiness through dispatch', async () => {
    const stores = await createAdmissionFixture();
    const dispatch = createInboundTestDispatch(stores, Date.now);
    const effect = await readInboundTestDispatchEffect(stores, createInboundTestMessage({ msgId: 'dispatch-cost' }));

    const recorded = recordIndexedDbTransactions();
    const readiness = await dispatch.delivery.readReadiness(effect, Date.now());
    await dispatch.delivery.deliver(effect, readiness.observed, INBOUND_TEST_HELD_CLAIM);

    expect(recorded.modes(), 'readReadiness then deliver').toEqual(ONE_DISPATCHED_MESSAGE);
});

it('dispatches a row whose claim carries no observation', async () => {
    const stores = await createAdmissionFixture();
    const dispatch = createInboundTestDispatch(stores, Date.now);
    const effect = await readInboundTestDispatchEffect(
        stores,
        createInboundTestMessage({ msgId: 'dispatched-unobserved' })
    );
    await dispatch.delivery.readReadiness(effect, Date.now());

    expect(await dispatch.delivery.deliver(effect, undefined, INBOUND_TEST_HELD_CLAIM)).toEqual({ kind: 'completed', position: undefined });

    expect(dispatch.dispatched).toEqual(['dispatched-unobserved']);
});

it('opens that one session twice when the claim carries no observation', async () => {
    const stores = await createAdmissionFixture();
    const dispatch = createInboundTestDispatch(stores, Date.now);
    const effect = await readInboundTestDispatchEffect(stores, createInboundTestMessage({ msgId: 'unobserved-cost' }));

    const recorded = recordIndexedDbTransactions();
    await dispatch.delivery.readReadiness(effect, Date.now());
    await dispatch.delivery.deliver(effect, undefined, INBOUND_TEST_HELD_CLAIM);

    expect(recorded.modes(), 'readReadiness then deliver without its observation').toEqual(
        DISPATCH_WITHOUT_ITS_OBSERVATION
    );
});

it('reads the ordering track again at the dispatch its readiness read already cleared', async () => {
    const stores = await createAdmissionFixture();
    const dispatch = createInboundTestDispatch(stores, Date.now);
    const message = createInboundTestMessage({ msgId: 'ordered-dispatch', seq: 1 });
    const effect = await readInboundTestDispatchEffect(stores, message);
    const readiness = await dispatch.delivery.readReadiness(effect, Date.now());
    const completedFirst = { kind: 'completed', position: { trackKey: toALOrderingTrackKey(message), completedThrough: 1 } };
    expect(await dispatch.delivery.deliver(effect, readiness.observed, INBOUND_TEST_HELD_CLAIM)).toEqual(completedFirst);

    // The first delivery moved the track this observation was read against, which is exactly what a
    // predecessor landing inside a claim window does. A dispatch that trusted the carried readiness
    // would hand the page a second copy. The second answers the position its own read of the track found.
    expect(await dispatch.delivery.deliver(effect, readiness.observed, INBOUND_TEST_HELD_CLAIM)).toEqual(completedFirst);

    expect(dispatch.dispatched).toEqual(['ordered-dispatch']);
});
