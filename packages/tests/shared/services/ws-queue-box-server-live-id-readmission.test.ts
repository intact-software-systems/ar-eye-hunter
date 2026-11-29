import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALDedupAlgo, ALDedupOptions, ALEffectiveAlgorithm } from '@shared/al-contracts/al-policy.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend,
    type ALAdmissionMemoryState,
    type ALAdmissionReadContext
} from '@shared/alm/al-admission-backend.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { readALInboundStoredMessage } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import type { ALReceiptRecordHead } from '@shared/alm/receipt-record/al-receipt-record-rows.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import type { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsServerInboundAuthorization } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { SimulatedWebSocket } from '../native-websocket-fixture.ts';
import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';
import {
    createRoomMessage,
    createServerIngressFixture,
    type ServerIngressFixture
} from './ws-queue-box-server-ingress-fixture.ts';
import {
    connect,
    createBridgeBus,
    createClusterInstance,
    createReceiptClusterState,
    createReceiptInstanceStores,
    createReceiptOutbox,
    installClock,
    readSocketReceipts,
    RECEIPT_SERVER_PEER_ID,
    roomMessage,
    settleQueueEngine,
    type ClusterInstance,
    type ReceiptClock,
    type ReceiptClusterState
} from './ws-queue-box-server-receipt-fixture.ts';

// The S7 caps finding of the PR #964 review: a second copy of a live message id is admitted again when it names
// another dedup key, because the store's duplicate check reads only the row of the key the copy names. The
// maintainer ruled on 2026-11-29 "No: pin it, then refuse (Recommended)": first pin the re-admission and what a
// recipient receives, then the WS server answers such a copy as a duplicate of the live id whatever key it names.
// The `pins` tests record today's behaviour and stay green. The `ruled` tests state the ruling; they are `it.fails`
// because they fail today, and the change that implements the refusal turns them into plain `it` and removes the pins.
// The `control` tests send the second copy under the first copy's own key: they pass the ruled assertions today.

const T0 = Date.UTC(2026, 10, 29, 12);
const MESSAGE_ID = 'message-1';
const FIRST_DEADLINE_MS = T0 + 60_000;
const SECOND_DEADLINE_MS = T0 + 120_000;
const FIRST_PAYLOAD = '{"copy":1}';
const SECOND_PAYLOAD = '{"copy":2}';

const RECEIPT_ORIGIN = 'origin';
const RECEIPT_RECIPIENT = 'recipient';
const RECEIPT_REF = { originPeerId: RECEIPT_ORIGIN, msgId: MESSAGE_ID };
/** The snapshot version the cluster authority of `createClusterInstance` answers with. */
const RECEIPT_SNAPSHOT_VERSION = 7;

/** The `admitted` receipt of an open head no recipient has confirmed: the room's one other member is expected. */
const OPEN_RECEIPT = {
    phase: 'admitted',
    expectedRecipientPeerIds: [RECEIPT_RECIPIENT],
    confirmedRecipientPeerIds: []
};

/** The head the first copy opens: its room audience less its origin, and its own deadline. */
const FIRST_HEAD: ALReceiptRecordHead = {
    phase: 'open',
    opening: {
        ...RECEIPT_REF,
        traceId: 'trace-ws-queue-box-server-receipt-fixture',
        expectedRecipientPeerIds: [RECEIPT_RECIPIENT],
        neverSentRecipientPeerIds: [],
        snapshotVersion: RECEIPT_SNAPSHOT_VERSION,
        deadlineAtMs: FIRST_DEADLINE_MS
    }
};

type Dedup = ALEffectiveAlgorithm<ALDedupAlgo, ALDedupOptions>;

interface ReadmissionCase {
    readonly name: string;
    readonly first: Dedup;
    readonly second: Dedup;
    /** The dedup rows by the key each mode files under: the semantic key itself, `msgId`, or `senderId:msgId`. */
    readonly dedupRowsAfterFirst: readonly string[];
    readonly dedupRowsAfterSecond: readonly string[];
}

const SEMANTIC_K1: Dedup = { algo: 'semantic-key', opts: { windowMs: 60_000, semanticKey: 'K1' } };
const SEMANTIC_K2: Dedup = { algo: 'semantic-key', opts: { windowMs: 60_000, semanticKey: 'K2' } };
const MSG_ID: Dedup = { algo: 'msg-id', opts: { windowMs: 60_000 } };
const MSG_ID_AND_SENDER: Dedup = { algo: 'msg-id+sender', opts: { windowMs: 60_000 } };

