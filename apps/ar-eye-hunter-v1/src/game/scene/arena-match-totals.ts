import type { LocalPlayerState } from '@ar-eye-hunter/arena-player-state.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Try } from '@shared/resilience/Either.ts';

import type { ArenaRecentTotalsRecorder, ArenaRecordedTotals } from './arena-recent-totals-recorder.ts';

export namespace ArenaMatchTotals {
    export interface Input {
        readonly tabStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
        readonly recentTotals: ArenaRecentTotalsRecorder;
    }
    export interface Match {
        readonly matchId: string;
        readonly sessionId: string;
    }
}

interface StoredMatchTotals extends ArenaMatchTotals.Match {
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
    private countedMatchId: string | undefined;
    private endedMatchId: string | undefined;
    private stored: StoredMatchTotals | undefined;

    constructor(input: ArenaMatchTotals.Input) {
        this.input = input;
    }

    /** Counts the player in the match: the first time, on from the totals the tab stored for it. */
    countIn(match: ArenaMatchTotals.Match, player: LocalPlayerState, nowEpochMs: number): LocalPlayerState {
        const { recentTotals } = this.input;
        const earlier = this.countedMatchId === match.matchId ? undefined : this.readStoredTotals(match);
        this.countedMatchId = match.matchId;
        if (earlier) {
            recentTotals.continueFrom(earlier);
        }
        const counted = toCountedPlayer(player, earlier?.at(-1)?.score ?? 0, recentTotals.getRecorded().at(-1));
        recentTotals.record(counted, nowEpochMs);
        this.store(match);
        return counted;
    }

    /** Removes the totals of a match that ended; another match's stay, as a page can be shown an earlier arena first. */
    forget(match: ArenaMatchTotals.Match): void {
        if (this.endedMatchId === match.matchId) {
            return;
        }
        this.endedMatchId = match.matchId;
        if (this.readStoredTotals(match)) {
            Try.compute(() => this.input.tabStorage.removeItem(MATCH_TOTALS_KEY));
        }
    }

    /** A player without totals has nothing to keep; the entry of another match, shown later, then stays. */
    private store(match: ArenaMatchTotals.Match): void {
        const recorded = this.input.recentTotals.getRecorded();
        if (
            this.stored?.matchId === match.matchId && this.stored.recorded === recorded ||
            recorded.every(isWithoutTotals)
        ) {
            return;
        }
        this.stored = { ...match, recorded };
        Try.compute(() => this.input.tabStorage.setItem(MATCH_TOTALS_KEY, JSON.stringify(this.stored)));
    }

    private readStoredTotals(match: ArenaMatchTotals.Match): readonly ArenaRecordedTotals[] | undefined {
        const entry = Try.compute(() => {
            const value: ApiJsonValue = JSON.parse(this.input.tabStorage.getItem(MATCH_TOTALS_KEY) ?? 'null');
            return toStoredMatchTotals(value);
        }).fold(() => undefined, (stored) => stored);
        return entry?.matchId === match.matchId && entry.sessionId === match.sessionId ? entry.recorded : undefined;
    }
}

/**
 * The score is the page's own count, so the earlier one is added. Kills and deaths come from the director's arena,
 * which can still hold the player from before the reload or know none yet; they only grow, so the higher count holds.
 */
function toCountedPlayer(
    player: LocalPlayerState,
    earlierScore: number,
    known: ArenaRecordedTotals | undefined
): LocalPlayerState {
    const kills = Math.max(player.vitals.kills, known?.kills ?? 0);
    const deaths = Math.max(player.vitals.deaths, known?.deaths ?? 0);
    if (earlierScore === 0 && kills === player.vitals.kills && deaths === player.vitals.deaths) {
        return player;
    }
    return {
        ...player,
        combat: { ...player.combat, score: player.combat.score + earlierScore },
        vitals: { ...player.vitals, kills, deaths }
    };
}

function isWithoutTotals({ score, kills, deaths }: ArenaRecordedTotals): boolean {
    return score === 0 && kills === 0 && deaths === 0;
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
