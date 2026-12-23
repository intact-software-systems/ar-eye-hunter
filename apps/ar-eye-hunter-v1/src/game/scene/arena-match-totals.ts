import type { LocalPlayerState } from '@ar-eye-hunter/arena-player-state.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Try } from '@shared/resilience/Either.ts';

import type { ArenaRecentTotalsRecorder, ArenaRecordedTotals } from './arena-recent-totals-recorder.ts';

export namespace ArenaMatchTotals {
    export interface Input {
        readonly tabStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
        readonly recentTotals: ArenaRecentTotalsRecorder;
    }
    /** Where a scene counts: it is a new scene in another room or for another session. */
    export interface Place {
        readonly roomId: string;
        readonly sessionId: string;
    }
}

interface StoredMatchTotals extends ArenaMatchTotals.Place {
    readonly matchId: string;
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
    private hasRead = false;
    private stored: StoredMatchTotals | undefined;

    constructor(input: ArenaMatchTotals.Input) {
        this.input = input;
    }

    /**
     * Counts on from the first frame, before the page knows the match: a match that ends in between would otherwise
     * keep the zero the page stated. A later match measures the player from their count at its start, as it does for a
     * page that never reloaded.
     */
    count(player: LocalPlayerState, place: ArenaMatchTotals.Place, nowEpochMs: number): LocalPlayerState {
        const { recentTotals } = this.input;
        const counted = toKnownKillsAndDeaths(this.countOn(player, place), recentTotals.getRecorded().at(-1));
        recentTotals.record(counted, nowEpochMs);
        return counted;
    }

    store(matchId: string, place: ArenaMatchTotals.Place): void {
        const recorded = this.input.recentTotals.getRecorded();
        if (this.stored?.matchId === matchId && this.stored.recorded === recorded) {
            return;
        }
        this.stored = { ...place, matchId, recorded };
        Try.compute(() => this.input.tabStorage.setItem(MATCH_TOTALS_KEY, JSON.stringify(this.stored)));
    }

    /** Another match's totals stay, as a page can be shown an earlier arena first. */
    forget(matchId: string): void {
        if (this.stored?.matchId === matchId) {
            this.stored = undefined;
            Try.compute(() => this.input.tabStorage.removeItem(MATCH_TOTALS_KEY));
        }
    }

    private countOn(player: LocalPlayerState, place: ArenaMatchTotals.Place): LocalPlayerState {
        if (this.hasRead) {
            return player;
        }
        this.hasRead = true;
        this.stored = this.readStoredTotals(place);
        const last = this.stored?.recorded.at(-1);
        if (!this.stored || !last) {
            return player;
        }
        this.input.recentTotals.continueFrom(this.stored.recorded);
        return { ...player, combat: { ...player.combat, score: player.combat.score + last.score } };
    }

    private readStoredTotals({ roomId, sessionId }: ArenaMatchTotals.Place): StoredMatchTotals | undefined {
        const entry = Try.compute(() => {
            const value: ApiJsonValue = JSON.parse(this.input.tabStorage.getItem(MATCH_TOTALS_KEY) ?? 'null');
            return toStoredMatchTotals(value);
        }).fold(() => undefined, (stored) => stored);
        return entry?.roomId === roomId && entry.sessionId === sessionId ? entry : undefined;
    }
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
    const { matchId, roomId, sessionId } = value;
    const recorded = value.recorded.flatMap(toRecordedTotals);
    return typeof matchId === 'string' && typeof roomId === 'string' && typeof sessionId === 'string' &&
            recorded.length === value.recorded.length
        ? { matchId, roomId, sessionId, recorded }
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