const CASES: readonly ReadmissionCase[] = [
    {
        name: 'a semantic-key copy under K1, then one under K2',
        first: SEMANTIC_K1,
        second: SEMANTIC_K2,
        dedupRowsAfterFirst: ['K1'],
        dedupRowsAfterSecond: ['K1', 'K2']
    },
    {
        name: 'a msg-id copy, then a msg-id+sender copy',
        first: MSG_ID,
        second: MSG_ID_AND_SENDER,
        dedupRowsAfterFirst: ['message-1'],
        dedupRowsAfterSecond: ['message-1', 'session-1:message-1']
    },
    {
        name: 'a msg-id+sender copy, then a msg-id copy',
        first: MSG_ID_AND_SENDER,
        second: MSG_ID,
        dedupRowsAfterFirst: ['session-1:message-1'],
        dedupRowsAfterSecond: ['message-1', 'session-1:message-1']
    }
];

/**
 * `delivered`: the first copy reached the recipient before the second arrives. `owed`: the room authority fell
 * behind after admitting the first copy, so its delivery waits in a retry when the second arrives, and catches up after.
 */
type Timing = 'delivered' | 'owed';

const TIMINGS: readonly Timing[] = ['delivered', 'owed'];

interface StoredEnvelope {
    readonly payload: string | undefined;
    readonly retainUntilMs: number | undefined;
}

interface ReadmissionObservation {
    readonly answers: readonly (string | undefined)[];
    readonly envelopeAfterFirst: StoredEnvelope;
    readonly envelopeAfterSecond: StoredEnvelope;
    readonly dedupRowsAfterFirst: readonly string[];
    readonly dedupRowsAfterSecond: readonly string[];
    /** The payloads of every frame for `message-1` the connected recipient socket was sent. */
    readonly recipientPayloads: readonly string[];
    /** The payloads the server's own inbox observer was handed. */
    readonly inboxPayloads: readonly string[];
}

interface ReadmissionFixture {
    readonly fixture: ServerIngressFixture;
    readonly recipient: SimulatedWebSocket;
    readonly authority: { held: boolean; };
    readonly clock: { nowMs: number; };
}

/** The receipted acknowledgements a room send may ask: every room member's own, or the room leader's alone. */
const RECEIPTED_ACKS = ['receiver', 'group-leader'] as const;

type ReceiptedAck = (typeof RECEIPTED_ACKS)[number];

/** One receipt frame the origin was sent for the message. */
interface OriginReceipt {
    readonly controlId: string;
    readonly phase: string;
    readonly expectedRecipientPeerIds: readonly string[];
    readonly confirmedRecipientPeerIds: readonly string[];
}

interface ReceiptedObservation {
    readonly answers: readonly (string | undefined)[];
    readonly envelopeAfterSecond: StoredEnvelope;
    /** Every receipt frame the origin's socket was sent for the message, in order, without deduplication. */
    readonly originReceipts: readonly OriginReceipt[];
    readonly headAfterFirst: ALReceiptRecordHead | undefined;
    readonly headAfterSecond: ALReceiptRecordHead | undefined;
    /** The head rows the receipt record holds after the second copy, of any message. */
    readonly headRowCount: number;
    readonly recipientPayloads: readonly string[];
}

/**
 * The cluster authority reads this view on every ask. The ingress asks once per copy, and `admitNextIngress` lets that
 * one ask through; while `held`, every other ask, the delivery's own, finds the view behind.
 */
class HeldRoomView {
    held = false;
    #ingressPasses = 0;

    admitNextIngress(): void {
        this.#ingressPasses = 1;
    }

    get inSync(): boolean {
        if (this.#ingressPasses > 0) {
            this.#ingressPasses -= 1;
            return true;
        }
        return !this.held;
    }
}

interface ReceiptedRoom {
    readonly instance: ClusterInstance;
    readonly clock: ReceiptClock;
    readonly state: ReceiptClusterState;
    readonly inboundNamespace: string;
    readonly record: ALReceiptRecord;
    readonly recordNamespace: string;
    readonly roomView: HeldRoomView;
    readonly origin: SimulatedWebSocket;
    readonly recipient: SimulatedWebSocket;
}

