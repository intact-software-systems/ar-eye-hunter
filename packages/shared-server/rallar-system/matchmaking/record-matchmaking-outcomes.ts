import { recordRallarTiming, type RallarTimingSink } from '../observability/timing.ts';
import { computeOrderedUnits } from './compute-matchmaking-search.ts';
import type { MatchmakingTransition, MatchmakingUnit } from './matchmaking-pool.ts';
import type { MatchmakingRepository } from './matchmaking-repository.ts';

type MatchmakingOutcome = 'wait' | 'search-timeout' | 'confirmation-timeout' | 'started';

/** After commit only. A search belongs to one queue unit, a proposal to one whole cohort. */
export function recordMatchmakingOutcomes(
    sink: RallarTimingSink | undefined,
    before: Pick<MatchmakingRepository.Read, 'pool' | 'partySearches'>,
    transition: MatchmakingTransition | null
): void {
    if (!sink || !transition) {
        return;
    }
    function record(operation: MatchmakingOutcome, format: MatchmakingUnit['format'], durationMs: number): void {
        recordRallarTiming({
            sink,
            event: { component: 'matchmaking-outcome', operation, details: { format } },
            status: 'ok',
            durationMs: Math.max(0, durationMs)
        });
    }

    const previous = new Map(before.pool.proposals.map((row) => [row.roomRef.groupId, row.createdAtEpochMs]));
    for (const proposal of transition.pool.proposals) {
        if (previous.get(proposal.roomRef.groupId) === proposal.createdAtEpochMs) {
            continue;
        }
        for (const unit of computeOrderedUnits(proposal.participants, transition.partySearches)) {
            record('wait', unit.format, proposal.createdAtEpochMs - unit.searches[0]!.createdAtEpochMs);
        }
    }
    if (!transition.finished.length) {
        return;
    }
    const finished = new Map(transition.finished.map((search) => [search.searchId, search]));
    for (const unit of computeOrderedUnits(before.pool.searching, before.partySearches)) {
        const search = unit.searches[0]!;
        if (finished.get(search.searchId)?.reason === 'search-timeout') {
            record('search-timeout', unit.format, search.expiresAtEpochMs - search.createdAtEpochMs);
        }
    }
    for (const proposal of before.pool.proposals) {
        const result = finished.get(proposal.participants[0]!.searchId);
        if (result?.reason === 'matched' || result?.reason === 'confirmation-timeout') {
            const format = computeOrderedUnits(proposal.participants, before.partySearches)[0]!.format;
            const started = result.reason === 'matched';
            const end = started ? result.completedAtEpochMs : proposal.expiresAtEpochMs;
            record(started ? 'started' : 'confirmation-timeout', format, end - proposal.createdAtEpochMs);
        }
    }
}
