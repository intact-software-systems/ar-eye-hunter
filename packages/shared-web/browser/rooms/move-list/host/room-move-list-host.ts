import type { GroupRef } from '@shared/api/group-types.ts';
import { isPresentRoomPlayer } from '@shared/api/room-move-lists/present-room-players.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import type { GroupSnapshot } from '../../room-group-state-translation.ts';
import { computeHostedRoomMoveListChange } from './compute-hosted-room-move-list-change.ts';
import { findAcceptedRoomMove } from './find-accepted-room-move.ts';
import { joinRoomMoveListParts, type CollectedRoomMoveListPart } from './join-room-move-list-parts.ts';
import type { RoomMoveListCopy } from './room-move-list-copy.ts';
import type { RoomMoveListDirector } from './room-move-list-director.ts';
import { RoomMoveListFollowers } from './room-move-list-followers.ts';
import type { RoomMoveListFrame } from './room-move-list-frame.ts';
import { toRoomMoveListRoute, type RoomMoveListLink } from './room-move-list-link.ts';
import { endsWithoutItsHost, isLaterRoomMoveListPosition, type RoomMoveListLog } from './room-move-list-log.ts';
import { toObservedRoomPresence } from './to-observed-room-presence.ts';

const GATHER_AGAIN_MS = 1_000;
/** How long a new host waits for a browser that says nothing, counted from the last answer of any. */
const GATHER_SILENCE_MS = 5_000;
const KEPT_ANSWERS = 256;

export namespace RoomMoveListHost {
    export interface Dependencies {
        readonly room: GroupRef;
        readonly epoch: number;
        readonly self: RoomMoveListDirector.Seat;
        readonly copy: RoomMoveListCopy;
        readonly link: Pick<RoomMoveListLink, 'send'>;
        readonly timers: Timers;
        readonly readSnapshot: () => GroupSnapshot | undefined;
        readonly nowEpochMs: () => number | undefined;
        /** The host became ready to take changes. */
        readonly served: () => void;
        /** The host became ready, or another browser confirmed what it holds. */
        readonly changed: () => void;
    }

    export type Request = Pick<RoomMoveListFrame.Change, 'requestId' | 'change'>;

    export interface JudgeInput extends Request {
        readonly player: RoomMoveListDirector.Seat;
    }

    /** `outcome` is null when the request ID already belongs to another change. */
    export interface Answer {
        readonly outcome: RoomMoveListChange.Outcome | null;
        /** Whether the change is an entry of the list, which then is the player's answer. */
        readonly isInList: boolean;
        /** Whether this call added an entry, which then went to the room. */
        readonly isPublished: boolean;
    }
}

interface KeptAnswer {
    readonly change: RoomMoveListChange;
    readonly outcome: RoomMoveListChange.Outcome;
}

/**
 * Runs the list under one appointment. It first collects what the other browsers hold, then judges each change with the
 * shared rule, writes it to its own copy and sends it to the room.
 */
export class RoomMoveListHost {
    readonly followers: RoomMoveListFollowers;
    private readonly dependencies: RoomMoveListHost.Dependencies;
    private readonly answers = new Map<string, KeptAnswer>();
    private readonly asked = new Set<string>();
    private readonly gathered = new Set<string>();
    /** What came of each list that needs several frames. */
    private readonly collected = new Map<string, CollectedRoomMoveListPart>();
    private phase: 'gathering' | 'serving' | 'handing-over' | 'stopped' = 'gathering';
    private lastAnswerAtMs: number;
    private cancelGather: (() => void) | null = null;

    constructor(dependencies: RoomMoveListHost.Dependencies) {
        this.dependencies = dependencies;
        this.lastAnswerAtMs = dependencies.timers.nowMs();
        this.followers = new RoomMoveListFollowers({
            epoch: dependencies.epoch,
            copy: dependencies.copy,
            link: dependencies.link,
            timers: dependencies.timers,
            readSessionIds: () => this.readOtherSessionIds(),
            confirmed: dependencies.changed
        });
    }

    get isServing(): boolean {
        return this.phase === 'serving';
    }

    start(): void {
        this.readOtherSessionIds().forEach((sessionId) => this.ask({ sessionId, route: toRoomMoveListRoute(1) }));
        this.gather(2);
    }

    stop(): void {
        this.phase = 'stopped';
        this.cancelGather?.();
        this.followers.stop();
    }

    /** Takes no further change and names the player who shall host next. */
    startHandOver(successorPrincipalId: string): void {
        this.phase = 'handing-over';
        this.nameSuccessor(successorPrincipalId);
    }

