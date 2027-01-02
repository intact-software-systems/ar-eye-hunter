import { readALTargetGroupRef, type ALMessage } from '../../al-contracts/al-contract.ts';
import { AppTopics } from '../../api/api-config.ts';
import type { GroupRef } from '../../api/group-types.ts';
import { decodeViewInvalidationMessage } from '../../api/views/view-invalidation.ts';

/** What changed of a room: its members and their presence, or one of the views that the room keeps. */
export type ObservedRoomChange = 'members' | 'guest-booking' | 'room-viewing';

interface RoomObserver {
    readonly changes: readonly ObservedRoomChange[];
    readonly listener: () => void;
}

interface ObservedChange {
    readonly room: GroupRef;
    readonly change: ObservedRoomChange;
}

/** Observers that have no admitted room session. Their only delivery is a redacted reread hint. */
export class SessionViewObservers {
    private readonly observers = new Map<string, Set<RoomObserver>>();

    subscribe(room: GroupRef, changes: readonly ObservedRoomChange[], listener: () => void): () => void {
        const key = toRoomKey(room);
        const observer = { changes, listener };
        const observersOfRoom = this.observers.get(key) ?? new Set<RoomObserver>();
        observersOfRoom.add(observer);
        this.observers.set(key, observersOfRoom);
        return () => {
            if (observersOfRoom.delete(observer) && observersOfRoom.size === 0) {
                this.observers.delete(key);
            }
        };
    }

    /** Whether a committed message of this topic could tell an observer anything, without decoding the message. */
    takesTopic(topicId: string): boolean {
        return this.observers.size > 0 &&
            (topicId === AppTopics.viewInvalidated || topicId === AppTopics.groupStateEvent);
    }

    acceptCommitted(message: ALMessage): void {
        const observed = this.takesTopic(message.route.topicId) ? toObservedChange(message) : undefined;
        if (observed === undefined) {
            return;
        }
        for (const { changes, listener } of this.observers.get(toRoomKey(observed.room)) ?? []) {
            if (changes.includes(observed.change)) {
                listener();
            }
        }
    }

    resync(): void {
        this.observers.forEach((observersOfRoom) => observersOfRoom.forEach(({ listener }) => listener()));
    }
}

function toObservedChange(message: ALMessage): ObservedChange | undefined {
    if (message.route.topicId === AppTopics.groupStateEvent) {
        const room = readALTargetGroupRef(message);
        return room && { room, change: 'members' };
    }
    const notice = decodeViewInvalidationMessage(message);
    return notice.resource === 'guest-booking' || notice.resource === 'room-viewing'
        ? { room: { ...notice.scope, groupId: notice.groupId }, change: notice.resource }
        : undefined;
}

function toRoomKey({ applicationId, workspaceId, groupId }: GroupRef): string {
    return JSON.stringify([applicationId, workspaceId, groupId]);
}
