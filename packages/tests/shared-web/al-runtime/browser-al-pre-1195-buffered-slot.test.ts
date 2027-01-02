import '../../setup-browser-indexeddb.ts';

import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { evictExpiredBrowserALRuntimeEntries } from '@shared-web/browser/al-runtime/browser-al-runtime-cleanup.ts';
import { toBrowserALRuntimeDbName } from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import {
    configureBrowserALRuntimeStores,
    resolveBrowserSessionALInboundRuntimeStores
} from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_ACK_TYPE_ID, AL_CONTROL_NACK_TYPE_ID, AL_CONTROL_REPAIR_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { ALStorageEvent } from '@shared/alm/storage/al-storage-event.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { decodeSentALMessage } from '../../shared/al-contracts/wire-form/decode-sent-al-message.ts';
import {
    createInboundTestBackendStores,
    createInboundTestMessage,
    createInboundTestRuntime,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    toInboundTestAdmissionOutcomes,
    yieldToStorage,
    type InboundTestRuntime
} from '../../shared/alm/inbound-runtime-test-fixture.ts';
import { readInboundTestWorkDueAtMs } from '../../shared/wait-for-al-inbound-work.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';

const SCOPE = defaultStateScope();
const START_MS = Date.parse('2026-01-01T00:00:00.000Z');
/** The fixture's message TTL: the slot of a copy whose delivery is held ends this long after it plus the claim lease. */
const MESSAGE_TTL_MS = 60_000;
/** Past a session's longest wait on a gap (7 to 10.5 s), so the look that gives the gap up is due. */
const PAST_GAP_WAIT_MS = 11_000;
/** Counting reports a store states on every write; they tell the app nothing about this slot. */
const COUNTING_STORAGE_EVENTS: ReadonlySet<ALStorageEvent['kind']> = new Set([
    'ordering-tracks',
    'delivered-markers',
    'conversations-listed'
]);

/** One `console.error` call as the work loop makes it: a message, the claim's key, the error. */
interface LoggedError {
    readonly message: string | undefined;
    readonly key: string | undefined;
    readonly error: Error | undefined;
}

interface BrowserSessionHearing {
    readonly storage: ALStorageEvent[];
    readonly resyncs: ALInboundResyncRequired[];
    readonly skips: ALInboundOrderingSkip[];
}

