import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

import { toAuthSessionKey } from '../../auth/to-auth-session-key.ts';
import type { GroupRef } from '../room-group-state-translation.ts';

/**
 * The rooms this page entered and has not left, for its current session. Only the page's own entries add a room, so a
 * membership or presence made elsewhere never does. Each entry is its own object: entering a room again replaces the
 * earlier entry, and work that still holds the earlier one can tell that it is obsolete.
 */
export class EnteredRooms {
    private readonly readSession: () => AuthSession | undefined;
    private readonly leaveListeners = new Set<() => void>();
    private entries: Readonly<{ session: string; rooms: readonly GroupRef[]; }> | undefined;

    constructor(readSession: () => AuthSession | undefined) {
        this.readSession = readSession;
    }

    list(): readonly GroupRef[] {
        const session = this.readSession();
        return session && this.entries?.session === toAuthSessionKey(session) ? this.entries.rooms : [];
    }

    find(room: GroupRef | undefined): GroupRef | undefined {
        return room && this.list().find((entered) => isSameGroupRef(entered, room));
    }

    /** Tells when the page left a room, which need not change a snapshot. */
    onLeave(listener: () => void): () => void {
        this.leaveListeners.add(listener);
        return () => this.leaveListeners.delete(listener);
    }

    enter({ applicationId, workspaceId, groupId }: GroupRef): void {
        const session = this.readSession();
        if (!session) {
            return;
        }
        const room: GroupRef = { applicationId, workspaceId, groupId };
        this.entries = {
            session: toAuthSessionKey(session),
            rooms: [...this.list().filter((entered) => !isSameGroupRef(entered, room)), room]
        };
    }

    /** False when the page was not in the room. The session is not read: a page that has none can leave. */
    leave(room: GroupRef): boolean {
        const rooms = this.entries?.rooms.filter((entered) => !isSameGroupRef(entered, room));
        if (!this.entries || !rooms || rooms.length === this.entries.rooms.length) {
            return false;
        }
        this.entries = { ...this.entries, rooms };
        this.notifyLeave();
        return true;
    }

    /** The rooms it left. Also when the session cannot be read just now: its rooms must not reappear once it can. */
    leaveAll(): readonly GroupRef[] {
        const left = this.entries?.rooms ?? [];
        this.entries = undefined;
        this.notifyLeave();
        return left;
    }

    private notifyLeave(): void {
        [...this.leaveListeners].forEach((listener) => listener());
    }
}
