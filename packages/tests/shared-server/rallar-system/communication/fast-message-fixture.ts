import type { DirectMessageDelivery } from '@shared-server/rallar-system/communication/direct-message-delivery.ts';
import { DirectMessageRoomCheck } from '@shared-server/rallar-system/communication/direct-message-room-check.ts';
import { installFastMessageDelivery } from '@shared-server/rallar-system/communication/install-fast-message-delivery.ts';
import { installRtcSignalDelivery } from '@shared-server/rallar-system/communication/install-rtc-signal-delivery.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import type { RallarServerWsRoomAuthorizer } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import type { DecideSessionRouteDelivery } from '@shared-server/rallar-system/websocket/session-route/session-route-delivery.ts';
import {
    newALMulticastMessage,
    newALRoute,
    newALUnicastMessage,
    type ALMessage,
    type ALReliability
} from '@shared/al-contracts/al-contract.ts';
import type { ALMessageRejection } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { GroupPreActivationAppData } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import { SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import { createManualTimers, type ManualTimers } from '../../../shared/resilience/manual-timers.ts';
import {
    createServerIngressFixture,
    type ServerIngressFixture,
    type ServerIngressFixtureOptions
} from '../../../shared/services/ws-queue-box-server-ingress-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { addProcess, type TestCluster } from '../replica-link/replica-link-test-cluster.ts';
import { RTC_SIGNALING_ROOM } from './rtc-signaling-fixture.ts';

export const FAST_TOPIC = 'app.input';
/** The room the fixture's messages name; `signal-room` of the scope every connection is authenticated in. */
export const FAST_ROOM = RTC_SIGNALING_ROOM;

export interface FastMessageProcess {
    readonly ingress: ServerIngressFixture;
    readonly router: RallarServerWsRouter;
    readonly fastMessages: DirectMessageDelivery;
    readonly signals: DirectMessageDelivery;
    /** The clock the room reads are dated by. */
    readonly timers: ManualTimers;
    /** The time of day, by which messages expire. */
    readonly timeOfDay: { offsetMs: number; };
    /** The name of each room read, for signals and fast messages together. */
    readonly reads: string[];
    /** Takes over the answers to the next reads, one for each. */
    readonly answers: Array<() => Promise<GroupSnapshot | undefined>>;
    /** The room as the store holds it. */
    readonly store: { room: GroupSnapshot | undefined; preActivationAppData: GroupPreActivationAppData | undefined; };
    connect(sessionId: string): Promise<SimulatedWebSocket>;
    /** Hands the process a message of the connection `sender`; settles once it was delivered, refused or dropped. */
    hand(message: ALMessage): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>>;
}

interface AddFastMessageProcessOptions {
    readonly decideDelivery?: DecideSessionRouteDelivery;
    readonly ingress?: ServerIngressFixtureOptions;
    /** What a stored message asks; without it none may be sent. */
    readonly authorizeRoomMessage?: RallarServerWsRoomAuthorizer;
    /** One room less than these is read at once. */
    readonly databaseConnections?: number;
}

/** An API process with a real router, both direct deliveries and one room check for them, as the runtime composes them. */
export async function addFastMessageProcess(
    cluster: TestCluster,
    streamId: string,
    room: GroupSnapshot | undefined,
    {
        decideDelivery = deliverToOpenSocket,
        ingress: ingressOptions = {},
        databaseConnections = 5,
        // No message that is passed on directly may ask it.
        authorizeRoomMessage = () => Promise.reject(new Error('A direct message reads its room through the delivery.'))
    }: AddFastMessageProcessOptions = {}
): Promise<FastMessageProcess> {
    const ingress = await createServerIngressFixture(undefined, 'sender', ingressOptions);
    const timers = createManualTimers(0);
    const timeOfDay = { offsetMs: 0 };
    const nowEpochMs = (): number => Date.now() + timeOfDay.offsetMs;
    const reads: string[] = [];
    const answers: FastMessageProcess['answers'] = [];
    const store: FastMessageProcess['store'] = { room, preActivationAppData: undefined };
    const roomCheck = new DirectMessageRoomCheck({
        readRoom: async ({ groupId }) => {
            reads.push(groupId);
            const currentAtMs = timers.nowMs();
            const snapshot = await (answers.shift()?.() ?? store.room);
            return { currentAtMs, snapshot, preActivationAppData: store.preActivationAppData };
        },
        nowEpochMs,
        timers,
        databaseConnections
    });
    const shared = {
        service: ingress.service,
        links: addProcess(cluster, streamId).service,
        decideDelivery,
        roomCheck,
        nowEpochMs
    };
    const signals = installRtcSignalDelivery({ ...shared, turns: new KeyedSerialRuns(), timing: undefined, ownStreamId: streamId });
    const fastMessages = installFastMessageDelivery(shared);
    const router = new RallarServerWsRouter(ingress.service, {
        grantedTopics: new WsGrantedTopicSet(),
        authorizeRoomMessage,
        fastMessages
    }).install().defineTopic({ topicId: FAST_TOPIC, participation: 'members', scope: 'room', allowsFast: true });
    return {
        ingress,
        router,
        fastMessages,
        signals,
        timers,
        timeOfDay,
        reads,
        answers,
        store,
        connect: async (sessionId) => {
            const socket = new SimulatedWebSocket(`ws://${sessionId}`);
            await socket.open();
            attachTestWebSocket(ingress.server, new ConnectionContext({ id: sessionId, socket }));
            return socket;
        },
        hand: (message) => ingress.service.acceptIncomingMessage(message, 'sender')
    };
}

interface FastMessageOptions {
    readonly topicId?: string;
    readonly senderId?: string;
    /** One member of the room; the whole room when absent. */
    readonly toPeerId?: string;
    readonly reliability?: ALReliability;
    readonly ttlMs?: number;
    readonly room?: GroupRef;
}

export function createFastMessage(
    name: string,
    { topicId = FAST_TOPIC, senderId = 'sender', toPeerId, reliability = 'fast', ttlMs = 5_000, room = FAST_ROOM }: FastMessageOptions = {}
): ALMessage {
    const input = {
        createdAtEpochMs: Date.now(),
        senderId,
        route: newALRoute(topicId, room.groupId, name),
        typeId: 'input.v1',
        resource: { name }
    };
    const options = { reliability, ttlMs, groupRef: room };
    return toPeerId === undefined
        ? newALMulticastMessage({ ...input, groupRef: room, options })
        : newALUnicastMessage({ ...input, toPeerId, options });
}

/** A topic the server declares nothing for, as the topics of the live channels in this repository are. */
export const LIVE_TOPIC = 'room.live';

/** A value as a page's live channel sends it: best-effort, volatile, and replaced by the newest of its stream. */
export function createLiveValue(name: string, options: FastMessageOptions = {}): ALMessage {
    return {
        ...createFastMessage(name, { topicId: LIVE_TOPIC, reliability: 'best-effort', ...options }),
        qos: {
            durability: { algo: 'volatile' },
            supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'avatar' } }
        }
    };
}
