import { rallar } from '@shared-web/browser/rallar.ts';
import { PLAYER_HOSTED_ROOM_DIRECTOR_POLICY } from '@shared-web/game/director/room-director-succession-runtime.ts';
import type { RallarGameMatchStatus } from '@shared-web/game/mod.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import { resolveNewestArenaSnapshot } from '@ar-eye-hunter/arena-match.ts';
import type { ArenaRallarGameMatchHandle } from '../../rallar-game-match-adapter.ts';
import type { ArenaDirectorOfferAnswers } from './arena-director-offer-answers.ts';
import { offerArenaDirectorState, readArenaOtherPlayers } from './offer-arena-director-state.ts';

export namespace ArenaDirectorStateRecovery {
    export interface Input {
        readonly timers: Timers;
        readonly answers: ArenaDirectorOfferAnswers;
    }

    /** The page's current match runtime, and how the page reads and takes its arena. */
    export interface Page {
        readonly match: ArenaRallarGameMatchHandle;
        readonly roomId: string;
        readonly readSnapshot: () => ArenaSnapshot | undefined;
        /** Takes a player's arena as the page's own; false when the page refused it. */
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
 * offers once it is the fresh director (`offerArenaDirectorState`), holds its arena back, and refuses the intents that
 * would move it on (`acceptArenaStateIntent`), until every other player in the room's presence answered or one
 * reconnect window passed, takes the arena at the highest revision a player answered when it is ahead of its own
 * (`resolveNewestArenaSnapshot`), and then publishes the arena it holds.
 */
export class ArenaDirectorStateRecovery {
    private readonly input: ArenaDirectorStateRecovery.Input;
    private page: ArenaDirectorStateRecovery.Page | undefined = undefined;
    /** Whether the page's match last read this page as its fresh director. */
    private directing = false;
    private recovering = false;

    constructor(input: ArenaDirectorStateRecovery.Input) {
        this.input = input;
    }

    /** The page's new match runtime replaces the previous one, which recovers nothing more. */
    attach(page: ArenaDirectorStateRecovery.Page): void {
        this.page = page;
        this.directing = false;
        this.recovering = false;
    }

    /** Starts the recovery when the match now reads this page as its fresh director and did not before. */
    observe(match: ArenaRallarGameMatchHandle): void {
        const page = this.page;
        if (page?.match !== match) {
            return;
        }
        const directing = isArenaLocalDirector(match.status());
        if (directing && !this.directing && !this.recovering) {
            this.recovering = true;
            void this.recover(page).catch((error) => {
                console.error(`Failed to recover the arena of room ${page.roomId} for its new director:`, error);
            });
        }
        this.directing = directing;
    }

    /** Whether the page holds its arena back while it asks its players for theirs. */
    holds(): boolean {
        if (this.page) {
            this.observe(this.page.match);
        }
        return this.recovering;
    }

    private async recover(page: ArenaDirectorStateRecovery.Page): Promise<void> {
        try {
            const newest = await this.readNewestArena(page);
            if (newest !== undefined && this.isDirecting(page)) {
                page.adoptSnapshot(newest);
            }
        }
        finally {
            if (this.page === page) {
                this.recovering = false;
            }
        }
        const snapshot = page.readSnapshot();
        if (snapshot !== undefined && this.isDirecting(page)) {
            // A snapshot that is not delivered is repaired by the director's next one.
            await page.match.publishSnapshot(snapshot, { reliable: true });
        }
    }

    /** The newest arena a player answered, when it is ahead of the page's own. */
    private async readNewestArena(page: ArenaDirectorStateRecovery.Page): Promise<ArenaSnapshot | undefined> {
        const { timers, answers } = this.input;
        const sessionId = page.match.status().localPeerId;
        const others = sessionId === undefined
            ? []
            : readArenaOtherPlayers(rallar.rooms.state().currentRoom, sessionId, timers.nowMs());
        if (others.length === 0) {
            return undefined;
        }
        const answered = await offerArenaDirectorState({
            match: page.match,
            answers,
            timers,
            deadlineAtMs: timers.nowMs() + RECOVERY_BOUND_MS,
            isSettled: (received) => !this.isDirecting(page) || others.every((other) => received.has(other))
        });
        const roomArenas = new Map<string, ArenaSnapshot>();
        for (const [sessionId, snapshot] of answered) {
            if (snapshot !== null && snapshot.roomId === page.roomId) {
                roomArenas.set(sessionId, snapshot);
            }
        }
        return resolveNewestArenaSnapshot(page.readSnapshot(), roomArenas);
    }

    private isDirecting(page: ArenaDirectorStateRecovery.Page): boolean {
        return this.page === page && isArenaLocalDirector(page.match.status());
    }
}

function isArenaLocalDirector(status: RallarGameMatchStatus): boolean {
    return status.started && !status.stopped && status.directorIsFresh && status.localPeerId !== undefined &&
        status.directorPeerId === status.localPeerId;
}
