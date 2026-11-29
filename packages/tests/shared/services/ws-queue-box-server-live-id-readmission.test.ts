import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALDedupAlgo, ALDedupOptions, ALEffectiveAlgorithm } from '@shared/al-contracts/al-policy.ts';
import { readALInboundStoredMessage } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import type { WsServerInboundAuthorization } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { SimulatedWebSocket } from '../native-websocket-fixture.ts';
import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';
import {
    createRoomMessage,
    createServerIngressFixture,
    type ServerIngressFixture
} from './ws-queue-box-server-ingress-fixture.ts';
import { settleQueueEngine } from './ws-queue-box-server-receipt-fixture.ts';

// The S7 caps finding of the PR #964 review: a second copy of a live message id is admitted again when it names
// another dedup key, because the store's duplicate check reads only the row of the key the copy names. The
// maintainer ruled on 2026-11-29 "No: pin it, then refuse (Recommended)": first pin the re-admission and what a
// recipient receives, then the WS server answers such a copy as a duplicate of the live id whatever key it names.
// The `pins` tests record today's behaviour and stay green. The `ruled` tests state the ruling; they are `it.fails`
// because they fail today, and the change that implements the refusal turns them into plain `it` and removes the pins.

const T0 = Date.UTC(2026, 10, 29, 12);
const FIRST_DEADLINE_MS = T0 + 60_000;
const SECOND_DEADLINE_MS = T0 + 120_000;
const FIRST_PAYLOAD = '{"copy":1}';
const SECOND_PAYLOAD = '{"copy":2}';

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
            const observed = await sendTwoCopies(testCase, timing);

            expect(observed.answers).toEqual(['admitted', 'duplicate']);
            expect(observed.envelopeAfterSecond).toEqual(observed.envelopeAfterFirst);
            expect(observed.envelopeAfterSecond).toEqual({ payload: FIRST_PAYLOAD, retainUntilMs: FIRST_DEADLINE_MS });
            expect(observed.recipientPayloads).toEqual([FIRST_PAYLOAD]);
            expect(observed.inboxPayloads).toEqual([FIRST_PAYLOAD]);
        });
    });
});

async function sendTwoCopies(testCase: ReadmissionCase, timing: Timing): Promise<ReadmissionObservation> {
    const { fixture, recipient, authority, clock } = await createReadmissionFixture();
    authority.held = timing === 'owed';
    const first = await fixture.service.acceptIncomingMessage(
        toCopy(testCase.first, FIRST_PAYLOAD, FIRST_DEADLINE_MS),
        'session-1'
    );
    await (timing === 'delivered'
        ? expect.poll(() => readRecipientPayloads(recipient)).toEqual([FIRST_PAYLOAD])
        : expect.poll(() => readWorkStatuses(fixture)).toEqual(['RETRY', 'RETRY']));
    const envelopeAfterFirst = await readStoredEnvelope(fixture);
    const dedupRowsAfterFirst = readDedupRows(fixture);

    const second = await fixture.service.acceptIncomingMessage(
        toCopy(testCase.second, SECOND_PAYLOAD, SECOND_DEADLINE_MS),
        'session-1'
    );
    const envelopeAfterSecond = await readStoredEnvelope(fixture);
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
    await expect.poll(() => readWorkStatuses(fixture)).toEqual(['RETRY', 'RETRY']);
    authority.held = false;
    const retries = fixture.admission.workQueue.peekKeys()
        .map((key) => fixture.admission.workQueue.peek(key)?.dequeueAudit.nextTs?.epochMilliseconds ?? clock.nowMs);
    clock.nowMs = Math.max(clock.nowMs, ...retries);
    fixture.engine.wake();
    await expect.poll(() => readRecipientPayloads(recipient).length).toBeGreaterThan(0);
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

async function readStoredEnvelope(fixture: ServerIngressFixture): Promise<StoredEnvelope> {
    const stored = await readALInboundStoredMessage({
        database: fixture.backend,
        namespace: fixture.admissionStore.namespace,
        reference: { senderId: 'session-1', msgId: 'message-1' }
    });
    return { payload: stored?.msg.payload.resource, retainUntilMs: stored?.retainUntilMs };
}

function readDedupRows(fixture: ServerIngressFixture): readonly string[] {
    const prefix = `${fixture.admissionStore.namespace}:dedup:`;
    return [...fixture.admission.data.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length))
        .sort();
}

function readWorkStatuses(fixture: ServerIngressFixture): readonly string[] {
    return fixture.admission.workQueue.peekKeys().map((key) => String(fixture.admission.workQueue.peek(key)?.status));
}

function readRecipientPayloads(recipient: SimulatedWebSocket): readonly string[] {
    return recipient.sent
        .map((frame) => decodePersistedALMessage(String(frame)))
        .filter((message) => message.id.msgId === 'message-1')
        .map((message) => message.payload.resource);
}
