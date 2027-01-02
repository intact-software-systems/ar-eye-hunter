import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    ROOM_VIEW_SILENCE_MS,
    ROOM_VIEWING_ENDED_CLOSE,
    ROOM_VIEWING_PAUSED_REPEAT_MS,
    type RoomViewingFrame
} from '@shared/api/room-viewing/room-view.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { ThrottledFlush } from '@shared/resilience/timing/throttled-flush.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { SessionViewObservers } from '@shared/services/ws-queue-box-server/session-view-observers.ts';

import type { RoomViewingReader } from './room-viewing-reader.ts';

/** The least time between two checks of one viewing, however often its room changes. */
const MIN_CHECK_INTERVAL_MS = 250;

/** For a viewer that this process cannot serve now, which comes back later. */
export const ROOM_VIEWING_UNAVAILABLE_CLOSE = { code: 1013, reason: 'viewing-unavailable' } as const;

/** One connection of somebody who watches. */
export interface RoomViewer {
    /** Takes the frame, or leaves it out while an earlier one is still on its way: a later one makes up for it. */
    offer(frame: string): void;
    write(frame: string): void;
    close(code: number, reason: string): void;
}

export namespace WatchedRoomViewing {
    export interface Dependencies {
        readonly reader: Pick<RoomViewingReader, 'findRoom' | 'readNow' | 'isOpen'>;
        readonly observers: Pick<SessionViewObservers, 'subscribe'>;
        readonly timers: Timers;
    }

    export interface Close {
        readonly code: number;
        readonly reason: string;
    }

    /** `unread` until the first check, and `ended` for good. */
    export type Standing = 'unread' | 'open' | 'paused' | 'ended';
}

/**
 * One viewing that somebody watches at this process, with one check of its room for all its viewers. A check follows each
 * change of the room. No view reaches them while the newest check says that the viewing is not open.
 */
export class WatchedRoomViewing {
    private readonly viewingId: string;
    private readonly dependencies: WatchedRoomViewing.Dependencies;
    private readonly onEnded: () => void;
    private readonly viewers = new Set<RoomViewer>();
    private readonly checks: ThrottledFlush;
    private roomRef: GroupRef | null = null;
    private standing: WatchedRoomViewing.Standing = 'unread';
    private close: WatchedRoomViewing.Close = ROOM_VIEWING_ENDED_CLOSE;
    private newest: { readonly frame: string; readonly atMs: number; } | null = null;
    private isCheckFailing = false;
    private stopFollowing = (): void => {};

    constructor(viewingId: string, dependencies: WatchedRoomViewing.Dependencies, onEnded: () => void) {
        this.viewingId = viewingId;
        this.dependencies = dependencies;
        this.onEnded = onEnded;
        this.checks = new ThrottledFlush(
            { timers: dependencies.timers, write: () => this.check() },
            { minIntervalMs: MIN_CHECK_INTERVAL_MS, firstMarkDelayMs: 0 }
        );
    }

    async start(): Promise<void> {
        try {
            const roomRef = await this.dependencies.reader.findRoom(this.viewingId);
            if (this.standing === 'ended') {
                return;
            }
            if (roomRef === null) {
                this.end(ROOM_VIEWING_ENDED_CLOSE);
                return;
            }
            await this.follow(roomRef);
        }
        catch (error) {
            this.reportFailedCheck(toError(error));
            this.end(ROOM_VIEWING_UNAVAILABLE_CLOSE);
        }
    }

    join(viewer: RoomViewer): void {
        if (this.standing === 'ended') {
            viewer.close(this.close.code, this.close.reason);
            return;
        }
        this.viewers.add(viewer);
        if (this.standing === 'paused') {
            viewer.write(toFrame({ kind: 'paused' }));
        }
        const { newest } = this;
        if (newest !== null && newest.atMs + ROOM_VIEW_SILENCE_MS > this.dependencies.timers.nowMs()) {
            viewer.offer(newest.frame);
        }
    }

    leave(viewer: RoomViewer): void {
        this.viewers.delete(viewer);
    }

    show(view: ApiJsonObject): void {
        if (this.standing !== 'open') {
            return;
        }
        const frame = toFrame({ kind: 'view', view });
        this.newest = { frame, atMs: this.dependencies.timers.nowMs() };
        this.viewers.forEach((viewer) => viewer.offer(frame));
    }

    /** Ends the viewing here, for the viewers that are left and for whoever joins it still. */
    end(close: WatchedRoomViewing.Close): void {
        if (this.standing === 'ended') {
            return;
        }
        this.standing = 'ended';
        this.close = close;
        this.newest = null;
        this.stopFollowing();
        this.onEnded();
        const viewers = [...this.viewers];
        this.viewers.clear();
        viewers.forEach((viewer) => viewer.close(close.code, close.reason));
    }

    private async follow(roomRef: GroupRef): Promise<void> {
        this.roomRef = roomRef;
        const checkSoon = (): void => void this.checks.mark().catch((error) => this.reportFailedCheck(toError(error)));
        const stopObserving = this.dependencies.observers.subscribe(roomRef, ['members', 'room-viewing'], checkSoon);
        const stopRepeating = startRepeating({
            timers: this.dependencies.timers,
            // Also without a notice of a change: a lost one costs at most this long.
            intervalMs: ROOM_VIEWING_PAUSED_REPEAT_MS,
            firstRun: 'after-interval',
            run: checkSoon
        });
        this.stopFollowing = () => {
            stopObserving();
            stopRepeating();
        };
        await this.checks.mark();
    }

    private async check(): Promise<void> {
        if (this.roomRef === null || this.standing === 'ended') {
            return;
        }
        const room = await this.dependencies.reader.readNow(this.roomRef);
        this.isCheckFailing = false;
        if (room?.viewing?.viewingId !== this.viewingId) {
            this.end(ROOM_VIEWING_ENDED_CLOSE);
            return;
        }
        this.turn(this.dependencies.reader.isOpen(room) ? 'open' : 'paused');
    }

    private turn(standing: 'open' | 'paused'): void {
        if (this.standing === 'ended') {
            return;
        }
        const isRepeated = this.standing === standing;
        this.standing = standing;
        if (standing === 'paused') {
            this.newest = null;
            const frame = toFrame({ kind: 'paused' });
            this.viewers.forEach((viewer) => isRepeated ? viewer.offer(frame) : viewer.write(frame));
        }
    }

    /** One line for each time the checks begin to fail. The viewers see no view meanwhile: none passes at the sender either. */
    private reportFailedCheck(error: Error): void {
        if (!this.isCheckFailing) {
            // Database errors may carry complete queries and their bound parameters.
            console.error('Whether a room may be viewed cannot be read; it is read again:', { name: error.name });
        }
        this.isCheckFailing = true;
    }
}

function toFrame(frame: RoomViewingFrame): string {
    return JSON.stringify(frame);
}
