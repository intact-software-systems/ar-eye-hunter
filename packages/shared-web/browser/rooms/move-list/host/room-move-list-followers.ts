import type { Timers } from '@shared/resilience/timers.ts';

import { computeRoomMoveListPart, type RoomMoveListPart } from './compute-room-move-list-merge.ts';
import type { RoomMoveListCopy } from './room-move-list-copy.ts';
import type { RoomMoveListLink } from './room-move-list-link.ts';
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

    /** Resolves true once the browser holds everything, and false when it does not in time. */
    waitUntilHeld(sessionId: string, waitMs: number): Promise<boolean> {
        const { promise, resolve } = Promise.withResolvers<boolean>();
        const settle = (): void => {
            if (this.holdsAll(sessionId)) {
                resolve(true);
            }
        };
        const cancelWait = this.dependencies.timers.schedule(() => resolve(false), waitMs);
        this.waits.add(settle);
        settle();
        return promise.finally(() => {
            cancelWait();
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

    /** Sends the part to every browser that runs the list. The others hear of it with the resends. */
    publish(part: RoomMoveListPart): void {
        for (const sessionId of this.dependencies.readSessionIds()) {
            if (this.hasSpoken(sessionId)) {
                this.send(part, { sessionId, route: 'direct' });
            }
        }
        this.resendAfter(FIRST_RESEND_MS);
    }

    sendNext(address: RoomMoveListLink.Address): void {
        const have = this.haves.get(address.sessionId) ?? null;
        this.send(computeRoomMoveListPart(this.dependencies.copy.log, have), address);
        this.resendAfter(FIRST_RESEND_MS);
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
        for (const sessionId of behind) {
            const resends = (this.resends.get(sessionId) ?? 0) + 1;
            this.resends.set(sessionId, resends);
            const address = { sessionId, route: resends === 1 ? 'direct' as const : 'server' as const };
            if (this.hasSpoken(sessionId)) {
                this.sendNext(address);
            }
            else {
                this.send(this.toAnnouncement(), address);
            }
        }
        this.resendAfter(delayMs * 2);
    }

    /** Names the newest entry only: a browser that runs the list asks for what it lacks. */
    private toAnnouncement(): RoomMoveListPart {
        return { after: this.dependencies.copy.position, entries: [], hasMore: false };
    }

    private send(part: RoomMoveListPart, address: RoomMoveListLink.Address): void {
        this.dependencies.link.send({ kind: 'part', epoch: this.dependencies.epoch, ...part }, address);
    }
}
