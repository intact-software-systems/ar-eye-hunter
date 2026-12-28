import { rallar } from '@shared-web/browser/rallar.ts';
import { PLAYER_HOSTED_ROOM_DIRECTOR_POLICY } from '@shared-web/game/director/room-director-succession-runtime.ts';
import type { RallarGameMatchStatus } from '@shared-web/game/mod.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import { resolveNewestArenaAnswer } from '@ar-eye-hunter/arena-match.ts';
import type { ArenaRallarGameMatchHandle } from '../../rallar-game-match-adapter.ts';
import type { ArenaDirectorOfferAnswers } from './arena-director-offer-answers.ts';
import { offerArenaDirectorState, readArenaOtherPlayers } from './offer-arena-director-state.ts';

export namespace ArenaDirectorStateRecovery {
    export interface Input {
        /** Elapsed time: a device clock set back must not hold the room's intents longer (D1234). */
        readonly timers: Timers;
        readonly answers: ArenaDirectorOfferAnswers;
    }

    /** The page's current match runtime, and how the page reads and takes its arena. */
    export interface Page {
        readonly match: ArenaRallarGameMatchHandle;
        readonly roomId: string;
        readonly readSnapshot: () => ArenaSnapshot | undefined;
        /** Whether the page opened that arena itself at a match start: it lacks the room's wave, enemies and pickups. */
        readonly holdsOwnArena: () => boolean;
        /** Takes an arena as the room's; false when the page refused it. */
        readonly adoptSnapshot: (snapshot: ArenaSnapshot) => boolean;
    }
}

/** One player-hosted reconnect window: a player page that holds the room's state answers well within it. */
const RECOVERY_BOUND_MS = PLAYER_HOSTED_ROOM_DIRECTOR_POLICY.reconnectWindowMs;

/**
 * A page that becomes its room's director, by any path, asks the room's players for the arena they hold before it
 * publishes its own (D1116 Q9): a page appointed holding none of the room's state, such as a reloaded director, or an
 * older revision of the match, such as one that missed the last ready vote, would otherwise publish an arena the
 * players refuse (`isArenaSnapshotBehindCompletedMatch`) and refuse their commands against the state they hold. It
 * offers once it is the fresh director (`offerArenaDirectorState`), holds its arena back, and defers the intents that
 * would move it on (`acceptArenaStateIntent`), until every other player the room's presence names at each read answered
 * or one reconnect window passed, takes the arena at the highest revision a player answered when it is ahead of its own
 * (`resolveNewestArenaAnswer`), publishes the arena it holds, and then judges the deferred intents against it.
 */
export class ArenaDirectorStateRecovery {
    private readonly input: ArenaDirectorStateRecovery.Input;
    private page: ArenaDirectorStateRecovery.Page | undefined = undefined;
    /** Whether the page's match last read this page as its fresh director. */
    private directing = false;
    /** Settles once the page took its players' arena, or failed to; set only while the page holds its arena back. */
    private hold: Promise<void> | undefined = undefined;

    constructor(input: ArenaDirectorStateRecovery.Input) {
        this.input = input;
    }

    /** The page's new match runtime replaces the previous one, which recovers nothing more. */
    attach(page: ArenaDirectorStateRecovery.Page): void {
        this.page = page;
        this.directing = false;
        this.hold = undefined;
    }

    /** Starts the recovery when the match now reads this page as its fresh director and did not before. */
    observe(match: ArenaRallarGameMatchHandle): void {
        const page = this.page;
        if (page?.match !== match) {
            return;
        }
        const directing = isArenaLocalDirector(match.status());
        if (directing && !this.directing && this.hold === undefined) {
            this.startRecovery(page);
        }
        this.directing = directing;
    }

    /** Whether the page holds its arena back while it asks its players for theirs. */
    holds(): boolean {
        if (this.page) {
            this.observe(this.page.match);
        }
        return this.hold !== undefined;
    }

