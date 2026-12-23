import type { ArenaRecentTotals } from '@ar-eye-hunter/arena-contracts.ts';
import type { LocalPlayerState } from '@ar-eye-hunter/arena-player-state.ts';

export type ArenaRecordedTotals = Omit<ArenaRecentTotals, 'agoMs'> & Readonly<{ recordedAtEpochMs: number; }>;

/** Longer than a returning player's pose takes to arrive after a match start; bounds the message with the totals. */
const REMEMBERED_MS = 30_000;

/**
 * Remembers when the local player's totals changed. A new scene counts from zero, so each scene has its own;
 * after a reload in a running match it goes on from the ones the tab stored (`ArenaMatchTotals`).
 */
export class ArenaRecentTotalsRecorder {
    private recorded: readonly ArenaRecordedTotals[] = [];

    record(player: LocalPlayerState, nowEpochMs: number): void {
        const { score } = player.combat;
        const { kills, deaths } = player.vitals;
        const last = this.recorded.at(-1);
        if (last?.score === score && last.kills === kills && last.deaths === deaths) {
            return;
        }
        this.recorded = [...this.recorded, { recordedAtEpochMs: nowEpochMs, score, kills, deaths }]
            .filter((_, index, all) =>
                index === all.length - 1 || all[index + 1].recordedAtEpochMs > nowEpochMs - REMEMBERED_MS
            );
    }

    /** Takes up the totals of the page before a reload; what this scene scored so far is in the next ones recorded. */
    continueFrom(earlier: readonly ArenaRecordedTotals[]): void {
        this.recorded = earlier;
    }

    getRecorded(): readonly ArenaRecordedTotals[] {
        return this.recorded;
    }

    /** Oldest first. The first one can be older than the remembered time: it held until the second. */
    toRecentTotals(nowEpochMs: number): readonly ArenaRecentTotals[] {
        return this.recorded.map(({ recordedAtEpochMs, ...totals }) => ({
            agoMs: nowEpochMs - recordedAtEpochMs,
            ...totals
        }));
    }
}
