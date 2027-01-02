import type { DirectMessageDelivery } from '@shared-server/rallar-system/communication/direct-message-delivery.ts';
import { DirectMessageRoomCheck } from '@shared-server/rallar-system/communication/direct-message-room-check.ts';
import { installRtcSignalDelivery } from '@shared-server/rallar-system/communication/install-rtc-signal-delivery.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALMessageRejection } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { toGroupStateSnapshotRepositoryKey } from '@shared/repository/group-state-snapshots-repository.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import { SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import { createManualTimers, type ManualTimers } from '../../../shared/resilience/manual-timers.ts';
import {
    createServerIngressFixture,
    type ServerIngressFixtureOptions
} from '../../../shared/services/ws-queue-box-server-ingress-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { admitRoomNamingSignals, createRtcSignalingMessage, RTC_SIGNALING_ROOM } from './rtc-signaling-fixture.ts';

type StoreAnswer = (stored: GroupSnapshot | undefined) => Promise<GroupSnapshot | undefined>;

export interface RoomProcess {
    readonly delivery: DirectMessageDelivery;
    readonly roomCheck: DirectMessageRoomCheck;
    readonly receiver: SimulatedWebSocket;
    /** What left over the links, for recipients with no connection here. */
    readonly linked: string[];
    readonly timing: RallarTimingEvent[];
    /** The clock the room reads are dated by. */
    readonly timers: ManualTimers;
    /** The time of day, by which signals, presences, guests' access and rooms end. */
    readonly timeOfDay: { offsetMs: number; };
    /** How long after it was asked for the store takes up the next read. */
    readonly takeUp: { afterMs: number; };
    /** The scope the process authenticates every connection in. */
    readonly scope: { applicationId: string; workspaceId: string; };
    /** The room of each read, as `workspace/room`. */
    readonly reads: string[];
    /** Takes over the store's answers to the next reads, one for each. */
    readonly answers: StoreAnswer[];
    write(room: GroupSnapshot): void;
    remove(room: GroupRef): void;
    /** Hands the process the signal of `sender`, and settles once it was delivered or dropped. */
    hand(message: ALMessage): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>>;
    /** Hands it an offer and answers, once that has ended, whether it left for its recipient. */
    send(room?: GroupRef, toId?: string): Promise<'delivered' | 'refused'>;
    hasLeft(message: ALMessage): boolean;
}

/** One process holding the sender and the recipient, whose store holds the rooms the test writes. */
export async function createRoomProcess(
    rooms: readonly GroupSnapshot[],
    { databaseConnections = 5, ...options }: ServerIngressFixtureOptions & { readonly databaseConnections?: number; } = {}
): Promise<RoomProcess> {
    const scope = { applicationId: RTC_SIGNALING_ROOM.applicationId, workspaceId: RTC_SIGNALING_ROOM.workspaceId };
    const fixture = await createServerIngressFixture(undefined, 'sender', {
        readAuthenticatedConnectionScope: () => ({ scope: { ...scope }, expiresAtEpochMs: Date.now() + 60_000 }),
        ...options
    });
    admitRoomNamingSignals(fixture.service);
    const receiver = new SimulatedWebSocket('ws://receiver');
    await receiver.open();
    attachTestWebSocket(fixture.server, new ConnectionContext({ id: 'receiver', socket: receiver }));
    const timers = createManualTimers(0);
    const timeOfDay = { offsetMs: 0 };
    const takeUp = { afterMs: 0 };
    const nowEpochMs = (): number => Date.now() + timeOfDay.offsetMs;
    let sendCount = 0;
    const linked: string[] = [];
    const timing: RallarTimingEvent[] = [];
    const reads: string[] = [];
    const answers: StoreAnswer[] = [];
    const store = new Map(rooms.map((room) => [toGroupStateSnapshotRepositoryKey(room.group), room]));
    const roomCheck = new DirectMessageRoomCheck({
        readRoom: async (room) => {
            reads.push(`${room.workspaceId}/${room.groupId}`);
            const currentAtMs = timers.nowMs() + takeUp.afterMs;
            takeUp.afterMs = 0;
            const stored = store.get(toGroupStateSnapshotRepositoryKey(room));
            const snapshot = await (answers.shift()?.(stored) ?? stored);
            return { currentAtMs, snapshot, preActivationAppData: undefined };
        },
        nowEpochMs,
        timers,
        databaseConnections
    });
    const delivery = installRtcSignalDelivery({
        service: fixture.service,
        links: {
            sendDirectMessage: ({ message }) => {
                linked.push(toALWireText(message));
                return { sent: 1, 'link-down': 0, 'link-full': 0, 'too-large': 0 };
            },
            onDirectMessageDo: () => {}
        },
        decideDelivery: deliverToOpenSocket,
        roomCheck,
        turns: new KeyedSerialRuns(),
        nowEpochMs,
        timing: (event) => timing.push(event),
        ownStreamId: 'server-a'
    });
    const hand = (message: ALMessage) => fixture.service.acceptIncomingMessage(message, 'sender');
    const hasLeft = (message: ALMessage): boolean => {
        const text = toALWireText(message);
        return receiver.sent.includes(text) || linked.includes(text);
    };
    return {
        delivery,
        roomCheck,
        receiver,
        linked,
        timing,
        timers,
        timeOfDay,
        takeUp,
        scope,
        reads,
        answers,
        write: (room) => void store.set(toGroupStateSnapshotRepositoryKey(room.group), room),
        remove: (room) => void store.delete(toGroupStateSnapshotRepositoryKey(room)),
        hand,
        send: async (room = RTC_SIGNALING_ROOM, toId = 'receiver') => {
            sendCount += 1;
            const message = createRtcSignalingMessage(`sent-${sendCount}`, { room, toId });
            await hand(message);
            return hasLeft(message) ? 'delivered' : 'refused';
        },
        hasLeft
    };
}
