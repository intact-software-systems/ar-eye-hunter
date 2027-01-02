import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

import { ROOM_VIEWING_UNAVAILABLE_CLOSE, WatchedRoomViewing, type RoomViewer } from './watched-room-viewing.ts';

/** The viewers that one viewing has at one process at most. */
export const ROOM_VIEWING_MAX_VIEWERS = 200;

/** The viewers that one process serves at most, over all viewings. */
export const ROOM_VIEWING_MAX_VIEWERS_PER_PROCESS = 1_024;

export namespace RoomViewAudience {
    /** Held from before a viewer's connection is accepted until it is closed. */
    export interface Place {
        join(viewer: RoomViewer): void;
        leave(): void;
    }
}

interface Viewing {
    readonly watched: WatchedRoomViewing;
    places: number;
}

/** The people outside their rooms who watch at this process. Nothing of a viewing stays here once nobody watches it. */
export class RoomViewAudience {
    private readonly dependencies: WatchedRoomViewing.Dependencies;
    private readonly viewings = new Map<string, Viewing>();
    private places = 0;

    constructor(dependencies: WatchedRoomViewing.Dependencies) {
        this.dependencies = dependencies;
    }

    /** Null when the process, or this viewing at it, has no place left. An id that names nothing takes a place too. */
    take(viewingId: string): RoomViewAudience.Place | null {
        const isFull = this.places >= ROOM_VIEWING_MAX_VIEWERS_PER_PROCESS ||
            (this.viewings.get(viewingId)?.places ?? 0) >= ROOM_VIEWING_MAX_VIEWERS;
        return isFull ? null : this.toPlace(viewingId, this.viewings.get(viewingId) ?? this.startWatching(viewingId));
    }

    /** Shows the view to those who watch here, if there are any. */
    show(viewingId: string, view: ApiJsonObject): void {
        this.viewings.get(viewingId)?.watched.show(view);
    }

    stop(): void {
        [...this.viewings.values()].forEach(({ watched }) => watched.end(ROOM_VIEWING_UNAVAILABLE_CLOSE));
    }

    private startWatching(viewingId: string): Viewing {
        const watched = new WatchedRoomViewing(viewingId, this.dependencies, () => this.forget(viewingId, watched));
        const viewing = { watched, places: 0 };
        this.viewings.set(viewingId, viewing);
        void watched.start();
        return viewing;
    }

    private toPlace(viewingId: string, viewing: Viewing): RoomViewAudience.Place {
        let joined: RoomViewer | null = null;
        let hasLeft = false;
        viewing.places++;
        this.places++;
        return {
            join: (viewer) => {
                joined = viewer;
                viewing.watched.join(viewer);
            },
            leave: () => {
                if (hasLeft) {
                    return;
                }
                hasLeft = true;
                viewing.places--;
                this.places--;
                if (joined !== null) {
                    viewing.watched.leave(joined);
                }
                if (viewing.places === 0) {
                    viewing.watched.end(ROOM_VIEWING_UNAVAILABLE_CLOSE);
                }
            }
        };
    }

    private forget(viewingId: string, watched: WatchedRoomViewing): void {
        if (this.viewings.get(viewingId)?.watched === watched) {
            this.viewings.delete(viewingId);
        }
    }
}
