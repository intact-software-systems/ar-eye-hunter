import type { Timers } from '@shared/resilience/timers.ts';

import { computeRoomMoveListPart, type RoomMoveListPart } from './compute-room-move-list-merge.ts';
import type { RoomMoveListCopy } from './room-move-list-copy.ts';
import { toRoomMoveListRoute, type RoomMoveListLink } from './room-move-list-link.ts';
import type { RoomMoveListLog } from './room-move-list-log.ts';

const FIRST_RESEND_MS = 1_500;
const RESENDS = 6;

export namespace RoomMoveListFollowers {
    export interface Dependencies {
        readonly epoch: number;
        readonly copy: Pick<RoomMoveListCopy, 'log' | 'position'>;
        readonly link: Pick<RoomMoveListLink, 'send'>;
        readonly timers: Timers;
        /** The sessions of the other browsers in the room. */
        readonly readSessionIds: () => readonly string[];
        /** Whether the host may still take the list that this browser named. */
        readonly mayTake: (sessionId: string, have: RoomMoveListLog.Position | null) => boolean;
        /** A browser confirmed what it holds. */
        readonly confirmed: () => void;
    }
}

/** What each other browser confirmed it holds, and the resends to those that lack something. A quiet list sends nothing. */
export class RoomMoveListFollowers {
    private readonly dependencies: RoomMoveListFollowers.Dependencies;
    private readonly haves = new Map<string, RoomMoveListLog.Position | null>();
    /** Resends since a browser last confirmed something new. A silent one is left alone until it speaks. */
    private readonly resends = new Map<string, number>();
    private readonly waits = new Set<() => void>();
    private cancelResend: (() => void) | null = null;

    constructor(dependencies: RoomMoveListFollowers.Dependencies) {
        this.dependencies = dependencies;
    }

    confirm(sessionId: string, have: RoomMoveListLog.Position | null): void {
        if (!this.haves.has(sessionId) || this.haves.get(sessionId)?.digest !== have?.digest) {
            this.resends.delete(sessionId);
        }
        this.haves.set(sessionId, have);
        this.waits.forEach((settle) => settle());
        this.dependencies.confirmed();
    }

    /** Forgets the browsers that left. Tells one that came, or came back, where the list is: it may have missed moves. */
    observeSessions(): void {
        const present = this.dependencies.readSessionIds();
        const isPresent = new Set(present);
        for (const known of [this.haves, this.resends]) {
            [...known.keys()].filter((sessionId) => !isPresent.has(sessionId)).forEach((sessionId) =>
                known.delete(sessionId)
            );
        }
        const arrived = present.filter((sessionId) => !this.hasSpoken(sessionId) && !this.resends.has(sessionId));
        if (arrived.length > 0) {
            arrived.forEach((sessionId) => this.sendAgain(sessionId));
            this.resendAfter(FIRST_RESEND_MS);
        }
    }

    /** Resolves true once the browser holds everything, and false when it does not in time or the signal aborts. */
    waitUntilHeld(sessionId: string, waitMs: number, signal: AbortSignal | undefined): Promise<boolean> {
        const { promise, resolve } = Promise.withResolvers<boolean>();
        const settle = (): void => {
            if (this.holdsAll(sessionId)) {
                resolve(true);
            }
        };
        const giveUp = (): void => resolve(false);
        const cancelWait = this.dependencies.timers.schedule(giveUp, waitMs);
        signal?.addEventListener('abort', giveUp, { once: true });
        this.waits.add(settle);
        settle();
        return promise.finally(() => {
            cancelWait();
            signal?.removeEventListener('abort', giveUp);
            this.waits.delete(settle);
        });
    }

    hasSpoken(sessionId: string): boolean {
        return this.haves.has(sessionId);
    }

    holdsAll(sessionId: string): boolean {
        return this.hasSpoken(sessionId) &&
            this.haves.get(sessionId)?.digest === this.dependencies.copy.position?.digest;
    }

    /** Whether the newest entry survives this browser: another one holds it, or none is there that runs the list. */
    isHeldElsewhere(): boolean {
        const known = this.dependencies.readSessionIds().filter((sessionId) => this.hasSpoken(sessionId));
        return known.length === 0 || known.some((sessionId) => this.holdsAll(sessionId));
    }

    /** Sends new entries to every browser that runs the list. The others hear of them with the resends. */
    publish(after: RoomMoveListLog.Position | null, entries: readonly RoomMoveListLog.Entry[]): void {
        for (const sessionId of this.dependencies.readSessionIds()) {
            if (this.hasSpoken(sessionId)) {
                this.send({ after, entries, hasMore: false, lacks: null }, { sessionId, route: 'direct' });
            }
        }
        this.resendAfter(FIRST_RESEND_MS);
    }

    /** A browser gives up what the host says it lacks, so it is told only once the host may not take its list. */
    sendNext(address: RoomMoveListLink.Address): void {
        const { copy, mayTake } = this.dependencies;
        const have = this.haves.get(address.sessionId) ?? null;
        this.send(
            mayTake(address.sessionId, have) ? this.toAnnouncement() : computeRoomMoveListPart(copy.log, have),
            address
        );
        this.resendAfter(FIRST_RESEND_MS);
    }

    /** Sends at once to every browser that lacks something, also to one that was left alone. */
    resendNow(): void {
        this.resends.clear();
        this.cancelResend?.();
        this.resend(FIRST_RESEND_MS);
    }

    stop(): void {
        this.cancelResend?.();
    }

    private resendAfter(delayMs: number): void {
        this.cancelResend?.();
        this.cancelResend = this.dependencies.timers.schedule(() => this.resend(delayMs), delayMs);
    }

    private resend(delayMs: number): void {
        const behind = this.dependencies.readSessionIds().filter((sessionId) =>
            !this.holdsAll(sessionId) && (this.resends.get(sessionId) ?? 0) < RESENDS
        );
        if (behind.length === 0) {
            return;
        }
        behind.forEach((sessionId) => this.sendAgain(sessionId));
        this.resendAfter(delayMs * 2);
    }

    private sendAgain(sessionId: string): void {
        const resends = (this.resends.get(sessionId) ?? 0) + 1;
        this.resends.set(sessionId, resends);
        const address = { sessionId, route: toRoomMoveListRoute(resends) };
        if (this.hasSpoken(sessionId)) {
            this.sendNext(address);
        }
        else {
            this.send(this.toAnnouncement(), address);
        }
    }

    /** Names the newest entry only: a browser that runs the list asks for what it lacks. */
    private toAnnouncement(): RoomMoveListPart {
        return { after: this.dependencies.copy.position, entries: [], hasMore: false, lacks: null };
    }

    private send(part: RoomMoveListPart, address: RoomMoveListLink.Address): void {
        this.dependencies.link.send({ kind: 'part', epoch: this.dependencies.epoch, ...part }, address);
    }
}
