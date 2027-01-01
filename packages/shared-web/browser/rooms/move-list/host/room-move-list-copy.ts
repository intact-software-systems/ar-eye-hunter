import { jsonEquals } from '@shared/repository/state-utils.ts';

import {
    computeRoomMoveListMerge,
    type RoomMoveListMerge,
    type RoomMoveListPart
} from './compute-room-move-list-merge.ts';
import {
    addRoomMoveListEntries,
    getRoomMoveListPosition,
    toRoomMoveListLog,
    type RoomMoveListLog
} from './room-move-list-log.ts';
import type { RoomMoveListTabStorage } from './room-move-list-tab-storage.ts';

/** This browser's copy of the room's list. It keeps every entry it accepted and remembers a contradiction. */
export class RoomMoveListCopy {
    private readonly storage: Pick<RoomMoveListTabStorage, 'read' | 'write'>;
    private readonly changed: () => void;
    private held: RoomMoveListLog | null;
    private contradicted: readonly RoomMoveListLog.Entry[] = [];

    constructor(storage: Pick<RoomMoveListTabStorage, 'read' | 'write'>, changed: () => void) {
        this.storage = storage;
        this.changed = changed;
        this.held = storage.read();
    }

    get log(): RoomMoveListLog | null {
        return this.held;
    }

    get position(): RoomMoveListLog.Position | null {
        return getRoomMoveListPosition(this.held);
    }

    /** Accepted entries of the current list that its host no longer has; empty until that happens. */
    get lost(): readonly RoomMoveListLog.Entry[] {
        return this.contradicted;
    }

    /** Adds what this browser accepts as the host. */
    add(entries: readonly RoomMoveListLog.Entry[]): void {
        this.store(
            this.held === null || entries[0].change.kind === 'opening'
                ? toRoomMoveListLog(entries)
                : addRoomMoveListEntries(this.held, entries),
            []
        );
    }

    /** Adds what another browser sent. Throws on entries that cannot follow one another. */
    merge(part: RoomMoveListPart, prevails: 'sender' | 'later'): RoomMoveListMerge['status'] {
        const { status, log, dropped } = computeRoomMoveListMerge({ own: this.held, part, prevails });
        if (log !== null && log !== this.held) {
            this.store(log, dropped.filter(({ change }) => change.kind !== 'host' && change.kind !== 'successor'));
        }
        return status;
    }

    private store(next: RoomMoveListLog, dropped: readonly RoomMoveListLog.Entry[]): void {
        const previous = this.held;
        const stillLost = previous?.digests[0] === next.digests[0]
            ? this.contradicted.filter((lost) => !next.entries.some((entry) => jsonEquals(entry, lost)))
            : [];
        this.held = next;
        this.contradicted = dropped.length > 0 ? dropped : stillLost;
        this.storage.write(next);
        this.changed();
    }
}