describe('WS server: a second copy of a live message id under another dedup key', () => {
    describe.each(CASES)('$name', (testCase) => {
        it.each(TIMINGS)('pins: the second copy is admitted and replaces the envelope (first delivery %s)', async (timing) => {
            const observed = await sendTwoCopies(testCase, timing);

            expect(observed.answers).toEqual(['admitted', 'admitted']);
            expect(observed.envelopeAfterFirst).toEqual({ payload: FIRST_PAYLOAD, retainUntilMs: FIRST_DEADLINE_MS });
            expect(observed.envelopeAfterSecond).toEqual({ payload: SECOND_PAYLOAD, retainUntilMs: SECOND_DEADLINE_MS });
            expect(observed.dedupRowsAfterFirst).toEqual(testCase.dedupRowsAfterFirst);
            expect(observed.dedupRowsAfterSecond).toEqual(testCase.dedupRowsAfterSecond);
            // The delivery work is keyed by the message identity, so the recipient is sent the message once; it reads
            // the envelope row when it runs, so a delivery still owed sends the second copy's payload instead.
            const received = timing === 'delivered' ? FIRST_PAYLOAD : SECOND_PAYLOAD;
            expect(observed.recipientPayloads).toEqual([received]);
            expect(observed.inboxPayloads).toEqual([received]);
        });

        // Ruled 2026-11-29: red until the WS server answers such a copy as a duplicate of the live id.
        it.fails.each(TIMINGS)('ruled: the second copy is a duplicate of the live id (first delivery %s)', async (timing) => {
            expectDuplicateOfLiveId(await sendTwoCopies(testCase, timing));
        });

        // Green: a second copy under the first copy's own key already gets the ruled answer, so the ruled test asks
        // nothing the duplicate path does not already do.
        it.each(TIMINGS)('control: a second copy under the same key is a duplicate today (first delivery %s)', async (timing) => {
            expectDuplicateOfLiveId(await sendTwoCopies({ ...testCase, second: testCase.first }, timing));
        });
    });
});

// A receipted room send also opens a receipt, at its admission, in the record the instances share, and the origin is
// answered from that record: `admitted` when the head opens, a re-sent copy's answer for a duplicate. The record keeps
// one head per message, written only if absent. Its delivery goes through the server's outbox, as production's does.
describe.each(RECEIPTED_ACKS)('WS server: a second copy of a live receipted (%s) room send under another dedup key', (ack) => {
    describe.each(CASES)('$name', (testCase) => {
        it.each(TIMINGS)('pins: the second copy is admitted, unanswered, and the head stays the first (first delivery %s)', async (timing) => {
            const observed = await sendTwoReceiptedCopies(ack, testCase, timing);

            expect(observed.answers).toEqual(['admitted', 'admitted']);
            // The second copy's opening finds the first head and loses, so no receipt answers it.
            expect(observed.originReceipts.map(toAnsweredReceipt)).toEqual([OPEN_RECEIPT]);
            expect(observed.headAfterFirst).toEqual(FIRST_HEAD);
            expect(observed.headAfterSecond).toEqual(FIRST_HEAD);
            expect(observed.headRowCount).toBe(1);
            expect(observed.envelopeAfterSecond).toEqual({ payload: SECOND_PAYLOAD, retainUntilMs: SECOND_DEADLINE_MS });
            expect(observed.recipientPayloads).toEqual([timing === 'delivered' ? FIRST_PAYLOAD : SECOND_PAYLOAD]);
        });

        // Ruled 2026-11-29: red until the WS server answers such a copy as a duplicate of the live id.
        it.fails.each(TIMINGS)(
            'ruled: the second copy is a duplicate, answered as a re-sent copy from the unchanged record (first delivery %s)',
            async (timing) => {
                expectReceiptedDuplicateOfLiveId(await sendTwoReceiptedCopies(ack, testCase, timing));
            }
        );

        it.each(TIMINGS)('control: a second copy under the same key is answered so today (first delivery %s)', async (timing) => {
            expectReceiptedDuplicateOfLiveId(await sendTwoReceiptedCopies(ack, { ...testCase, second: testCase.first }, timing));
        });
    });
});

/** The ruling: answered `duplicate`, the first copy's envelope and expiry kept, the recipient sent the first copy once. */
function expectDuplicateOfLiveId(observed: ReadmissionObservation): void {
    expect(observed.answers).toEqual(['admitted', 'duplicate']);
    expect(observed.envelopeAfterSecond).toEqual(observed.envelopeAfterFirst);
    expect(observed.envelopeAfterSecond).toEqual({ payload: FIRST_PAYLOAD, retainUntilMs: FIRST_DEADLINE_MS });
    expect(observed.recipientPayloads).toEqual([FIRST_PAYLOAD]);
    expect(observed.inboxPayloads).toEqual([FIRST_PAYLOAD]);
}