    /** Hosts on after a hand-over that did not come about. */
    cancelHandOver(): void {
        if (this.phase === 'handing-over') {
            this.phase = 'serving';
            this.nameSuccessor(null);
        }
    }

    /** Browsers came or left. While it gathers, a host asks each of them anyway. */
    observeRoom(): void {
        if (this.isServing) {
            this.followers.observeSessions();
        }
    }

    receive(frame: RoomMoveListFrame, from: RoomMoveListLink.Address): void {
        switch (frame.kind) {
            case 'have':
                return this.receiveHave(frame, from);
            case 'part':
                return this.receivePart(frame, from);
            case 'change':
                return this.receiveChange(frame, from);
            case 'answer':
                return;
        }
    }

    private receiveHave({ have, asks }: RoomMoveListFrame.Have, from: RoomMoveListLink.Address): void {
        this.lastAnswerAtMs = this.dependencies.timers.nowMs();
        this.followers.confirm(from.sessionId, have);
        if (isLaterRoomMoveListPosition(have, this.dependencies.copy.position) && this.takesListFrom(from.sessionId)) {
            this.ask(from);
            this.gatherAgain();
        }
        else if (this.phase === 'gathering') {
            this.gathered.add(from.sessionId);
            this.serveOnceGathered();
        }
        else if (asks) {
            this.followers.sendNext(from);
        }
    }

    /** A browser this host asked gives what this one lacks. Once the host runs the list, no other browser changes it. */
    private receivePart(part: RoomMoveListFrame.Part, from: RoomMoveListLink.Address): void {
        const { timers, copy, epoch } = this.dependencies;
        const { sessionId } = from;
        const collected = joinRoomMoveListParts(this.collected.get(sessionId) ?? null, part);
        if (this.phase !== 'gathering' || !this.asked.has(sessionId) || collected === null) {
            return;
        }
        this.lastAnswerAtMs = timers.nowMs();
        this.collected.delete(sessionId);
        if (this.takesListFrom(sessionId) && part.entries.every((entry) => entry.epoch <= epoch)) {
            if (collected.hasMore) {
                this.collected.set(sessionId, collected);
                return this.ask(from);
            }
            if (copy.merge(collected, 'later') === 'gap') {
                return this.ask(from);
            }
        }
        this.gathered.add(sessionId);
        this.serveOnceGathered();
    }

    /** Only a starting host, or one without any list, takes a list: from a present player, seated in the list it knows. */
    private takesListFrom(sessionId: string): boolean {
        const { copy, room, readSnapshot, nowEpochMs } = this.dependencies;
        const snapshot = readSnapshot();
        const now = nowEpochMs();
        const principalId = snapshot?.activeSessions.find((session) => session.sessionId === sessionId)?.principalId;
        if (snapshot === undefined || now === undefined || principalId === undefined) {
            return false;
        }
        return (this.phase === 'gathering' || (this.phase === 'serving' && copy.log === null)) &&
            isPresentRoomPlayer(
                toObservedRoomPresence(snapshot, now),
                { roomRef: room, principalId, sessionId },
                now
            ) &&
            (copy.log === null || copy.log.list.seats.some((seat) => seat.principalId === principalId));
    }

    private receiveChange({ requestId, change }: RoomMoveListFrame.Change, from: RoomMoveListLink.Address): void {
        const { readSnapshot, link, epoch } = this.dependencies;
        const session = readSnapshot()?.activeSessions.find((candidate) => candidate.sessionId === from.sessionId);
        const answer = session && this.judge({ player: session, requestId, change });
        if (answer === undefined) {
            return;
        }
        if (!answer.isInList) {
            link.send({ kind: 'answer', epoch, requestId, outcome: answer.outcome }, from);
        }
        else if (!answer.isPublished) {
            this.followers.sendNext(from);
        }
    }

    judgeOwn(request: RoomMoveListHost.Request): RoomMoveListHost.Answer | undefined {
        return this.judge({ ...request, player: this.dependencies.self });
    }

