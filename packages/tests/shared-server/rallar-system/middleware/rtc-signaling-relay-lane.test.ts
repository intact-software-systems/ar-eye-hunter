import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import { createPSqlALInboundRuntimeStores } from '@shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts';
import { installRtcSignalingWsTopic } from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import { isInstanceLocalRtcSignal } from '@shared-server/rallar-system/communication/is-instance-local-rtc-signal.ts';
import { createRallarMiddleware } from '@shared-server/rallar-system/middleware/create-rallar-middleware.ts';
import type { CreateRallarMiddlewareOptions } from '@shared-server/rallar-system/middleware/rallar-middleware-construction.ts';
import type { RallarMiddlewareRuntime } from '@shared-server/rallar-system/middleware/rallar-middleware-runtime.ts';
import {
    newALEventRoute,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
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
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { recordPGliteStatements } from '../../../../../apps/api-v1/test/db/record-p-glite-statements.ts';
import { SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { createPSqlAdmissionTestStorage } from '../../al-runtime/postgres/create-p-sql-admission-test-storage.ts';
import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import { createRallarMiddlewareTestRuntime } from './rallar-middleware-test-runtime.ts';

const SCOPE = { applicationId: 'app-1', workspaceId: 'workspace-1' };

interface RelayServer {
    readonly runtime: RallarMiddlewareRuntime;
    readonly durable: ALInboundRuntimeStores;
    readonly volatile: ALVolatileInboundRuntimeStores;
    readonly sender: SimulatedWebSocket;
    readonly receiver: SimulatedWebSocket;
    readonly statements: () => number;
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
    keepsVolatileMessageInMemory: CreateRallarMiddlewareOptions['keepsVolatileMessageInMemory'] = undefined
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
    installRtcSignalingWsTopic({
        service: runtime.wsQBoxServerService,
        publication: undefined,
        decideDelivery: deliverToOpenSocket,
        nowEpochMs: Date.now,
        timing: undefined
    });
    onTestFinished(() => runtime.wsQBoxServerService.dispose());
    // Each transaction also runs a BEGIN and a COMMIT.
    const statements = () => recorded.statements().length + 2 * recorded.transactions();
    return { runtime, durable, volatile, sender, receiver, statements };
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
function signalingMessage(offerId: string, sdp = 'sdp'): ALMessage {
    const message = newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: newALEventRoute(AppTopics.rtcSignaling, 'receiver', 'offer'),
            toPeerId: 'receiver',
            typeId: AppTopics.rtcSignaling,
            resource: {
                channel: 'RtcSignal',
                type: 'Signal',
                fromId: 'sender',
                toId: 'receiver',
                sessionId: 'sender',
                token: 'fixture-ticket',
                signalType: 'Offer',
                offerId,
                connectionGeneration: 1,
                payload: { description: { type: 'offer', sdp }, candidate: null }
            }
        }
    );
    // A client's carrier stamps the deadline its outbound admission keeps the signal for, as every real signal names.
    return toALOutboundMessage(message, normalizeALQosPolicy(message).effective);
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
