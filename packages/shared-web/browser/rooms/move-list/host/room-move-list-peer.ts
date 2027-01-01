import type { Timers } from '@shared/resilience/timers.ts';

import { computeRoomMoveListPart } from './compute-room-move-list-merge.ts';
import type { RoomMoveListCopy } from './room-move-list-copy.ts';
import type { RoomMoveListDirector } from './room-move-list-director.ts';
import type { RoomMoveListFrame } from './room-move-list-frame.ts';
import { toRoomMoveListRoute, type RoomMoveListLink } from './room-move-list-link.ts';
import { isLaterRoomMoveListPosition } from './room-move-list-log.ts';

const FIRST_ASK_AGAIN_MS = 1_000;
const ASKS = 6;

export namespace RoomMoveListPeer {
    export interface Dependencies {
        readonly host: RoomMoveListDirector.Host;
        readonly copy: RoomMoveListCopy;
        readonly link: Pick<RoomMoveListLink, 'send'>;
        readonly timers: Timers;
        /** The host does not answer. */
        readonly unanswered: () => void;
    }
}

/** Follows the host of one appointment: keeps what it sends, confirms it, and gives it what a new host may lack. */
export class RoomMoveListPeer {
    private readonly dependencies: RoomMoveListPeer.Dependencies;
    private hasHeard = false;
    private asked = 0;
    private cancelAsk: (() => void) | null = null;

    constructor(dependencies: RoomMoveListPeer.Dependencies) {
        this.dependencies = dependencies;
    }

    /** Whether the host has sent the list since its appointment, so that this copy is the room's list. */
    get isCurrent(): boolean {
        return this.hasHeard;
    }

    /** Asks for what this browser lacks until the host answers, or too often in vain. */
    ask(): void {
        this.hasHeard = false;
        this.asked = 0;
        this.askAgain('direct');
    }

    stop(): void {
        this.cancelAsk?.();
    }

    receiveHave({ have }: RoomMoveListFrame.Have, route: RoomMoveListLink.Route): void {
        const { copy } = this.dependencies;
        if (isLaterRoomMoveListPosition(copy.position, have)) {
            this.send({ kind: 'part', epoch: this.epoch, ...computeRoomMoveListPart(copy.log, have) }, route);
        }
        else {
            this.confirm(false, route);
        }
    }

    receivePart(part: RoomMoveListFrame.Part, route: RoomMoveListLink.Route): void {
        this.cancelAsk?.();
        const status = this.dependencies.copy.merge(part, 'sender');
        if (status === 'gap' || part.hasMore) {
            this.asked = 0;
            this.askAgain(route);
            return;
        }
        this.hasHeard = true;
        this.confirm(false, route);
    }

    send(frame: RoomMoveListFrame, route: RoomMoveListLink.Route): void {
        this.dependencies.link.send(frame, { sessionId: this.dependencies.host.sessionId, route });
    }

    private get epoch(): number {
        return this.dependencies.host.epoch;
    }

    private confirm(asks: boolean, route: RoomMoveListLink.Route): void {
        this.send({ kind: 'have', epoch: this.epoch, have: this.dependencies.copy.position, asks }, route);
    }

    private askAgain(route: RoomMoveListLink.Route): void {
        this.cancelAsk?.();
        if (this.asked === ASKS) {
            this.dependencies.unanswered();
            return;
        }
        this.confirm(true, route);
        this.cancelAsk = this.dependencies.timers.schedule(
            () => this.askAgain(toRoomMoveListRoute(this.asked + 1)),
            FIRST_ASK_AGAIN_MS * 2 ** this.asked
        );
        this.asked += 1;
    }
}
