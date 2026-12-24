import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { createPSqlALInboundRuntimeStores } from '@shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts';
import {
    installRtcSignalingWsTopic,
    type InstallRtcSignalingWsTopicInput
} from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import { isInstanceLocalRtcSignal } from '@shared-server/rallar-system/communication/is-instance-local-rtc-signal.ts';
import { createRallarMiddleware } from '@shared-server/rallar-system/middleware/create-rallar-middleware.ts';
import type { CreateRallarMiddlewareOptions } from '@shared-server/rallar-system/middleware/rallar-middleware-construction.ts';
import type { RallarMiddlewareRuntime } from '@shared-server/rallar-system/middleware/rallar-middleware-runtime.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import {
    newALEventRoute,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type {
    ALInboundRuntimeStores,
    ALVolatileInboundRuntimeStores
} from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import {
    recordPGliteStatements,
    type RecordedPGliteStatement,
    type RecordedPGliteStatements
} from '../../../../../apps/api-v1/test/db/record-p-glite-statements.ts';
import { SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import { runTurnsUntil } from '../../../shared/run-turns-until.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { createPSqlAdmissionTestStorage } from '../../al-runtime/postgres/create-p-sql-admission-test-storage.ts';
import { admitRoomNamingSignals, createRtcSignalingRoom } from '../communication/rtc-signaling-relay-fixture.ts';
import { LIVE_ROOM_REF, LiveRoom } from '../websocket/router/live-room.ts';
import { createRecordingLiveWsPublication } from '../websocket/router/recording-live-ws-publication.ts';
import { createRallarMiddlewareTestRuntime } from './rallar-middleware-test-runtime.ts';

const SCOPE = { applicationId: LIVE_ROOM_REF.applicationId, workspaceId: LIVE_ROOM_REF.workspaceId };
const ROOM = { ...SCOPE, groupId: 'signal-room' };
const APPLICATION_TOPIC_ID = 'app.notes';

/**
 * What one application best-effort unicast event costs the shared store today, beside other instances: 23 statements
 * with no BEGIN or COMMIT counted. It is the queue box's own cost: API-v1 adds its three room authorization probes and
 * the notice's NOTIFY, which this fixture does not run. `toStatementKind` tells the kinds apart by the start of their
 * SQL, so unrelated work on the store's statements can break it. Slice 2 step 5 of the live delivery plan
 * (the measurement) deletes this baseline once it has recorded the comparison. Its admission reads 11 keys and one work row, then writes its keys and its work row.
 * The worker scans the work four times, reads two keys, and reserves and releases the row.
 */
const APPLICATION_EVENT_STATEMENTS_TODAY = {
    'read key msg-owner': 3,
    'read key dedup': 2,
    'read key control:pending': 2,
    'read key control:acks': 2,
    'read key control:owners': 2,
    'read key message': 2,
    'read work row': 1,
    'write admission keys': 1,
    'insert work row': 1,
    'scan RESERVED work': 2,
    'scan RETRY work': 1,
    'scan NEW work': 1,
    'select work to claim': 1,
    'reserve work row': 1,
    'release work row': 1
};

/** The 7 of those statements that run inside a transaction, by transaction in the order the five were opened. */
const APPLICATION_EVENT_TRANSACTIONS_TODAY = [
    ['write admission keys', 'insert work row'],
    ['scan RESERVED work'],
    ['scan RESERVED work'],
    ['select work to claim', 'reserve work row'],
    ['release work row']
];

/** The same cost as `statements()` counts it, with each transaction's BEGIN and COMMIT: 23 + 2 x 5. */
const APPLICATION_EVENT_STATEMENTS_WITH_BEGIN_AND_COMMIT_TODAY = 33;

/** Longer than the engine's longest idle delay of 3 s: every round an event starts, and one idle round, has run. */
const EVENT_SETTLED_MS = 5_000;

interface RelayServer {
    readonly runtime: RallarMiddlewareRuntime;
    readonly durable: ALInboundRuntimeStores;
    readonly volatile: ALVolatileInboundRuntimeStores;
    readonly sender: SimulatedWebSocket;
    readonly receiver: SimulatedWebSocket;
    readonly statements: () => number;
    readonly recorded: RecordedPGliteStatements;
}

describe('the WS server relay lane', () => {
    it('admits and relays a best-effort RTC signal in memory, issuing no SQL statement', async () => {
        const server = await createRelayServer();
        // The first arrival also starts the durable lane, whose recovery scans its work pages once.
        const warmup = signalingMessage('offer-0');
        await server.sender.receive(JSON.stringify(warmup));
        await expect.poll(() => server.receiver.sent).toEqual([JSON.stringify(warmup)]);
        const signal = signalingMessage('offer-1');
        const before = server.statements();

        await server.sender.receive(JSON.stringify(signal));

        await expect.poll(() => server.receiver.sent).toEqual([JSON.stringify(warmup), JSON.stringify(signal)]);
        expect(server.statements() - before).toBe(0);
        expect(await server.volatile.admissionStore.readDeliverySurface(toReference(signal), Date.now()))
            .toMatchObject({ msg: { id: { msgId: signal.id.msgId } } });
    });

    it('keeps a local-inbox message in the durable store', async () => {
        const server = await createRelayServer();
        const message = durableMessage();
        const before = server.statements();

        await server.sender.receive(JSON.stringify(message));

        await expect.poll(async () => await server.durable.admissionStore.readDeliverySurface(toReference(message), Date.now())).toMatchObject({
            msg: { id: { msgId: message.id.msgId } }
        });
        expect(server.statements() - before).toBeGreaterThan(0);
        expect(await server.volatile.admissionStore.readDeliverySurface(toReference(message), Date.now()))
            .toBeUndefined();
    });

    it('beside other instances, still admits and relays a relay-only RTC signal in memory, issuing no SQL statement', async () => {
        const server = await createRelayServer(CLUSTER);
        const warmup = signalingMessage('offer-0');
        await server.sender.receive(JSON.stringify(warmup));
        await expect.poll(() => server.receiver.sent).toEqual([JSON.stringify(warmup)]);
        const signal = signalingMessage('offer-1');
        const before = server.statements();

        await server.sender.receive(JSON.stringify(signal));

        await expect.poll(() => server.receiver.sent).toEqual([JSON.stringify(warmup), JSON.stringify(signal)]);
        expect(server.statements() - before).toBe(0);
        expect(await server.durable.admissionStore.readDeliverySurface(toReference(signal), Date.now()))
            .toBeUndefined();
    });

    it('baseline, beside other instances: an application best-effort unicast event costs 23 SQL statements (33 with each BEGIN and COMMIT) and one notice', async () => {
        // The engine's timers and the store's clock advance together: the count is taken once every round has run.
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const server = await createRelayServer(CLUSTER, undefined, 'installed-by-the-test');
        const publication = createRecordingLiveWsPublication();
        const room = new LiveRoom(['sender', 'receiver']);
        const router = new RallarServerWsRouter(server.runtime.wsQBoxServerService, {
            grantedTopics: new WsGrantedTopicSet(),
            nowEpochMs: Date.now,
            livePublication: publication.livePublication,
            authorizeRoomMessage: (authorization) => room.authorize(authorization)
        }).install();
        router.on({ topicId: APPLICATION_TOPIC_ID }, () => undefined);
        // The first arrival also starts the durable lane, whose recovery scans its work pages once.
        const warmup = applicationEvent('warm-up');
        await server.sender.receive(JSON.stringify(warmup));
        await vi.advanceTimersByTimeAsync(EVENT_SETTLED_MS);
        const event = applicationEvent('measured');
        const before = {
            statements: server.recorded.statements().length,
            transactions: server.recorded.transactions(),
            withBeginAndCommit: server.statements(),
            notices: publication.notices.length
        };

        await server.sender.receive(JSON.stringify(event));
        await vi.advanceTimersByTimeAsync(EVENT_SETTLED_MS);

        expect(server.receiver.sent).toEqual([JSON.stringify(warmup), JSON.stringify(event)]);
        expect(countStatementKinds(server.recorded.statements().slice(before.statements))).toEqual(APPLICATION_EVENT_STATEMENTS_TODAY);
        expect(server.recorded.eachTransaction().slice(before.transactions).map((statements) => statements.map(toStatementKind)))
            .toEqual(APPLICATION_EVENT_TRANSACTIONS_TODAY);
        expect(server.statements() - before.withBeginAndCommit).toBe(APPLICATION_EVENT_STATEMENTS_WITH_BEGIN_AND_COMMIT_TODAY);
        // In api-v1 the notice is one more statement, a PostgreSQL NOTIFY this store does not run.
        expect(publication.notices.length - before.notices).toBe(1);
        expect(await server.volatile.admissionStore.readDeliverySurface(toReference(event), Date.now()))
            .toBeUndefined();
    });

    // Slice 2 step 4 (the application event) replaces these rows for a topic that allows immediate delivery. An event the
    // work queue still holds at its end is dropped there: the router is never handed it.
    it.each([
        {
            outcome: 'is written once the handler returns within its lifetime',
            waitMs: 20_000,
            storedWhileWaiting: true,
            handedInAll: ['held', 'waiting', 'later'],
            writtenInAll: ['held', 'waiting', 'later']
        },
        {
            outcome: 'is never written when the handler returns after its lifetime, nor is the event the handler held',
            waitMs: 35_000,
            storedWhileWaiting: false,
            handedInAll: ['held', 'later'],
            writtenInAll: ['later']
        }
    ])('baseline of the worker path, beside other instances: an application event behind a topic handler that has not returned $outcome', async (
        { waitMs, storedWhileWaiting, handedInAll, writtenInAll }
    ) => {
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const server = await createRelayServer(CLUSTER, undefined, 'installed-by-the-test');
        const room = new LiveRoom(['sender', 'receiver']);
        const router = new RallarServerWsRouter(server.runtime.wsQBoxServerService, {
            grantedTopics: new WsGrantedTopicSet(),
            nowEpochMs: Date.now,
            livePublication: createRecordingLiveWsPublication().livePublication,
            authorizeRoomMessage: (authorization) => room.authorize(authorization)
        }).install();
        // Each event lives 30 s from its creation.
        const held = applicationEvent('held');
        const waiting = applicationEvent('waiting');
        const names = new Map([[held.id.msgId, 'held'], [waiting.id.msgId, 'waiting']]);
        const readWritten = () => server.receiver.sent.map((frame) => names.get(decodePersistedALMessage(frame).id.msgId));
        const returned = Promise.withResolvers<void>();
        const handed: (string | undefined)[] = [];
        router.on({ topicId: APPLICATION_TOPIC_ID }, async (message) => {
            handed.push(names.get(message.raw.id.msgId));
            if (message.raw.id.msgId === held.id.msgId) {
                await returned.promise;
            }
        });
        await server.sender.receive(JSON.stringify(held));
        await vi.advanceTimersByTimeAsync(EVENT_SETTLED_MS);
        // The router hands an event to its topic's handlers before it writes the recipient's socket.
        expect(handed).toEqual(['held']);
        expect(readWritten()).toEqual([]);

        await server.sender.receive(JSON.stringify(waiting));
        await vi.advanceTimersByTimeAsync(waitMs);

        expect(await server.durable.admissionStore.readDeliverySurface(toReference(waiting), Date.now()) !== undefined)
            .toBe(storedWhileWaiting);
        expect(handed).toEqual(['held']);
        expect(readWritten()).toEqual([]);
        returned.resolve();
        await vi.advanceTimersByTimeAsync(EVENT_SETTLED_MS);
        // The worker is free again: an event received now is written, so one still unwritten was dropped, not held.
        const later = applicationEvent('later');
        names.set(later.id.msgId, 'later');
        await server.sender.receive(JSON.stringify(later));
        await vi.advanceTimersByTimeAsync(EVENT_SETTLED_MS);
        expect(handed).toEqual(handedInAll);
        expect(readWritten()).toEqual(writtenInAll);
    });

    // Slice 2 step 1 writes an eligible candidate in its ingress turn and deletes this test.
    it('baseline of the worker path, beside other instances: writes an ICE candidate after its ingress has returned, before any timer', async () => {
        // Timers are held and never advanced: whatever is written below was written without one.
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const earlierNotice = Promise.withResolvers<void>();
        let notices = 0;
        const server = await createRelayServer(CLUSTER, {
            transport: {
                publish: async () => {
                    notices += 1;
                    await earlierNotice.promise;
                },
                subscribe: async () => {}
            },
            channel: 'ws-channel',
            publisherId: 'server-a'
        });
        // No connection here holds the earlier signal's session, so the relay publishes its notice and waits for it.
        const earlier = signalingMessage('offer-0', 'sdp', 'session-not-here');
        await server.sender.receive(JSON.stringify(earlier));
        await runTurnsUntil(() => notices === 1);
        const candidate = candidateMessage('candidate:1 1 udp 2122260223 192.0.2.1 54321 typ host');

        const ingress = server.sender.receive(JSON.stringify(candidate));

        expect(server.receiver.sent).toEqual([]);
        // The ingress does not wait for the write: the worker is held on the earlier signal's unanswered notice, and
        // the candidate's ingress still returns.
        await ingress;
        await runTurnsUntil(() => false);
        expect(notices).toBe(1);
        expect(server.receiver.sent).toEqual([]);
        earlierNotice.resolve();
        await runTurnsUntil(() => server.receiver.sent.length === 1);
        expect(server.receiver.sent).toEqual([JSON.stringify(candidate)]);
    });

    it('beside other instances, keeps a signal too large for an inline notice in the shared store', async () => {
        const server = await createRelayServer(CLUSTER);
        const signal = signalingMessage('offer-1', 'v=0\r\n'.repeat(2_000));

        await server.sender.receive(JSON.stringify(signal));

        await expect.poll(() => server.receiver.sent).toEqual([JSON.stringify(signal)]);
        expect(await server.durable.admissionStore.readDeliverySurface(toReference(signal), Date.now()))
            .toMatchObject({ msg: { id: { msgId: signal.id.msgId } } });
        expect(await server.volatile.admissionStore.readDeliverySurface(toReference(signal), Date.now()))
            .toBeUndefined();
    });

    it('beside other instances, keeps an acknowledged volatile message in the shared store', async () => {
        const server = await createRelayServer(CLUSTER);
        const message = acknowledgedMessage();

        await server.sender.receive(JSON.stringify(message));

        await expect.poll(async () => await server.durable.admissionStore.readDeliverySurface(toReference(message), Date.now())).toMatchObject({
            msg: { id: { msgId: message.id.msgId } }
        });
        expect(await server.volatile.admissionStore.readDeliverySurface(toReference(message), Date.now()))
            .toBeUndefined();
    });
});

/** What api-v1 keeps in memory beside other instances: only an instance-local RTC signal. */
const CLUSTER: CreateRallarMiddlewareOptions['keepsVolatileMessageInMemory'] = isInstanceLocalRtcSignal;

async function createRelayServer(
    keepsVolatileMessageInMemory: CreateRallarMiddlewareOptions['keepsVolatileMessageInMemory'] = undefined,
    publication: InstallRtcSignalingWsTopicInput['publication'] = undefined,
    inboundAuthority: 'admits-signals' | 'installed-by-the-test' = 'admits-signals'
): Promise<RelayServer> {
    const storage = await createPSqlAdmissionTestStorage();
    const recorded = recordPGliteStatements(storage.sql.raw);
    onTestFinished(() => recorded.restore());
    const durable = createPSqlALInboundRuntimeStores({
        repository: storage.repository,
        namespace: 'server-ws-qbox:relay-lane',
        nowMs: Date.now,
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: undefined
    });
    const volatile = createVolatileALInboundRuntimeStores({ namespace: 'server-ws-qbox:relay-lane:volatile' }, undefined);
    const socket = new JsonWebSocketServer();
    const sender = await openConnection(socket, 'sender');
    const receiver = await openConnection(socket, 'receiver');
    const fixture = createRallarMiddlewareTestRuntime({ resilience: createResilience() });
    const runtime = createRallarMiddleware({
        ...fixture.options,
        webSocketServer: socket,
        readAuthenticatedConnectionScope: (connection) =>
            socket.connections.get(connection.id) === connection
                ? { scope: SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }
                : undefined,
        inboundStores: durable,
        inboundVolatileStores: volatile,
        keepsVolatileMessageInMemory
    });
    if (inboundAuthority === 'admits-signals') {
        admitRoomNamingSignals(runtime.wsQBoxServerService);
    }
    installRtcSignalingWsTopic({
        service: runtime.wsQBoxServerService,
        publication,
        decideDelivery: deliverToOpenSocket,
        readRoom: async () => createRtcSignalingRoom(['sender', 'receiver', 'session-not-here'], ROOM),
        nowEpochMs: Date.now,
        timers: createDefaultTimers(),
        timing: undefined
    });
    onTestFinished(() => runtime.wsQBoxServerService.dispose());
    // Each transaction also runs a BEGIN and a COMMIT.
    const statements = () => recorded.statements().length + 2 * recorded.transactions();
    return { runtime, durable, volatile, sender, receiver, statements, recorded };
}

async function openConnection(socket: JsonWebSocketServer, id: string): Promise<SimulatedWebSocket> {
    const native = new SimulatedWebSocket(`ws://${id}`);
    await native.open();
    attachTestWebSocket(socket, new ConnectionContext({ id, socket: native }));
    return native;
}

function createResilience(): CreateRallarMiddlewareOptions['resilience'] {
    const duration = Temporal.Duration.from({ seconds: 10 });
    const resilience = ResourceInboxResilience.createDefault(new CircuitBreakerPolicy(10, duration, duration, duration));
    return { inbox: resilience, outbox: resilience, appOutbox: resilience };
}

function toReference(message: ALMessage): { readonly senderId: string; readonly msgId: string; } {
    return { senderId: message.id.senderId, msgId: message.id.msgId };
}

/** The signal as a client's WS carrier writes it. */
function signalingMessage(offerId: string, sdp = 'sdp', toId = 'receiver'): ALMessage {
    const message = newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: newALEventRoute(AppTopics.rtcSignaling, toId, 'offer'),
            toPeerId: toId,
            typeId: AppTopics.rtcSignaling,
            resource: {
                channel: 'RtcSignal',
                type: 'Signal',
                fromId: 'sender',
                toId: toId,
                sessionId: 'sender',
                token: 'fixture-ticket',
                signalType: 'Offer',
                offerId,
                connectionGeneration: 1,
                payload: { description: { type: 'offer', sdp }, candidate: null }
            },
            options: { groupRef: ROOM }
        }
    );
    // A client's carrier stamps the deadline its outbound admission keeps the signal for, as every real signal names.
    return toALOutboundMessage(message, normalizeALQosPolicy(message).effective);
}