// A characterisation, not a fix: #1195 made a slot's `delivery` owner require `untilMs`, with no schema bump and no
// migration. This pins what a browser session does today with a slot a build before #1195 wrote; the question whether
// anything is needed is the maintainer's (#1221).
describe('characterisation: a buffered slot from before #1195 (no delivery.untilMs)', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('drops every copy on its track unheard until the expiry sweep deletes the slot, then tells its delivered message skipped', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(START_MS);
        const sessionId = `pre-1195-slot-${crypto.randomUUID()}`;
        const hearing: BrowserSessionHearing = { storage: [], resyncs: [], skips: [] };
        const diagnosticsPorts = toRallarDiagnosticsPorts({ storage: (event) => hearing.storage.push(event) });
        configureBrowserALRuntimeStores(sessionId, { scope: SCOPE, diagnosticsPorts });
        const stores = resolveBrowserSessionALInboundRuntimeStores(sessionId);
        const slotEndMs = await writeSlotBeforeTheFix(stores, toMessage(1));
        expect(slotEndMs - START_MS).toBe(MESSAGE_TTL_MS + AL_INBOUND_WORK_LEASE_MS);
        const logged: LoggedError[] = [];
        vi.spyOn(console, 'error').mockImplementation((message?: string, key?: string, error?: Error) => {
            logged.push({ message, key, error });
        });
        vi.spyOn(console, 'log').mockImplementation(() => {});

        const session = createInboundTestRuntime({
            carrier: 'ws',
            stores,
            effectWorkerId: 'al-inbound:after-1195',
            onResyncRequired: (resync) => hearing.resyncs.push(resync),
            onOrderingSkip: (skip) => hearing.skips.push(skip)
        });
        await session.runtime.ready();
        const storageHeardBefore = hearing.storage.length;
        await runInboundWorkDueNow(session);

        // The slot's own message reaches the app, and its delivery then ends on the slot: one error, nothing else.
        expect(session.deliveredMessages.map((msg) => msg.id.msgId)).toEqual(['m-1']);
        const corruptRecordLogged = [{
            message: 'ALM work ended on a corrupt record',
            key: expect.stringContaining('dispatch%3Asender%3Am-1'),
            error: expect.any(ALAdmissionCorruptionError)
        }];
        expect(logged).toEqual(corruptRecordLogged);

        // Every later copy on the track throws out of the admission to the carrier: stored nowhere, stated nowhere.
        const [second, third] = [toMessage(2), toMessage(3)];
        for (const msg of [second, third]) {
            await expect(admit(session, msg)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
            expect(toInboundTestAdmissionOutcomes(session.diagnostics, msg)).toEqual([]);
        }
        // The slot's end passing is not enough: the slot is decoded before its expiry is applied.
        vi.setSystemTime(slotEndMs + 1);
        await expect(admit(session, third)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        await runInboundWorkDueNow(session);
        expect(session.deliveredMessages.map((msg) => msg.id.msgId)).toEqual(['m-1']);
        expect(logged).toEqual(corruptRecordLogged);
        expect(hearing).toMatchObject({ resyncs: [], skips: [] });

        // The browser's expiry sweep deletes the slot without decoding it, and the track admits again.
        await evictExpiredBrowserALRuntimeEntries({ currentScope: SCOPE, storage: diagnosticsPorts.storage });
        const fourth = toMessage(4);
        expect((await admit(session, fourth)).right?.kind).toBe('admitted');
        vi.setSystemTime(Date.now() + PAST_GAP_WAIT_MS);
        await runInboundWorkDueNow(session);

        // The app is first told anything here: 1, which it was handed, as expired; 2 and 3, which were dropped, as given up.
        expect(session.deliveredMessages.map((msg) => msg.id.msgId)).toEqual(['m-1', 'm-4']);
        expect(hearing.skips.map(({ fromSeq, throughSeq, reason }) => ({ fromSeq, throughSeq, reason }))).toEqual([
            { fromSeq: 1, throughSeq: 1, reason: 'held-message-expired' },
            { fromSeq: 2, throughSeq: 3, reason: 'gave-up' }
        ]);
        expect(hearing.resyncs).toEqual([]);
        expect(hearing.storage.slice(storageHeardBefore).filter((event) => !COUNTING_STORAGE_EVENTS.has(event.kind))).toEqual([]);
        expect(logged).toEqual(corruptRecordLogged);
    });

    // The carrier's side of the same slot, through the real WS client and socket: what the page answers its server for a
    // copy whose admission throws, and what a copy the server sends again after the sweep meets. The server's own re-sends
    // are not here: a receipted copy is re-sent at its 2 s receipt windows, three times, long before any sweep.
    it('answers its server nothing for a WS copy the slot refuses; after the sweep a 60 s copy sent with the slot\'s own is expired', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(START_MS);
        const sessionId = `pre-1195-slot-ws-${crypto.randomUUID()}`;
        const diagnosticsPorts = toRallarDiagnosticsPorts({ storage: () => {} });
        configureBrowserALRuntimeStores(sessionId, { scope: SCOPE, diagnosticsPorts });
        const stores = resolveBrowserSessionALInboundRuntimeStores(sessionId);
        const slotEndMs = await writeSlotBeforeTheFix(stores, toMessage(1));
        const listenerErrors: (Error | undefined)[] = [];
        vi.spyOn(console, 'error').mockImplementation((message?: string, error?: Error) => {
            if (message === 'Callback onMessage failed:') {
                listenerErrors.push(error);
            }
        });
        vi.spyOn(console, 'log').mockImplementation(() => {});
        const page = await createWsPage(stores);
        await runInboundWorkDueNow(page);
        expect(page.delivered.map((msg) => msg.id.msgId)).toEqual(['m-1']);

        // Both copies are receipted room copies with the fixture's 60 s, as a Relic round transition is. The first is sent
        // with the slot's own message, so it dies before the slot ends; the second 5 s before the slot ends, so it lives on.
        const shortLived = toReceiptedRoomMessage(2);
        vi.setSystemTime(slotEndMs - 5_000);
        const longLived = toReceiptedRoomMessage(3);
        for (const msg of [shortLived, longLived]) {
            await expect(page.service.acceptIncomingMessage(msg)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
            // The socket's own listener swallows the throw into one log line: no ACK, no NACK, no close.
            page.socket.receive(JSON.stringify(msg));
            await expect.poll(() => listenerErrors.length).toBe(msg === shortLived ? 1 : 2);
        }
        await runInboundWorkDueNow(page);
        expect(page.socket.sent).toEqual([]);
        expect(page.socket.readyState).toBe(TestWebSocket.OPEN);
        expect(listenerErrors).toEqual([expect.any(ALAdmissionCorruptionError), expect.any(ALAdmissionCorruptionError)]);

        // The sweep deletes the slot; the same copies, sent again now, meet each its own expiry.
        vi.setSystemTime(slotEndMs + 1);
        await evictExpiredBrowserALRuntimeEntries({ currentScope: SCOPE, storage: diagnosticsPorts.storage });
        expect((await page.service.acceptIncomingMessage(shortLived)).right).toEqual({ kind: 'not-admitted', reason: 'expired' });
        expect((await page.service.acceptIncomingMessage(longLived)).right).toEqual({ kind: 'admitted' });
        // The live copy waits behind 2, so it draws no ACK yet: the page asks its server for 2, whose 60 s have passed.
        await runInboundWorkDueNow(page);
        expect(readSentControls(page.socket)).toEqual([
            { typeId: AL_CONTROL_NACK_TYPE_ID, reason: 'gap', missingRanges: [{ from: 2, to: 2 }] },
            { typeId: AL_CONTROL_REPAIR_TYPE_ID, reason: 'missing-seq', missingRanges: [{ from: 2, to: 2 }] }
        ]);
        expect(page.delivered.map((msg) => msg.id.msgId)).toEqual(['m-1']);
    });

    // The page gives up 1 in three writes to the track's record, and an arrival makes three attempts. Here each of the
    // page's writes lands between the read and the write of one attempt, so the page keeps the copy and replays it.
    it('keeps a WS copy whose every admission write loses to the page giving up 1, then delivers it once and acknowledges it', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(START_MS);
        const sessionId = `pre-1195-slot-lost-${crypto.randomUUID()}`;
        const diagnosticsPorts = toRallarDiagnosticsPorts({ storage: () => {} });
        configureBrowserALRuntimeStores(sessionId, { scope: SCOPE, diagnosticsPorts });
        const stores = resolveBrowserSessionALInboundRuntimeStores(sessionId);
        const slotEndMs = await writeSlotBeforeTheFix(stores, toMessage(1));
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        const page = await createWsPage(stores);
        await runInboundWorkDueNow(page);
        vi.setSystemTime(slotEndMs - 5_000);
        const next = toReceiptedRoomMessage(2);
        // Also ends the page's start, which the arrival below would wait for while its first look waits for the arrival.
        await expect(page.service.acceptIncomingMessage(next)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        vi.setSystemTime(slotEndMs + 1);
        await evictExpiredBrowserALRuntimeEntries({ currentScope: SCOPE, storage: diagnosticsPorts.storage });
        const arrivalWrites = collideArrivalWithGivingUp(stores.admissionStore);

        const answer = await runWorkUntilAnswered(page, page.service.acceptIncomingMessage(next));

        expect(answer.right).toEqual({ kind: 'pending-admission' });
        expect(arrivalWrites).toEqual(['conflict', 'conflict', 'conflict']);
        await runInboundWorkDueNow(page);
        expect(await readInboundTestWorkDueAtMs(stores.workQueue)).toBeUndefined();
        expect(page.delivered.map((msg) => msg.id.msgId)).toEqual(['m-1', 'm-2']);
        expect(page.skips).toEqual([{ fromSeq: 1, throughSeq: 1, reason: 'held-message-expired' }]);
        expect(page.socket.sent.map((serialized) => decodeSentALMessage(serialized).payload.typeId)).toEqual([AL_CONTROL_ACK_TYPE_ID]);
        expect((await page.service.acceptIncomingMessage(next)).right?.kind).toBe('duplicate');
    });
});