/** The ruling for a receipted send: also a second `admitted` receipt under its own control id, from the unchanged head. */
function expectReceiptedDuplicateOfLiveId(observed: ReceiptedObservation): void {
    expect(observed.answers).toEqual(['admitted', 'duplicate']);
    expect(observed.originReceipts.map(toAnsweredReceipt)).toEqual([OPEN_RECEIPT, OPEN_RECEIPT]);
    expect(new Set(observed.originReceipts.map((receipt) => receipt.controlId)).size).toBe(2);
    expect(observed.headAfterSecond).toEqual(FIRST_HEAD);
    expect(observed.headRowCount).toBe(1);
    expect(observed.envelopeAfterSecond).toEqual({ payload: FIRST_PAYLOAD, retainUntilMs: FIRST_DEADLINE_MS });
    expect(observed.recipientPayloads).toEqual([FIRST_PAYLOAD]);
}

async function sendTwoCopies(testCase: ReadmissionCase, timing: Timing): Promise<ReadmissionObservation> {
    const { fixture, recipient, authority, clock } = await createReadmissionFixture();
    authority.held = timing === 'owed';
    const first = await fixture.service.acceptIncomingMessage(
        toCopy(testCase.first, FIRST_PAYLOAD, FIRST_DEADLINE_MS),
        'session-1'
    );
    await (timing === 'delivered'
        ? expect.poll(() => readRecipientPayloads(recipient)).toEqual([FIRST_PAYLOAD])
        : expect.poll(() => readWorkStatuses(fixture.admission.workQueue)).toEqual(['RETRY', 'RETRY']));
    const envelopeAfterFirst = await readIngressEnvelope(fixture);
    const dedupRowsAfterFirst = readDedupRows(fixture);

    const second = await fixture.service.acceptIncomingMessage(
        toCopy(testCase.second, SECOND_PAYLOAD, SECOND_DEADLINE_MS),
        'session-1'
    );
    const envelopeAfterSecond = await readIngressEnvelope(fixture);
    const dedupRowsAfterSecond = readDedupRows(fixture);
    if (timing === 'owed') {
        await releaseOwedDelivery({ fixture, recipient, authority, clock });
    }
    await settleQueueEngine(fixture.engine);

    return {
        answers: [first.right?.kind ?? first.left?.code, second.right?.kind ?? second.left?.code],
        envelopeAfterFirst,
        envelopeAfterSecond,
        dedupRowsAfterFirst,
        dedupRowsAfterSecond,
        recipientPayloads: readRecipientPayloads(recipient),
        inboxPayloads: fixture.delivered.map((message) => message.payload.resource)
    };
}

/**
 * The sender `session-1` and the recipient `session-2` share one room. The authority admits every copy at the
 * ingress, which asks it once per copy; while `held`, every later read of a copy, the delivery's own, finds it behind.
 */
async function createReadmissionFixture(): Promise<ReadmissionFixture> {
    const clock = { nowMs: T0 };
    vi.spyOn(Date, 'now').mockImplementation(() => clock.nowMs);
    const fixture = await createServerIngressFixture();
    const recipient = new SimulatedWebSocket('ws://recipient');
    await recipient.open();
    attachTestWebSocket(fixture.server, new ConnectionContext({ id: 'session-2', socket: recipient }));
    const authority = { held: false };
    const askedPayloads = new Set<string>();
    fixture.service.authorizeInboundMessagesWith({
        sendNacks: false,
        authorize: async (message): Promise<WsServerInboundAuthorization> => {
            const ingress = !askedPayloads.has(message.payload.resource);
            askedPayloads.add(message.payload.resource);
            return ingress || !authority.held
                ? { authorized: true, roomAudience: { recipientPeerIds: ['session-1', 'session-2'], snapshotVersion: 1 } }
                : { authorized: false, reason: 'not-yet-in-sync', logMessage: 'Room snapshot is catching up', sendNack: false };
        }
    });
    return { fixture, recipient, authority, clock };
}

/** The authority catches up, and the clock moves to the latest retry the held delivery work waits for. */
async function releaseOwedDelivery(input: ReadmissionFixture): Promise<void> {
    const { fixture, recipient, authority, clock } = input;
    await expect.poll(() => readWorkStatuses(fixture.admission.workQueue)).toEqual(['RETRY', 'RETRY']);
    authority.held = false;
    clock.nowMs = Math.max(clock.nowMs, ...readRetryDueAtMs(fixture.admission.workQueue));
    fixture.engine.wake();
    await expect.poll(() => readRecipientPayloads(recipient).length).toBeGreaterThan(0);
}