/** One ICE candidate as a client's WS carrier writes it. */
function candidateMessage(candidate: string): ALMessage {
    const message = newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: newALEventRoute(AppTopics.rtcSignaling, 'receiver'),
            toPeerId: 'receiver',
            typeId: AppTopics.rtcSignaling,
            resource: {
                channel: 'RtcSignal',
                type: 'Signal',
                fromId: 'sender',
                toId: 'receiver',
                sessionId: 'sender',
                token: 'fixture-ticket',
                signalType: 'IceCandidate',
                connectionGeneration: 1,
                payload: { description: null, candidate: { candidate } }
            },
            options: { groupRef: ROOM }
        }
    );
    return toALOutboundMessage(message, normalizeALQosPolicy(message).effective);
}

/** A room unicast on an application topic: best-effort, acknowledged by no one, not stored, with a deadline. */
function applicationEvent(text: string): ALMessage {
    const message: ALMessage = {
        ...newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: newALEventRoute(APPLICATION_TOPIC_ID, LIVE_ROOM_REF.groupId, 'note'),
            toPeerId: 'receiver',
            typeId: 'notes.v1',
            resource: { text }
        }),
        targets: { mode: 'unicast', toPeerId: 'receiver', groupRef: LIVE_ROOM_REF }
    };
    return toALOutboundMessage(message, normalizeALQosPolicy(message).effective);
}

