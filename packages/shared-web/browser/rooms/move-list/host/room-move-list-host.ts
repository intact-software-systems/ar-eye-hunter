import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import type { GroupSnapshot } from '../../room-group-state-translation.ts';
import { computeHostedRoomMoveListChange } from './compute-hosted-room-move-list-change.ts';
import { findAcceptedRoomMove } from './find-accepted-room-move.ts';
import type { RoomMoveListCopy } from './room-move-list-copy.ts';
import type { RoomMoveListDirector } from './room-move-list-director.ts';
import { RoomMoveListFollowers } from './room-move-list-followers.ts';
import type { RoomMoveListFrame } from './room-move-list-frame.ts';
import { RoomMoveListGathering } from './room-move-list-gathering.ts';
import type { RoomMoveListLink } from './room-move-list-link.ts';
import { endsWithoutItsHost, isLaterRoomMoveListPosition, type RoomMoveListLog } from './room-move-list-log.ts';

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
        /** Whether the change was accepted. The list itself then is the player's answer, however many reports it holds. */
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
    private readonly gathering: RoomMoveListGathering;
    private phase: 'gathering' | 'serving' | 'handing-over' | 'stopped' = 'gathering';
    /** The later list of each browser for which the host started over. It does so again only when something of it arrives. */
    private readonly awaited = new Map<string, RoomMoveListLog.Position>();
    /** Whether it accepted a player's change since it began. */
    private hasTakenChange = false;

    constructor(dependencies: RoomMoveListHost.Dependencies) {
        this.dependencies = dependencies;
        const readSessionIds = () => this.readOtherSessions().map((session) => session.sessionId);
        this.followers = new RoomMoveListFollowers({
            epoch: dependencies.epoch,
            copy: dependencies.copy,
            link: dependencies.link,
            timers: dependencies.timers,
            readSessionIds,
            mayTake: (sessionId, have) => this.mayTake(sessionId, have),
            confirmed: dependencies.changed
        });
        this.gathering = new RoomMoveListGathering({ ...dependencies, readSessionIds, finished: () => this.serve() });
    }

    get isServing(): boolean {
        return this.phase === 'serving';
    }

    /** Whether its newest entry survives this browser. While it gathers it does not know yet who else runs the list. */
    isHeldElsewhere(): boolean {
        return this.phase !== 'gathering' && this.followers.isHeldElsewhere();
    }

    /** Collects the lists, and says nothing about its own until it serves. */
    start(): void {
        this.phase = 'gathering';
        this.followers.stop();
        this.gathering.start();
    }

    stop(): void {
        this.phase = 'stopped';
        this.gathering.stop();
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
        const player = this.readOtherSessions().find((session) => session.sessionId === from.sessionId);
        if (player === undefined) {
            // A frame can come before the news that its sender is in the room. The sender asks again.
            return;
        }
        switch (frame.kind) {
            case 'have':
                return this.receiveHave(frame, from);
            case 'part':
                return this.receivePart(frame, from);
            case 'change':
                return this.receiveChange(frame, player, from);
            case 'answer':
                return;
        }
    }

    private receiveHave({ have, asks }: RoomMoveListFrame.Have, from: RoomMoveListLink.Address): void {
        this.followers.confirm(from.sessionId, have);
        const mayTake = this.mayTake(from.sessionId, have);
        if (this.phase === 'gathering') {
            return mayTake ? this.gathering.ask(from) : this.gathering.settle(from.sessionId);
        }
        if (mayTake && have?.digest === this.awaited.get(from.sessionId)?.digest) {
            // Nothing of it came while the host waited, so the host goes on and only asks.
            this.gathering.ask(from);
        }
        else if (have !== null && mayTake) {
            // The host began with an older copy, or without any, so it starts over.
            this.awaited.set(from.sessionId, have);
            this.start();
        }
        else if (asks) {
            this.followers.sendNext(from);
        }
    }

    /** Only a starting host adds to its list, so one that went on starts over when a list it asked for arrives after all. */
    private receivePart(part: RoomMoveListFrame.Part, from: RoomMoveListLink.Address): void {
        if (this.phase === 'serving' && this.mayTake(from.sessionId, this.awaited.get(from.sessionId) ?? null)) {
            this.start();
        }
        if (this.phase === 'gathering') {
            this.gathering.receivePart(part, from);
        }
    }

    /**
     * Whether the list that this browser named can still become the room's: it is later than the host's, and no player's
     * change builds on that one yet.
     */
    private mayTake(sessionId: string, have: RoomMoveListLog.Position | null): boolean {
        const { copy, epoch } = this.dependencies;
        return !this.hasTakenChange && this.phase !== 'handing-over' && have !== null && have.epoch <= epoch &&
            isLaterRoomMoveListPosition(have, copy.position) && this.gathering.takesListFrom(sessionId);
    }

    private receiveChange(
        { requestId, change }: RoomMoveListFrame.Change,
        player: RoomMoveListDirector.Seat,
        from: RoomMoveListLink.Address
    ): void {
        const { link, epoch } = this.dependencies;
        const answer = this.judge({ player, requestId, change });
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
        const kept = this.answers.get(key) ??
            findAcceptedRoomMove(this.dependencies.copy.log, player.principalId, requestId);
        if (kept) {
            return toAnswer(jsonEquals(kept.change, change) ? this.toPresentOutcome(kept) : null, false);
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
            this.hasTakenChange = true;
            this.write(entry);
        }
        return toAnswer(outcome, entry !== null);
    }

    /** What was accepted is answered by its list, so that answer goes when another list replaces it. */
    private toPresentOutcome({ change, outcome }: KeptAnswer): RoomMoveListChange.Outcome {
        return outcome.status === 'refused' || change.listId === this.dependencies.copy.log?.list.listId
            ? outcome
            : { status: 'refused', code: 'list-unavailable' };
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
        this.followers.publish(change.kind === 'opening' ? null : after, [entry]);
    }

    private serve(): void {
        this.phase = 'serving';
        this.takeOver();
        this.dependencies.served();
        this.dependencies.changed();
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
            this.followers.publish(copy.position, []);
        }
    }

    private keepAnswer(key: string, answer: KeptAnswer): void {
        this.answers.set(key, answer);
        if (this.answers.size > KEPT_ANSWERS) {
            this.answers.delete(this.answers.keys().next().value!);
        }
    }

    private readOtherSessions(): readonly RoomMoveListDirector.Seat[] {
        const { readSnapshot, self } = this.dependencies;
        return (readSnapshot()?.activeSessions ?? [])
            .filter((session) => session.status === 'active' && session.sessionId !== self.sessionId);
    }
}

function toAnswer(outcome: RoomMoveListChange.Outcome | null, isPublished: boolean): RoomMoveListHost.Answer {
    return { outcome, isInList: outcome !== null && outcome.status !== 'refused', isPublished };
}