async function sendTwoReceiptedCopies(
    ack: ReceiptedAck,
    testCase: ReadmissionCase,
    timing: Timing
): Promise<ReceiptedObservation> {
    const room = await createReceiptedRoom();
    room.roomView.held = timing === 'owed';
    room.roomView.admitNextIngress();
    const first = await room.instance.service.acceptIncomingMessage(
        toReceiptedCopy({ ack, dedup: testCase.first, payload: FIRST_PAYLOAD, deadlineAtMs: FIRST_DEADLINE_MS }),
        RECEIPT_ORIGIN
    );
    await (timing === 'delivered'
        ? expect.poll(() => tickRecipientPayloads(room)).toEqual([FIRST_PAYLOAD])
        : expect.poll(() => readWorkStatuses(room.state.inbound.workQueue)).toContain('RETRY'));
    const headAfterFirst = (await room.record.read(RECEIPT_REF)).right?.head;

    room.roomView.admitNextIngress();
    const second = await room.instance.service.acceptIncomingMessage(
        toReceiptedCopy({ ack, dedup: testCase.second, payload: SECOND_PAYLOAD, deadlineAtMs: SECOND_DEADLINE_MS }),
        RECEIPT_ORIGIN
    );
    if (timing === 'owed') {
        await releaseOwedReceiptedDelivery(room);
    }
    await settleReceiptedRoom(room);
    return {
        answers: [first.right?.kind ?? first.left?.code, second.right?.kind ?? second.left?.code],
        envelopeAfterSecond: await readReceiptedEnvelope(room),
        originReceipts: readOriginReceiptFrames(room.origin),
        headAfterFirst,
        headAfterSecond: (await room.record.read(RECEIPT_REF)).right?.head,
        headRowCount: readHeadRowCount(room),
        recipientPayloads: readRecipientPayloads(room.recipient)
    };
}

/** One server instance of the receipt suites, with the origin and one recipient connected in one room. */
async function createReceiptedRoom(): Promise<ReceiptedRoom> {
    const clock = installClock();
    clock.nowMs = T0;
    const nowMs = () => clock.nowMs;
    const state = createReceiptClusterState(nowMs);
    const stores = createReceiptInstanceStores(state, nowMs);
    const roomView = new HeldRoomView();
    const instance = await createClusterInstance({
        name: RECEIPT_SERVER_PEER_ID,
        outboundStores: createDefaultInMemoryALOutboundRuntimeStores({
            nowMs,
            decodePrepared: decodeWsQueueBoxServerPreparedMessage,
            outboundBackend: new InMemoryAdmissionBackend(createInMemoryALAdmissionState(createReceiptOutbox(clock)), nowMs)
        }),
        inboundStores: stores.inboundStores,
        inboundVolatileStores: undefined,
        receiptRecordStores: stores.receiptRecordStores,
        receiptObserver: undefined,
        roomView,
        bus: createBridgeBus(),
        publisherId: 'a',
        engine: new InboxOutboxEngine(),
        roomPeerIds: [RECEIPT_ORIGIN, RECEIPT_RECIPIENT]
    });
    instance.engine.start();
    const { backend, namespace: recordNamespace } = stores.receiptRecordStores;
    return {
        instance,
        clock,
        state,
        inboundNamespace: stores.inboundStores.admissionStore.namespace,
        record: new ALReceiptRecord({ backend, namespace: recordNamespace, nowMs }),
        recordNamespace,
        roomView,
        origin: await connect(instance, RECEIPT_ORIGIN),
        recipient: await connect(instance, RECEIPT_RECIPIENT)
    };
}

/** The view catches up, and the clock moves to the latest retry the held delivery work waits for. */
async function releaseOwedReceiptedDelivery(room: ReceiptedRoom): Promise<void> {
    room.roomView.held = false;
    room.clock.nowMs = Math.max(room.clock.nowMs, ...readRetryDueAtMs(room.state.inbound.workQueue));
    await expect.poll(() => tickRecipientPayloads(room).length).toBeGreaterThan(0);
}

/**
 * The recipient's payloads, a few milliseconds later each time: the test clock stands still, and an outbox row
 * released for an immediate retry comes due only once it moves, as a real clock would.
 */
