import { isPresentRoomPlayer } from '@shared/api/group-presence/present-room-players.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import { toObservedRoomPresence } from '../../../state-read/to-observed-room-presence.ts';
import type { GroupSnapshot } from '../../room-group-state-translation.ts';
import { joinRoomMoveListParts, type CollectedRoomMoveListPart } from './compute-room-move-list-merge.ts';
import type { RoomMoveListCopy } from './room-move-list-copy.ts';
import type { RoomMoveListFrame } from './room-move-list-frame.ts';
import { toRoomMoveListRoute, type RoomMoveListLink } from './room-move-list-link.ts';

const ASK_AGAIN_MS = 1_000;
/** How long a new host waits for a browser that says nothing, counted from its start or the last list that came. */
const SILENCE_MS = 5_000;

export namespace RoomMoveListGathering {
    export interface Dependencies {
        readonly room: GroupRef;
        readonly epoch: number;
        readonly copy: RoomMoveListCopy;
        readonly link: Pick<RoomMoveListLink, 'send'>;
        readonly timers: Timers;
        readonly readSnapshot: () => GroupSnapshot | undefined;
        readonly nowEpochMs: () => number | undefined;
        /** The sessions of the other browsers in the room. */
        readonly readSessionIds: () => readonly string[];
        /** Every browser answered, or those that did not are silent. */
        readonly finished: () => void;
    }
}

/** Collects what the other browsers hold before a host begins, and adds what was written later than its own copy. */
export class RoomMoveListGathering {
    private readonly dependencies: RoomMoveListGathering.Dependencies;
    private readonly asked = new Set<string>();
    private readonly answered = new Set<string>();
    /** What came of each list that needs several frames. */
    private readonly collected = new Map<string, CollectedRoomMoveListPart>();
    /** The browsers whose whole list came. What one of them still claims to have beyond it does not exist. */
    private readonly given = new Set<string>();
    private lastPartAtMs = 0;
    private cancelAsk: (() => void) | null = null;

    constructor(dependencies: RoomMoveListGathering.Dependencies) {
        this.dependencies = dependencies;
    }

    start(): void {
        this.lastPartAtMs = this.dependencies.timers.nowMs();
        this.answered.clear();
        this.askRest(1);
    }

    stop(): void {
        this.cancelAsk?.();
    }

    /** A list is taken once, from a present player only, with a seat in the list this browser knows. */
    takesListFrom(sessionId: string): boolean {
        const { copy, room, readSnapshot, nowEpochMs } = this.dependencies;
        const snapshot = readSnapshot();
        const now = nowEpochMs();
        const principalId = snapshot?.activeSessions.find((session) => session.sessionId === sessionId)?.principalId;
        return !this.given.has(sessionId) && snapshot !== undefined && now !== undefined && principalId !== undefined &&
            isPresentRoomPlayer(
                toObservedRoomPresence(snapshot, now),
                { roomRef: room, principalId, sessionId },
                now
            ) &&
            copy.log?.list.seats.some((seat) => seat.principalId === principalId) !== false;
    }

    /** Asks for what comes after the own copy, or after the parts that came of a longer list. */
    ask(address: RoomMoveListLink.Address): void {
        const { link, epoch, copy } = this.dependencies;
        this.asked.add(address.sessionId);
        const have = this.collected.get(address.sessionId)?.end ?? copy.position;
        link.send({ kind: 'have', epoch, have, asks: true }, address);
    }

    /** The browser has nothing this one lacks. */
    settle(sessionId: string): void {
        this.answered.add(sessionId);
        this.finishOnceAnswered();
    }

    receivePart(part: RoomMoveListFrame.Part, from: RoomMoveListLink.Address): void {
        const { copy, epoch } = this.dependencies;
        const { sessionId } = from;
        const collected = joinRoomMoveListParts(this.collected.get(sessionId) ?? null, part);
        if (collected === null || !this.asked.has(sessionId)) {
            return;
        }
        this.lastPartAtMs = this.dependencies.timers.nowMs();
        this.collected.delete(sessionId);
        if (!this.takesListFrom(sessionId)) {
            return this.settle(sessionId);
        }
        const isWithinEpoch = part.entries.every((entry) => entry.epoch <= epoch);
        if (isWithinEpoch && collected.hasMore) {
            this.collected.set(sessionId, collected);
            return this.ask(from);
        }
        // Before the merge, which throws on a broken list: that one counts as given too.
        this.given.add(sessionId);
        if (isWithinEpoch && copy.merge(collected, 'later') === 'gap') {
            this.given.delete(sessionId);
            return this.ask(from);
        }
        this.settle(sessionId);
    }

    private askRest(attempt: number): void {
        if (this.finishOnceAnswered()) {
            return;
        }
        this.dependencies.readSessionIds()
            .filter((sessionId) => !this.answered.has(sessionId))
            .forEach((sessionId) => this.ask({ sessionId, route: toRoomMoveListRoute(attempt) }));
        this.cancelAsk?.();
        this.cancelAsk = this.dependencies.timers.schedule(() => this.askRest(attempt + 1), ASK_AGAIN_MS);
    }

    private finishOnceAnswered(): boolean {
        const silentMs = this.dependencies.timers.nowMs() - this.lastPartAtMs;
        const isAnswered = this.dependencies.readSessionIds().every((sessionId) => this.answered.has(sessionId));
        if (!isAnswered && silentMs < SILENCE_MS) {
            return false;
        }
        this.stop();
        this.dependencies.finished();
        return true;
    }
}