    /**
     * Settles once the page no longer holds its arena back, after it published the arena it took: true when it still
     * directs the room, so an intent that arrived meanwhile is judged against that arena.
     */
    async waitForRelease(): Promise<boolean> {
        const page = this.page;
        await this.hold;
        return page !== undefined && this.isDirecting(page);
    }

    private startRecovery(page: ArenaDirectorStateRecovery.Page): void {
        const release = Promise.withResolvers<void>();
        this.hold = release.promise;
        void this.recover(page, release).catch((error) => {
            console.error(`Failed to recover the arena of room ${page.roomId} for its new director:`, error);
        });
    }

    private async recover(page: ArenaDirectorStateRecovery.Page, release: PromiseWithResolvers<void>): Promise<void> {
        try {
            const newest = await this.readNewestArena(page);
            if (newest !== undefined && this.isDirecting(page)) {
                page.adoptSnapshot(newest);
            }
        }
        finally {
            if (this.hold === release.promise) {
                this.hold = undefined;
            }
            // The intents deferred meanwhile resume after this turn, once the arena below is published.
            release.resolve();
        }
        const snapshot = page.readSnapshot();
        if (snapshot !== undefined && this.isDirecting(page)) {
            // A snapshot that is not delivered is repaired by the director's next one.
            await page.match.publishSnapshot(snapshot, { reliable: true });
        }
    }

    /**
     * The newest arena a player answered, when it is ahead of the page's own. An arena the page opened itself is not the
     * room's, so any answered arena replaces it; only its match is kept, when that is the later one (D1430). When nobody
     * answers with an arena, it becomes the room's.
     */
    private async readNewestArena(page: ArenaDirectorStateRecovery.Page): Promise<ArenaSnapshot | undefined> {
        const { timers, answers } = this.input;
        const sessionId = page.match.status().localPeerId;
        // Each read asks the room's presence again, so a player that left is not waited for.
        const readOthers = () =>
            sessionId === undefined ? [] : readArenaOtherPlayers(rallar.rooms.state().currentRoom, sessionId);
        if (readOthers()?.length === 0) {
            return page.holdsOwnArena() ? page.readSnapshot() : undefined;
        }
        const answered = await offerArenaDirectorState({
            match: page.match,
            answers,
            timers,
            deadlineAtMs: timers.nowMs() + RECOVERY_BOUND_MS,
            isSettled: (received) =>
                !this.isDirecting(page) ||
                (readOthers()?.every((other) => received.has(other)) ?? false)
        });
        const roomArenas = new Map<string, ArenaSnapshot>();
        for (const [sessionId, snapshot] of answered) {
            if (snapshot !== null && snapshot.roomId === page.roomId) {
                roomArenas.set(sessionId, snapshot);
            }
        }
        const held = page.readSnapshot();
        const own = page.holdsOwnArena() ? held : undefined;
        const newest = resolveNewestArenaAnswer(own ? undefined : held, roomArenas);
        const answer = newest === undefined ? undefined : roomArenas.get(newest);
        return answer && own ? computeArenaWithLaterMatch(answer, own) : answer ?? own;
    }

    private isDirecting(page: ArenaDirectorStateRecovery.Page): boolean {
        return this.page === page && isArenaLocalDirector(page.match.status());
    }
}

/** The room's arena as a player holds it, with the match that `own` heard of when the player missed its start or end. */
function computeArenaWithLaterMatch(answer: ArenaSnapshot, own: ArenaSnapshot): ArenaSnapshot {
    const isOwnLater = own.match !== undefined && (
        answer.match === undefined ||
        own.match.startedAtEpochMs > answer.match.startedAtEpochMs ||
        (own.match.matchId === answer.match.matchId && own.match.status === 'complete' &&
            answer.match.status === 'active')
    );
    return {
        ...answer,
        revision: Math.max(answer.revision, own.revision),
        match: isOwnLater ? own.match : answer.match
    };
}

function isArenaLocalDirector(status: RallarGameMatchStatus): boolean {
    return status.started && !status.stopped && status.directorIsFresh && status.localPeerId !== undefined &&
        status.directorPeerId === status.localPeerId;
}