/**
 * Pairs the first three writes of the page's look with the arrival's: the look's waits until the arrival has read, and
 * the arrival's until the look's has committed. Answers what each of the arrival's three got.
 */
function collideArrivalWithGivingUp(store: ALInboundRuntimeStores['admissionStore']): readonly string[] {
    const pairs = Array.from({ length: 3 }, () => ({ hasRead: Promise.withResolvers<void>(), hasMoved: Promise.withResolvers<void>() }));
    const lookPairs = pairs.values();
    const arrivalPairs = pairs.values();
    const commitStep = store.commitConversationStep.bind(store);
    const commitBundle = store.commitBundle.bind(store);
    const arrivalWrites: string[] = [];
    vi.spyOn(store, 'commitConversationStep').mockImplementation(async (step) => {
        const pair = lookPairs.next().value;
        await pair?.hasRead.promise;
        const status = await commitStep(step);
        pair?.hasMoved.resolve();
        return status;
    });
    vi.spyOn(store, 'commitBundle').mockImplementation(async (bundle) => {
        const pair = arrivalPairs.next().value;
        if (pair === undefined) {
            return await commitBundle(bundle);
        }
        pair.hasRead.resolve();
        await pair.hasMoved.promise;
        const status = await commitBundle(bundle);
        arrivalWrites.push(status);
        return status;
    });
    return arrivalWrites;
}