    /** Judges a change once. Undefined when this host cannot judge now: the player asks again. */
    private judge({ player, requestId, change }: RoomMoveListHost.JudgeInput): RoomMoveListHost.Answer | undefined {
        const now = this.dependencies.nowEpochMs();
        if (this.phase !== 'serving' || now === undefined) {
            return undefined;
        }
        const key = JSON.stringify([player.principalId, requestId]);
        const kept = this.findKeptAnswer(key, player.principalId, requestId);
        if (kept) {
            return toAnswer(jsonEquals(kept.change, change) ? kept.outcome : null, false);
        }
        const { outcome, entry } = computeHostedRoomMoveListChange({
            log: this.dependencies.copy.log,
            snapshot: this.dependencies.readSnapshot() ?? null,
            nowEpochMs: now,
            hostPrincipalId: this.dependencies.self.principalId,
            player: { roomRef: this.dependencies.room, principalId: player.principalId, sessionId: player.sessionId },
            requestId,
            change
        });
        if (entry?.kind !== 'move') {
            this.keepAnswer(key, { change, outcome });
        }
        if (entry !== null) {
            this.write(entry);
        }
        return toAnswer(outcome, entry !== null);
    }

    /** The answer to a report is its entry, so it goes with the list. */
    private findKeptAnswer(key: string, principalId: string, requestId: string): KeptAnswer | undefined {
        const { log } = this.dependencies.copy;
        const kept = this.answers.get(key) ?? findAcceptedRoomMove(log, principalId, requestId);
        return kept?.outcome.status === 'reported' && kept.change.listId !== log?.list.listId ? undefined : kept;
    }

    /** A room without a list has nothing to hand over but the appointment. */
    private nameSuccessor(principalId: string | null): void {
        if (this.dependencies.copy.log !== null) {
            this.write({ kind: 'successor', principalId });
        }
    }

    private write(change: RoomMoveListLog.Change): void {
        const { copy, epoch } = this.dependencies;
        const after = copy.position;
        const entry = { revision: (after?.revision ?? 0) + 1, epoch, change };
        copy.add([entry]);
        this.followers.publish({ after: change.kind === 'opening' ? null : after, entries: [entry], hasMore: false });
    }

    private gather(attempt: number): void {
        if (this.phase !== 'gathering' || this.serveOnceGathered()) {
            return;
        }
        this.cancelGather = this.dependencies.timers.schedule(() => {
            this.readOtherSessionIds()
                .filter((sessionId) => !this.gathered.has(sessionId))
                .forEach((sessionId) => this.ask({ sessionId, route: toRoomMoveListRoute(attempt) }));
            this.gather(attempt + 1);
        }, GATHER_AGAIN_MS);
    }

    /** A host that began without a list hears of one: nothing was added since, so it starts over with that one. */
    private gatherAgain(): void {
        if (this.phase === 'serving') {
            this.phase = 'gathering';
            this.gathered.clear();
            this.gather(1);
        }
    }

    private serveOnceGathered(): boolean {
        const silentMs = this.dependencies.timers.nowMs() - this.lastAnswerAtMs;
        const isGathered = this.readOtherSessionIds().every((sessionId) => this.gathered.has(sessionId));
        if (!isGathered && silentMs < GATHER_SILENCE_MS) {
            return false;
        }
        this.cancelGather?.();
        this.phase = 'serving';
        this.takeOver();
        this.dependencies.served();
        this.dependencies.changed();
        return true;
    }

    /** Records who runs the list from here on, and tells the room what the list is now. */
    private takeOver(): void {
        const { copy, self } = this.dependencies;
        const { log } = copy;
        if (log !== null && log.hostPrincipalId !== self.principalId) {
            this.write({
                kind: 'host',
                principalId: self.principalId,
                isOver: endsWithoutItsHost(log, self.principalId)
            });
        }
        else if (log !== null && log.successorPrincipalId !== null) {
            this.write({ kind: 'successor', principalId: null });
        }
        else {
            this.followers.publish({ after: copy.position, entries: [], hasMore: false });
        }
    }

    private ask(address: RoomMoveListLink.Address): void {
        const { link, epoch, copy } = this.dependencies;
        this.asked.add(address.sessionId);
        const have = this.collected.get(address.sessionId)?.end ?? copy.position;
        link.send({ kind: 'have', epoch, have, asks: true }, address);
    }

    private keepAnswer(key: string, answer: KeptAnswer): void {
        this.answers.set(key, answer);
        if (this.answers.size > KEPT_ANSWERS) {
            this.answers.delete(this.answers.keys().next().value!);
        }
    }

    private readOtherSessionIds(): readonly string[] {
        const { readSnapshot, self } = this.dependencies;
        return (readSnapshot()?.activeSessions ?? [])
            .filter((session) => session.status === 'active' && session.sessionId !== self.sessionId)
            .map((session) => session.sessionId);
    }
}

function toAnswer(outcome: RoomMoveListChange.Outcome | null, isPublished: boolean): RoomMoveListHost.Answer {
    return { outcome, isInList: outcome?.status === 'appended' || outcome?.status === 'reported', isPublished };
}
