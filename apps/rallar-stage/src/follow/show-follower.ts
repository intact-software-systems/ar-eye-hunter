import type { RallarFacade, RallarMessage } from '@shared-web/browser/rallar.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';

import { toGuestMessageChannel, type GuestMessage } from '../audience/guest-message.ts';
import { CheerFeed } from '../cheers/cheer-feed.ts';
import { enterStage } from '../connection/enter-stage.ts';
import { StageConnection } from '../connection/stage-connection.ts';
import { acceptsGuestLine, acceptsShow } from '../show/accepts-show.ts';
import { decodeGuestLine, keepNewerLine, toShowWithLine } from '../show/guest-line.ts';
import { decodeShowState, type ShowState } from '../show/show-state.ts';
import { ShowSubscription } from '../show/show-subscription.ts';
import { resolveShowRights, toShowChannel } from '../show/show-topic.ts';
import { MessagesToHost } from './messages-to-host.ts';
import { StageTurn } from './stage-turn.ts';

export namespace ShowFollower {
    export interface State {
        readonly displayName: string;
        /** The newest state the host sent; undefined until the first one arrives. */
        readonly show: ShowState | undefined;
        readonly isHostHere: boolean;
        /** What this guest told the host. */
        readonly told: MessagesToHost.Kept;
        /** Undefined while this guest is not on stage. */
        readonly turn: StageTurn.State | undefined;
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
    readonly turn: StageTurn;
    private readonly input: ShowFollower.Input;
    private readonly hearing: ShowSubscription;
    private readonly connection: StageConnection;
    private readonly subscriptions = new SubscriptionScope();
    private show: ShowState | undefined;
    private displayName = '';
    private isHostHere = true;
    private serverLeadMs = 0;

    constructor(input: ShowFollower.Input) {
        this.input = input;
        const channel = input.rallar.messages.room<ApiJsonObject>(toShowChannel(input.roomRef));
        this.hearing = new ShowSubscription(channel, (payload, message) => this.receive(payload, message));
        this.cheers = new CheerFeed(input.rallar, input.roomRef);
        this.toHost = new MessagesToHost({
            channel: input.rallar.messages.room<GuestMessage>(toGuestMessageChannel(input.roomRef)),
            roomId: input.roomRef.groupId,
            changed: () => input.changed()
        });
        this.turn = new StageTurn({
            channel,
            roomId: input.roomRef.groupId,
            principalId: input.principalId,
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
            .add(() => this.hearing.stop())
            .add(() => this.cheers.stop())
            .add(() => this.toHost.stop())
            .add(() => this.turn.stop())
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
            turn: this.turn.getState(),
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
        let canSend = false;
        if (room !== undefined && this.connection.getState().kind === 'here') {
            hostSessionIds = room.activeSessions
                .filter(({ principalId, status }) => principalId === room.group.ownerPrincipalId && status === 'active')
                .map(({ sessionId }) => sessionId);
            this.isHostHere = hostSessionIds.length > 0;
            this.displayName = room.members.find(({ principalId }) => principalId === this.input.principalId)
                ?.guestLease?.displayName ?? this.displayName;
            canSend = resolveShowRights(session).publish;
            this.hearing.follow(session);
        }
        this.toHost.follow({ scene: this.show?.scene, hostSessionIds });
        this.turn.follow({ scene: this.show?.scene, canSend });
        this.input.changed();
    }

    private receive(payload: ApiJsonObject, { senderId, raw }: RallarMessage<ApiJsonObject>): void {
        const room = this.input.rallar.rooms.session(this.input.roomRef).snapshot();
        if (room === undefined) {
            return;
        }
        const arrival = { shown: this.show, senderId, messageRoom: readALTargetGroupRef(raw) };
        const state = decodeShowState(payload);
        const guestLine = decodeGuestLine(payload);
        if (state && acceptsShow({ ...arrival, received: state }, room)) {
            this.show = keepNewerLine(state, this.show);
            this.followRoom();
        }
        else if (this.show && guestLine && acceptsGuestLine({ ...arrival, received: guestLine }, room)) {
            this.show = toShowWithLine(this.show, guestLine);
            this.followRoom();
        }
    }
}