/** How many statements of each kind ran; a statement of no kind known here is counted under its own SQL. */
function countStatementKinds(statements: readonly RecordedPGliteStatement[]): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const statement of statements) {
        const kind = toStatementKind(statement);
        counts[kind] = (counts[kind] ?? 0) + 1;
    }
    return counts;
}

function toStatementKind({ query, params }: RecordedPGliteStatement): string {
    const sql = query.replace(/\s+/g, ' ').trim();
    if (sql.startsWith('select store_value') && sql.includes('where store_namespace = $1 and store_key = $2')) {
        return `read key ${toAdmissionKeyKind(String(params[1]), String(params[0]))}`;
    }
    if (sql.startsWith('select * from resource_inbox where ri_topic_id = $1 and ri_resource_id = $2')) {
        return 'read work row';
    }
    if (sql.startsWith('with guard_input as')) {
        return 'write admission keys';
    }
    if (sql.startsWith('insert into resource_inbox')) {
        return 'insert work row';
    }
    if (sql.startsWith('select * from resource_inbox where ri_type_id = any($1)')) {
        return `scan ${String(params[3])} work`;
    }
    if (sql.startsWith('select * from resource_inbox where ri_type_id = $1 and ri_status = $2')) {
        return `scan ${String(params[1])} work`;
    }
    if (sql.startsWith('with topic_selection as')) {
        return 'select work to claim';
    }
    if (sql.startsWith('update resource_inbox set ri_status = $1')) {
        return 'reserve work row';
    }
    if (sql.startsWith('update resource_inbox set ri_status = observed.status')) {
        return 'release work row';
    }
    return sql;
}

/** The part of an admission key that names what it keeps: between its namespace and the message it is for. */
function toAdmissionKeyKind(key: string, namespace: string): string {
    const kind = key.slice(namespace.length + 1);
    return ['msg-owner', 'dedup', 'control:pending', 'control:acks', 'control:owners', 'message']
        .find((known) => kind.startsWith(`${known}:`)) ?? kind;
}

function durableMessage(): ALMessage {
    return {
        ...newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: newALEventRoute('app.notes', 'receiver', 'note'),
            toPeerId: 'receiver',
            typeId: 'notes.v1',
            resource: {
                text: 'kept'
            }
        }),
        qos: { durability: { algo: 'local-inbox' } }
    };
}

function acknowledgedMessage(): ALMessage {
    return {
        ...newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: newALEventRoute('app.notes', 'receiver', 'note'),
            toPeerId: 'receiver',
            typeId: 'notes.v1',
            resource: {
                text: 'acknowledged'
            }
        }),
        delivery: { reliability: 'at-least-once', ack: 'receiver' }
    };
}