function tickRecipientPayloads(room: ReceiptedRoom): readonly string[] {
    room.clock.nowMs += 5;
    return readRecipientPayloads(room.recipient);
}

/** Runs every row due within the next 50 ms, far short of any ACK timeout, so no copy is sent again. */
async function settleReceiptedRoom(room: ReceiptedRoom): Promise<void> {
    for (let pass = 0; pass < 10; pass += 1) {
        room.clock.nowMs += 5;
        await settleQueueEngine(room.instance.engine);
    }
}

interface ReceiptedCopyInput {
    readonly ack: ReceiptedAck;
    readonly dedup: Dedup;
    readonly payload: string;
    readonly deadlineAtMs: number;
}

function toReceiptedCopy(input: ReceiptedCopyInput): ALMessage {
    const message = roomMessage({ msgId: MESSAGE_ID, originPeerId: RECEIPT_ORIGIN, nowMs: T0, lifetimeMs: input.deadlineAtMs - T0 });
    return {
        ...message,
        delivery: { reliability: 'at-least-once', ack: input.ack },
        payload: { ...message.payload, resource: input.payload },
        qos: { dedup: input.dedup }
    };
}

async function readReceiptedEnvelope(room: ReceiptedRoom): Promise<StoredEnvelope> {
    const database = new InMemoryAdmissionBackend(room.state.inbound, () => room.clock.nowMs);
    return await readStoredEnvelope(database, room.inboundNamespace, RECEIPT_ORIGIN);
}

function readHeadRowCount(room: ReceiptedRoom): number {
    const prefix = `${room.recordNamespace}:receipt:`;
    return [...room.state.record.data.keys()].filter((key) => key.startsWith(prefix)).length;
}

function readOriginReceiptFrames(origin: SimulatedWebSocket): readonly OriginReceipt[] {
    return readSocketReceipts([origin], MESSAGE_ID).map(({ controlId, receipt }) => ({
        controlId,
        phase: receipt.phase,
        expectedRecipientPeerIds: receipt.expectedRecipientPeerIds,
        confirmedRecipientPeerIds: receipt.confirmedRecipientPeerIds
    }));
}

function toAnsweredReceipt(receipt: OriginReceipt): Omit<OriginReceipt, 'controlId'> {
    return {
        phase: receipt.phase,
        expectedRecipientPeerIds: receipt.expectedRecipientPeerIds,
        confirmedRecipientPeerIds: receipt.confirmedRecipientPeerIds
    };
}

function toCopy(dedup: Dedup, payload: string, deadlineAtMs: number): ALMessage {
    const message = createRoomMessage();
    return {
        ...message,
        constraints: { expiresAtMs: deadlineAtMs },
        payload: { ...message.payload, resource: payload },
        qos: { dedup }
    };
}

async function readIngressEnvelope(fixture: ServerIngressFixture): Promise<StoredEnvelope> {
    return await readStoredEnvelope(fixture.backend, fixture.admissionStore.namespace, 'session-1');
}

async function readStoredEnvelope(
    database: ALAdmissionReadContext,
    namespace: string,
    senderId: string
): Promise<StoredEnvelope> {
    const stored = await readALInboundStoredMessage({ database, namespace, reference: { senderId, msgId: MESSAGE_ID } });
    return { payload: stored?.msg.payload.resource, retainUntilMs: stored?.retainUntilMs };
}

function readDedupRows(fixture: ServerIngressFixture): readonly string[] {
    const prefix = `${fixture.admissionStore.namespace}:dedup:`;
    return [...fixture.admission.data.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length))
        .sort();
}

function readWorkStatuses(workQueue: InMemoryQueueBox): readonly string[] {
    return workQueue.peekKeys().map((key) => String(workQueue.peek(key)?.status));
}

/** When each work row waiting out a retry delay comes due again. */
function readRetryDueAtMs(workQueue: InMemoryQueueBox): readonly number[] {
    return workQueue.peekKeys().flatMap((key) => {
        const entry = workQueue.peek(key);
        const dueAtMs = entry?.dequeueAudit.nextTs?.epochMilliseconds;
        return entry?.status === 'RETRY' && dueAtMs !== undefined ? [dueAtMs] : [];
    });
}

function readRecipientPayloads(recipient: SimulatedWebSocket): readonly string[] {
    return recipient.sent
        .map((frame) => decodePersistedALMessage(String(frame)))
        .filter((message) => message.id.msgId === MESSAGE_ID && message.payload.typeId === 'message.v1')
        .map((message) => message.payload.resource);
}
