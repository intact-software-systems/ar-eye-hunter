import type { Cursor } from '../channels/room-protocol.ts';
import { lifetime } from './pointer-markers.ts';
import type { RoomPointers } from './room-pointers.ts';

const retryMs = 80;

/** The markers this page is to send, once the drawing leaves room for them: the newest for each recipient. */
export class WaitingMarkers {
    private readonly room: RoomPointers.Dependencies;
    private readonly publish: (cursor: Cursor, recipient?: string) => void;
    /** They go out in this order. A newer one takes the place of the one before it, so that everyone has their turn. */
    private readonly waiting = new Map<string | undefined, { readonly cursor: Cursor; readonly until: number; }>();
    private cancelRetry?: () => void;
    constructor(room: RoomPointers.Dependencies, publish: (cursor: Cursor, recipient?: string) => void) {
        this.room = room;
        this.publish = publish;
    }

    /** Without a recipient it is for the whole room. */
    show(cursor: Cursor, recipient?: string) {
        const { own, director } = this.room.identity;
        if (own !== director) {
            // Only their own markers wait at a guest, for the board and for the scene: the newest goes out last.
            this.waiting.delete(recipient);
        }
        this.waiting.set(recipient, { cursor, until: this.room.now() + lifetime });
        if (!this.cancelRetry) {
            this.send();
        }
    }

    clear() {
        this.cancelRetry?.();
        this.cancelRetry = undefined;
        this.waiting.clear();
    }

    private send() {
        for (const [recipient, { cursor, until }] of this.waiting) {
            if (this.room.now() < until) {
                if (!this.room.document.updates.admitsMarker()) {
                    this.cancelRetry = this.room.timers.schedule(() => {
                        this.cancelRetry = undefined;
                        this.send();
                    }, retryMs);
                    return;
                }
                this.publish(cursor, recipient);
            }
            this.waiting.delete(recipient);
        }
    }
}