/** Runs the page's work beside an arrival that waits for it, a hundred passes at most. */
async function runWorkUntilAnswered<TAnswer>(page: WsPage, arrival: Promise<TAnswer>): Promise<TAnswer> {
    let isAnswered = false;
    const answered = arrival.finally(() => {
        isAnswered = true;
    });
    for (let pass = 0; pass < 100 && !isAnswered; pass += 1) {
        await page.queueEngine.runOnce();
        await yieldToStorage();
    }
    expect(isAnswered).toBe(true);
    return await answered;
}

interface WsPage extends Pick<InboundTestRuntime, 'queueEngine' | 'stores' | 'carrier' | 'orderingObserver'> {
    readonly service: WsQueueBoxClientService;
    readonly socket: TestWebSocket;
    readonly delivered: ALMessage[];
    readonly skips: Pick<ALInboundOrderingSkip, 'fromSeq' | 'throughSeq' | 'reason'>[];
}

/**
 * The page's real WS client over the session's stores, its socket open, with one consumer of everything it delivers. The
 * case runs the page's engine: no idle pass comes by itself and meets an arrival by chance, though a commit starts its batch.
 */
async function createWsPage(stores: ALInboundRuntimeStores): Promise<WsPage> {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const client = new JsonWebSocketClient('ws://configured-server', createPassThroughTransportFaultPort());
    const connected = client.connect();
    await Promise.resolve();
    const socket = TestWebSocket.instances.at(-1)!;
    socket.open();
    await connected;
    const skips: WsPage['skips'] = [];
    const queueEngine = new InboxOutboxEngine();
    const service = createDefaultWsQueueBoxClientService({
        queueEngine,
        onOrderingSkip: ({ fromSeq, throughSeq, reason }) => void skips.push({ fromSeq, throughSeq, reason }),
        qosProvider: {},
        outbox: new InMemoryQueueBox(new Map()),
        socket: client,
        sessionId: INBOUND_TEST_SELF_PEER_ID,
        serverPeerId: 'server',
        inboundStores: stores,
        outboundStores: createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeALOutboundTransportMessage })
    }).enableDefaultCallbacks();
    const delivered: ALMessage[] = [];
    service.onAnyInboxMessageDo('pre-1195-slot', { onMessage: async (msg) => void delivered.push(msg) });
    onTestFinished(async () => {
        await service.close();
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });
    return { service, socket, delivered, skips, queueEngine, stores, carrier: 'ws', orderingObserver: 'addressed' };
}

