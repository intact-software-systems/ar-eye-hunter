import type { GroupRef } from '@shared/api/group-types.ts';

import { decodeRoomMoveListEntries } from './room-move-list-frame.ts';
import { toRoomMoveListLog, type RoomMoveListLog } from './room-move-list-log.ts';

export namespace RoomMoveListTabStorage {
    export type Port = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

/**
 * This tab's copy of the log, which outlives a reload. Each entry has a key of its own, so one more move writes one
 * small item. A tab that denies or fills its storage keeps the log in memory only; the other browsers still hold it.
 */
export class RoomMoveListTabStorage {
    private readonly storage: RoomMoveListTabStorage.Port;
    private readonly prefix: string;
    private stored: RoomMoveListLog | null = null;

    constructor(storage: RoomMoveListTabStorage.Port, room: GroupRef, principalId: string) {
        this.storage = storage;
        this.prefix = ['rallar-room-move-list', room.applicationId, room.workspaceId, room.groupId, principalId]
            .map(encodeURIComponent).join(':');
    }

    read(): RoomMoveListLog | null {
        try {
            const { first, last } = JSON.parse(this.storage.getItem(this.prefix) ?? '{"first":1,"last":0}');
            const entries = decodeRoomMoveListEntries(
                Array.from(
                    { length: last - first + 1 },
                    (_, index) => JSON.parse(this.storage.getItem(this.toKey(first + index)) ?? 'null')
                )
            );
            this.stored = entries.length === 0 ? null : toRoomMoveListLog(entries);
            return this.stored;
        }
        catch {
            return null;
        }
    }

    /** Writes the entries the tab lacks, and last the range that makes them count. */
    write(next: RoomMoveListLog): void {
        const previous = this.stored;
        const kept = countSharedEntries(previous, next);
        try {
            next.entries.slice(kept).forEach((entry) =>
                this.storage.setItem(this.toKey(entry.revision), JSON.stringify(entry))
            );
            const range = { first: next.entries[0].revision, last: next.entries.at(-1)!.revision };
            this.storage.setItem(this.prefix, JSON.stringify(range));
            previous?.entries.slice(kept)
                .filter(({ revision }) => revision < range.first || revision > range.last)
                .forEach(({ revision }) => this.storage.removeItem(this.toKey(revision)));
            this.stored = next;
        }
        catch {
            // The range still names the last whole log that fitted.
        }
    }

    private toKey(revision: number): string {
        return `${this.prefix}:${revision}`;
    }
}

function countSharedEntries(previous: RoomMoveListLog | null, next: RoomMoveListLog): number {
    let count = previous?.digests.length ?? 0;
    while (count > 0 && previous?.digests[count - 1] !== next.digests[count - 1]) {
        count -= 1;
    }
    return count;
}
