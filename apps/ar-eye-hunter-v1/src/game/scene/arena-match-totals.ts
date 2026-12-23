import type { ArenaMatchState } from '@ar-eye-hunter/arena-contracts.ts';
import type { LocalPlayerState } from '@ar-eye-hunter/arena-player-state.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Try } from '@shared/resilience/Either.ts';

import type { ArenaRecentTotalsRecorder, ArenaRecordedTotals } from './arena-recent-totals-recorder.ts';

export namespace ArenaMatchTotals {
    export interface Input {
        readonly tabStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
        readonly recentTotals: ArenaRecentTotalsRecorder;
    }
    export interface Arena {
        readonly sessionId: string;
        /** Undefined until the page is shown an arena with a match. */
        readonly match: ArenaMatchState | undefined;
    }
}

interface StoredMatchTotals {
    readonly matchId: string;
    readonly sessionId: string;
    readonly recorded: readonly ArenaRecordedTotals[];
}

const MATCH_TOTALS_KEY = 'ar-eye-hunter.arena.match-totals';

/**
 * Keeps the local player's recent totals of the running match in the tab's storage, so that a page reloaded in that
 * match counts on from them (D1208). Only the page knows whether its count is new, so no other holder of the arena
 * can add them. They keep the times they were scored at, which a match that awaits the player's start values needs
 * (D1183). A tab that refuses its storage remembers nothing.
 */
export class ArenaMatchTotals {
    private readonly input: ArenaMatchTotals.Input;
    private readSessionId: string | undefined;
    private earlier: StoredMatchTotals | undefined;
    private isCountingOn = false;
    private stored: StoredMatchTotals | undefined;

    constructor(input: ArenaMatchTotals.Input) {
        this.input = input;
    }

    /**
     * Counts on from the first frame, before the page knows the match: a match that ends in between would otherwise
     * keep the zero the page stated.
     */
    count(player: LocalPlayerState, arena: ArenaMatchTotals.Arena, nowEpochMs: number): LocalPlayerState {
        const { recentTotals } = this.input;
        const counted = toKnownKillsAndDeaths(this.countOn(player, arena), recentTotals.getRecorded().at(-1));
        recentTotals.record(counted, nowEpochMs);
        if (arena.match?.status === 'active') {
            this.store(arena.match.matchId, arena.sessionId);
        }
        else if (arena.match) {
            this.forget(arena.match.matchId);
        }
        return counted;
    }

    private countOn(player: LocalPlayerState, arena: ArenaMatchTotals.Arena): LocalPlayerState {
        if (this.readSessionId !== arena.sessionId) {
            this.readSessionId = arena.sessionId;
            this.earlier = this.readStoredTotals(arena.sessionId);
            this.stored = this.earlier;
        }
        const last = this.earlier?.recorded.at(-1);
        if (!this.earlier || !last || this.isCountingOn === isMeasuredWith(this.earlier, arena)) {
            return player;
        }
        this.isCountingOn = !this.isCountingOn;
        this.input.recentTotals.continueFrom(this.isCountingOn ? this.earlier.recorded : []);
        return this.isCountingOn ? toPlayerWithScore(player, last.score) : toPlayerWithout(player, last);
    }

    /** Another match's totals stay, as a page can be shown an earlier arena first. */
    private forget(matchId: string): void {
        if (this.stored?.matchId === matchId) {
            this.stored = undefined;
            Try.compute(() => this.input.tabStorage.removeItem(MATCH_TOTALS_KEY));
        }
    }

    private store(matchId: string, sessionId: string): void {
        const recorded = this.input.recentTotals.getRecorded();
        if (this.stored?.matchId === matchId && this.stored.recorded === recorded) {
            return;
        }
        this.stored = { matchId, sessionId, recorded };
        Try.compute(() => this.input.tabStorage.setItem(MATCH_TOTALS_KEY, JSON.stringify(this.stored)));
    }

    private readStoredTotals(sessionId: string): StoredMatchTotals | undefined {
        const entry = Try.compute(() => {
            const value: ApiJsonValue = JSON.parse(this.input.tabStorage.getItem(MATCH_TOTALS_KEY) ?? 'null');
            return toStoredMatchTotals(value);
        }).fold(() => undefined, (stored) => stored);
        return entry?.sessionId === sessionId ? entry : undefined;
    }
}

/** Another running match without start values for the player measures from zero, so earlier totals must not count. */
function isMeasuredWith(earlier: StoredMatchTotals, { match, sessionId }: ArenaMatchTotals.Arena): boolean {
    return match?.status !== 'active' || match.matchId === earlier.matchId || Object.hasOwn(match.baseline, sessionId);
}

function toPlayerWithScore(player: LocalPlayerState, earlierScore: number): LocalPlayerState {
    return { ...player, combat: { ...player.combat, score: player.combat.score + earlierScore } };
}

function toPlayerWithout(player: LocalPlayerState, earlier: ArenaRecordedTotals): LocalPlayerState {
    return {
        ...toPlayerWithScore(player, -earlier.score),
        vitals: {
            ...player.vitals,
            kills: Math.max(0, player.vitals.kills - earlier.kills),
            deaths: Math.max(0, player.vitals.deaths - earlier.deaths)
        }
    };
}

/**
 * Kills and deaths come from the director's arena, which can still hold the player from before the reload or know none
 * yet. They only grow, so the higher count holds; the score is the page's own count.
 */
function toKnownKillsAndDeaths(player: LocalPlayerState, known: ArenaRecordedTotals | undefined): LocalPlayerState {
    const kills = Math.max(player.vitals.kills, known?.kills ?? 0);
    const deaths = Math.max(player.vitals.deaths, known?.deaths ?? 0);
    return kills === player.vitals.kills && deaths === player.vitals.deaths
        ? player
        : { ...player, vitals: { ...player.vitals, kills, deaths } };
}

function toStoredMatchTotals(value: ApiJsonValue): StoredMatchTotals | undefined {
    if (!isApiJsonObject(value) || !Array.isArray(value.recorded)) {
        return undefined;
    }
    const { matchId, sessionId } = value;
    const recorded = value.recorded.flatMap(toRecordedTotals);
    return typeof matchId === 'string' && typeof sessionId === 'string' &&
            recorded.length === value.recorded.length
        ? { matchId, sessionId, recorded }
        : undefined;
}

/** Empty for a value that is not one. */
function toRecordedTotals(value: ApiJsonValue): readonly ArenaRecordedTotals[] {
    if (!isApiJsonObject(value)) {
        return [];
    }
    const { recordedAtEpochMs, score, kills, deaths } = value;
    return typeof recordedAtEpochMs === 'number' && typeof score === 'number' && typeof kills === 'number' &&
            typeof deaths === 'number'
        ? [{ recordedAtEpochMs, score, kills, deaths }]
        : [];
}
