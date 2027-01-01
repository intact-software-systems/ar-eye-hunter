import type {
    RallarFacade,
    RallarMessage,
    RallarTopicSubscription,
    RallarTypedMessageChannel
} from '@shared-web/browser/rallar.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';

import { toGuestMessageChannel, type GuestMessage } from '../audience/guest-message.ts';
import { CheerFeed } from '../cheers/cheer-feed.ts';
import { enterStage } from '../connection/enter-stage.ts';
import { StageConnection } from '../connection/stage-connection.ts';
import { acceptsShow } from '../show/accepts-show.ts';
import { decodeShowState, type ShowState } from '../show/show-state.ts';
import { SHOW_TOPIC_ID, toShowChannel } from '../show/show-topic.ts';
import { MessagesToHost } from './messages-to-host.ts';

export namespace ShowFollower {
    export interface State {
        readonly displayName: string;
        /** The newest state the host sent; undefined until the first one arrives. */
        readonly show: ShowState | undefined;
        readonly isHostHere: boolean;
        /** What this guest told the host. */
        readonly told: MessagesToHost.Kept;
        readonly connection: StageConnection.State;
    }

    export interface Input {
        readonly rallar: RallarFacade;
        readonly roomRef: GroupRef;
        readonly principalId: string;
        changed(): void;
    }
}

/** A guest's or the big screen's view of the show: it subscribes as soon as the host has given the right to. */
export class ShowFollower {
    readonly cheers: CheerFeed;
    readonly toHost: MessagesToHost;
    private readonly input: ShowFollower.Input;
    private readonly channel: RallarTypedMessageChannel<ApiJsonObject>;
    private readonly connection: StageConnection;
    private readonly subscriptions = new SubscriptionScope();
    private subscription: RallarTopicSubscription | undefined;
    private show: ShowState | undefined;
    private displayName = '';
    private isHostHere = true;
    private serverLeadMs = 0;

    constructor(input: ShowFollower.Input) {
        this.input = input;
        this.channel = input.rallar.messages.room<ApiJsonObject>(toShowChannel(input.roomRef));
        this.cheers = new CheerFeed(input.rallar, input.roomRef);
        this.toHost = new MessagesToHost({
            channel: input.rallar.messages.room<GuestMessage>(toGuestMessageChannel(input.roomRef)),
            roomId: input.roomRef.groupId,
            changed: () => input.changed()
        });
        this.connection = new StageConnection({
            ws: input.rallar.ws,
            enterRoom: (signal) => this.enterRoom(signal),
            changed: () => this.followRoom()
        });
    }

    start(): void {
        this.cheers.start();
        this.subscriptions
            .add(() => this.connection.stop())
            .add(() => void this.subscription?.unsubscribe())
            .add(() => this.cheers.stop())
            .add(() => this.toHost.stop())
            .add(this.input.rallar.rooms.onChange(() => this.followRoom(), { emitCurrent: false }));
        this.connection.enter();
    }

    stop(): void {
        this.subscriptions.unsubscribe();
    }

    reconnect(): void {
        this.connection.enter();
    }

    getState(): ShowFollower.State {
        return {
            displayName: this.displayName,
            show: this.show,
            isHostHere: this.isHostHere,
            told: this.toHost.getKept(),
            connection: this.connection.getState()
        };
    }

    /** The time of the server as the last connection told it; the clock of the device until then. */
    readServerNowMs(): number {
        return Date.now() + this.serverLeadMs;
    }

    private async enterRoom(signal: AbortSignal): Promise<void> {
        const { rallar, roomRef } = this.input;
        await enterStage(rallar, roomRef, signal);
        const serverNow = rallar.advanced.middleware().serverTime.readWindow().right;
        if (serverNow !== undefined) {
            this.serverLeadMs = serverNow.latestEpochMs - Date.now();
        }
    }

    private followRoom(): void {
        const session = this.input.rallar.rooms.session(this.input.roomRef);
        const room = session.snapshot();
        let hostSessionIds: readonly string[] = [];
        if (room !== undefined && this.connection.getState().kind === 'here') {
            hostSessionIds = room.activeSessions
                .filter(({ principalId, status }) => principalId === room.group.ownerPrincipalId && status === 'active')
                .map(({ sessionId }) => sessionId);
            this.isHostHere = hostSessionIds.length > 0;
            this.displayName = room.members.find(({ principalId }) => principalId === this.input.principalId)
                ?.guestLease?.displayName ?? this.displayName;
            // A subscription ends with the connection, so the page subscribes again after every return.
            const status = this.subscription?.status();
            if (session.topicRole(SHOW_TOPIC_ID) === 'subscriber' && status !== 'active' && status !== 'pending') {
                this.subscription = this.channel.subscribe((payload, message) => this.receive(payload, message));
            }
        }
        this.toHost.follow({ scene: this.show?.scene, hostSessionIds });
        this.input.changed();
    }

    private receive(payload: ApiJsonObject, { senderId, raw }: RallarMessage<ApiJsonObject>): void {
        const received = decodeShowState(payload);
        const room = this.input.rallar.rooms.session(this.input.roomRef).snapshot();
        if (received === undefined || room === undefined) {
            return;
        }
        if (acceptsShow({ shown: this.show, received, senderId, messageRoom: readALTargetGroupRef(raw) }, room)) {
            this.show = received;
            this.followRoom();
        }
    }
}