interface SentControl {
    readonly typeId: string;
    readonly reason: string;
    readonly missingRanges: readonly { readonly from: number; readonly to: number; }[];
}

/** Each frame the page wrote to its server, as far as the case reads it: its control type, reason and missing ranges. */
function readSentControls(socket: TestWebSocket): readonly SentControl[] {
    return socket.sent.map((serialized) => {
        const { payload } = decodeSentALMessage(serialized);
        const { reason, missingRanges } = JSON.parse(payload.resource) as Omit<SentControl, 'typeId'>;
        return { typeId: payload.typeId, reason, missingRanges };
    });
}

/**
 * A build before #1195 left `msg` in-order with its delivery unfinished, as a page closed while its app held the copy:
 * its slot names the delivery row by `effectId` alone. Answers the slot's end, which the row keeps as its expiry.
 */
async function writeSlotBeforeTheFix(stores: ALInboundRuntimeStores, msg: ALMessage): Promise<number> {
    const previousPage = createInboundTestRuntime({
        carrier: 'ws',
        stores,
        effectWorkerId: 'al-inbound:before-1195',
        canDispatchMessage: () => false
    });
    expect((await admit(previousPage, msg)).right?.kind).toBe('admitted');
    previousPage.runtime.dispose();
    const { namespace } = stores.admissionStore;
    const { backend } = createInboundTestBackendStores({
        namespace,
        storage: 'indexeddb',
        dbName: toBrowserALRuntimeDbName(SCOPE),
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const [slot] = await backend.list(`${namespace}:buffered:`, decodeSlotWithOwner);
    const { untilMs, ...ownerBeforeTheFix } = slot!.value.delivery;
    await backend.write(async (transaction) => {
        await transaction.set(slot!.key, { ...slot!.value.fields, delivery: ownerBeforeTheFix }, untilMs);
    });
    return untilMs;
}

interface StoredSlotWithOwner {
    readonly fields: object;
    readonly delivery: { readonly effectId: string; readonly untilMs: number; };
}

/** The slot this build wrote, read only as far as its owner; the store's own decoder is what the case is about. */
function decodeSlotWithOwner(value: unknown): StoredSlotWithOwner {
    if (typeof value !== 'object' || value === null || !('delivery' in value)) {
        throw new TypeError('The slot names no delivery owner');
    }
    const { delivery } = value;
    if (
        typeof delivery !== 'object' || delivery === null || !('effectId' in delivery) || !('untilMs' in delivery) ||
        typeof delivery.effectId !== 'string' || typeof delivery.untilMs !== 'number'
    ) {
        throw new TypeError('The slot\'s delivery owner is not this build\'s');
    }
    return { fields: value, delivery: { effectId: delivery.effectId, untilMs: delivery.untilMs } };
}

async function admit(session: InboundTestRuntime, msg: ALMessage) {
    return await session.runtime.admitIncomingMessage(msg, INBOUND_TEST_SOURCE);
}

function toMessage(seq: number): ALMessage {
    return createInboundTestMessage({ msgId: `m-${seq}`, seq });
}

/** A server's room copy on the same track that asks its receivers' receipt, as a Relic round transition does. */
function toReceiptedRoomMessage(seq: number): ALMessage {
    const room = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' };
    return {
        ...toMessage(seq),
        targets: { mode: 'broadcast', scope: 'room', groupRef: room },
        delivery: { reliability: 'at-least-once', ack: 'receiver' }
    };
}
