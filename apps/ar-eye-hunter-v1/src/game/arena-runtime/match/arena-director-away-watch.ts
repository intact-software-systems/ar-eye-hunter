import { rallar } from '@shared-web/browser/rallar.ts';
import {
    isRallarGroupDirectorSessionActive,
    readRallarGroupDirectorFromSnapshot
} from '@shared/api/group-director.ts';
import type { Timers } from '@shared/resilience/timers.ts';

interface SilentDirector {
    readonly roomId: string;
    readonly epoch: number;
    readonly sinceMs: number;
}

/**
 * Whether the arena has no director: it names none, its seat was recorded lost, the room's presence no longer holds the
 * appointed session, whose page disconnected or whose presence lease expired, or the appointed session stayed in the
 * presence without a fresh heartbeat for one heartbeat TTL after this page first read it stale, a page that froze or
 * lost its relay. Only a page that places the server's time judges: without it a page reads no director as active
 * (`BrowserDirectorStatusRuntime`) and the room it holds may be stale, and an owner page could otherwise take a director
 * still in the room (an owner or admin may appoint over a live director). The grace counts from this page's own first
 * stale read, so a page that loaded after the director's last heartbeat waits for the next one, and only while this
 * page's socket is open: a director's heartbeats reach its players on the socket first (`sendHeartbeat`), so a page
 * whose socket is down reads every director as silent, and it counts again from its first stale read once it reopens.
 */
export class ArenaDirectorAwayWatch {
    private readonly timers: Timers;
    private silent: SilentDirector | undefined;

    constructor(timers: Timers) {
        this.timers = timers;
    }

    isAway(roomId: string): boolean {
        const { currentRoom, currentRoomRef } = rallar.rooms.state();
        if (!currentRoom || currentRoomRef?.groupId !== roomId || rallar.deadlineAfter(0) === undefined) {
            this.silent = undefined;
            return false;
        }
        const appointment = readRallarGroupDirectorFromSnapshot(currentRoom);
        if (!isRallarGroupDirectorSessionActive(currentRoom, appointment)) {
            return true;
        }
        const status = rallar.director.status(roomId);
        if (!appointment || status.isDirector || status.isFresh || !rallar.ws.status().isOpen) {
            this.silent = undefined;
            return false;
        }
        const nowMs = this.timers.nowMs();
        const silent = this.silent;
        if (silent?.roomId !== roomId || silent.epoch !== appointment.epoch) {
            this.silent = { roomId, epoch: appointment.epoch, sinceMs: nowMs };
            return false;
        }
        return nowMs - silent.sinceMs >= appointment.heartbeatTtlMs;
    }
}
