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
import type { SessionViewObservers } from '@shared/services/ws-queue-box-server/session-view-observers.ts';

import type { RoomViewingReader } from './room-viewing-reader.ts';

/** The least time between two checks of one viewing, however often its room changes. */
const MIN_CHECK_INTERVAL_MS = 250;

const PAUSED_FRAME = toFrame({ kind: 'paused' });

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
    private newestView: string | null = null;
    /** When the viewers last got a view, or had the viewing paused or not followed yet. */
    private quietSinceMs: number;
    private stopFollowing = (): void => {};

    constructor(viewingId: string, dependencies: WatchedRoomViewing.Dependencies, onEnded: () => void) {
        this.viewingId = viewingId;
        this.dependencies = dependencies;
        this.onEnded = onEnded;
        this.quietSinceMs = dependencies.timers.nowMs();
        this.checks = new ThrottledFlush(
            { timers: dependencies.timers, write: () => this.check() },
            { minIntervalMs: MIN_CHECK_INTERVAL_MS, firstMarkDelayMs: 0 }
        );
    }

    async start(): Promise<void> {
        try {
            const roomRef = await this.dependencies.reader.findRoom(this.viewingId, () => this.standing !== 'ended');
            if (this.standing === 'ended') {
                return;
            }
            if (roomRef === null) {
                this.end(ROOM_VIEWING_ENDED_CLOSE);
                return;
            }
            await this.follow(roomRef);
        }
        catch {
            // The reader has reported it.
            this.end(ROOM_VIEWING_UNAVAILABLE_CLOSE);
        }
    }

    join(viewer: RoomViewer): void {
        if (this.standing === 'ended') {
            viewer.close(this.close.code, this.close.reason);
            return;
        }
        this.viewers.add(viewer);
        if (this.hasNothingToShow()) {
            viewer.write(PAUSED_FRAME);
        }
        else if (this.newestView !== null) {
            viewer.offer(this.newestView);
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
        this.newestView = frame;
        this.quietSinceMs = this.dependencies.timers.nowMs();
        this.viewers.forEach((viewer) => viewer.offer(frame));
    }

    /** Ends the viewing here, for the viewers that are left and for whoever joins it still. */
    end(close: WatchedRoomViewing.Close): void {
        if (this.standing === 'ended') {
            return;
        }
        this.standing = 'ended';
        this.close = close;
        this.newestView = null;
        this.stopFollowing();
        this.onEnded();
        const viewers = [...this.viewers];
        this.viewers.clear();
        viewers.forEach((viewer) => viewer.close(close.code, close.reason));
    }

    private async follow(roomRef: GroupRef): Promise<void> {
        this.roomRef = roomRef;
        // The reader reports a check that fails. The viewers see no view meanwhile: none passes at the sender either.
        const checkSoon = (): void => void this.checks.mark().catch(() => {});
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
            this.quietSinceMs = this.dependencies.timers.nowMs();
        }
        if (this.hasNothingToShow()) {
            this.newestView = null;
            this.viewers.forEach((viewer) => isRepeated ? viewer.offer(PAUSED_FRAME) : viewer.write(PAUSED_FRAME));
        }
    }

    /** While the viewing is paused, and while it is open and no page sends. A viewer's page that is told so stays connected. */
    private hasNothingToShow(): boolean {
        return this.standing === 'paused' ||
            (this.standing === 'open' &&
                this.quietSinceMs + ROOM_VIEW_SILENCE_MS <= this.dependencies.timers.nowMs());
    }
}

function toFrame(frame: RoomViewingFrame): string {
    return JSON.stringify(frame);
}
