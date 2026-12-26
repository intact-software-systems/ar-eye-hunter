import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

import type { RallarStateCacheReadPort } from '../../state-cache/rallar-state-store.ts';
import type { GroupRef, GroupSnapshot } from '../room-group-state-translation.ts';
import type { RoomAbsences } from './room-absences.ts';

export namespace KeptRoom {
    export interface Input {
        readonly readSession: () => AuthSession | undefined;
        readonly absences: Pick<RoomAbsences, 'isInRoom'>;
        readonly stateCache: Pick<RallarStateCacheReadPort, 'findLastGroupSnapshotByRef'>;
        readonly findSnapshot: (room: GroupRef) => GroupSnapshot | undefined;
        readonly wasSnapshotObserved: (room: GroupRef) => boolean;
    }
}

/** The room a page still shows once its snapshot expired, until the server answers (D1363). */
export class KeptRoom {
    private readonly input: KeptRoom.Input;
    private lastShown: GroupSnapshot | undefined;

    constructor(input: KeptRoom.Input) {
        this.input = input;
    }

    recordShown(snapshot: GroupSnapshot | undefined): void {
        this.lastShown = snapshot;
    }

    /**
     * The last snapshot the page knew of the room it is to return to, once the cache holds none and while the page is
     * still to be in that room. An expired snapshot lists an ended presence for good, so a room the page was refused or
     * asked to leave is not kept.
     */
    find(returningRoom: GroupRef | undefined): GroupSnapshot | undefined {
        const session = this.input.readSession();
        if (
            !returningRoom || this.input.findSnapshot(returningRoom) ||
            !this.input.absences.isInRoom(undefined, session, returningRoom)
        ) {
            return undefined;
        }
        const lastKnown = this.findLastKnownSnapshot(returningRoom);
        return this.input.absences.isInRoom(lastKnown, session, returningRoom) ? lastKnown : undefined;
    }

    /**
     * The cache keeps an expired snapshot until it is removed. A new connection starts with an empty cache, which never
     * held the room: until it does, the room is as the page last reported it.
     */
    private findLastKnownSnapshot(room: GroupRef): GroupSnapshot | undefined {
        if (this.input.wasSnapshotObserved(room)) {
            return this.input.stateCache.findLastGroupSnapshotByRef(room);
        }
        return this.lastShown && isSameGroupRef(this.lastShown.group, room) ? this.lastShown : undefined;
    }
}
