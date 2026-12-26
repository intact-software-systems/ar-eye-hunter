import { recordRallarTiming, type RallarTimingSink } from '../observability/timing.ts';
import { computeOrderedUnits } from './compute-matchmaking-search.ts';
import type { MatchmakingSearch, MatchmakingTransition, MatchmakingUnit } from './matchmaking-pool.ts';
import type { MatchmakingRepository } from './matchmaking-repository.ts';
import { matchmakingFinishedKey } from './matchmaking-storage-codec.ts';

interface MatchmakingOutcome {
    readonly operation: 'wait' | 'search-timeout' | 'confirmation-timeout' | 'hosted' | 'started';
    readonly format: MatchmakingUnit['format'];
    readonly durationMs: number;
}

export function recordMatchmakingOutcome(
    sink: RallarTimingSink | undefined,
    { operation, format, durationMs }: MatchmakingOutcome
): void {
    recordRallarTiming({
        sink,
        event: { component: 'matchmaking-outcome', operation, details: { format } },
        status: 'ok',
        durationMs: Math.max(0, durationMs)
    });
}

/** After commit only. A search belongs to one queue unit, a proposal to one whole cohort. */
export function recordMatchmakingOutcomes(
    sink: RallarTimingSink | undefined,
    before: Pick<MatchmakingRepository.Read, 'pool' | 'partySearches'>,
    transition: MatchmakingTransition | null
): void {
    if (!sink || !transition) {
        return;
    }
    const previous = new Map(before.pool.proposals.map((row) => [row.roomRef.groupId, row.createdAtEpochMs]));
    for (const proposal of transition.pool.proposals) {
        if (previous.get(proposal.roomRef.groupId) === proposal.createdAtEpochMs) {
            continue;
        }
        for (const unit of computeOrderedUnits(proposal.participants, transition.partySearches)) {
            recordMatchmakingOutcome(sink, {
                operation: 'wait',
                format: unit.format,
                durationMs: proposal.createdAtEpochMs - unit.searches[0]!.createdAtEpochMs
            });
        }
    }
    if (!transition.finished.length) {
        return;
    }
    const key = (search: MatchmakingSearch) =>
        matchmakingFinishedKey(before.pool.scope, search.principalId, search.searchId);
    const finished = new Map(transition.finished.map((search) => [key(search), search]));
    const units = computeOrderedUnits(before.pool.searching, before.partySearches);
    if (transition.expiredArrival) {
        units.push(transition.expiredArrival);
    }
    for (const unit of units) {
        const search = unit.searches[0]!;
        if (finished.get(key(search))?.reason === 'search-timeout') {
            recordMatchmakingOutcome(sink, {
                operation: 'search-timeout',
                format: unit.format,
                durationMs: search.expiresAtEpochMs - search.createdAtEpochMs
            });
        }
    }
    for (const proposal of before.pool.proposals) {
        const result = finished.get(key(proposal.participants[0]!));
        if (result?.reason === 'matched' || result?.reason === 'confirmation-timeout') {
            const format = computeOrderedUnits(proposal.participants, before.partySearches)[0]!.format;
            const expired = result.reason === 'confirmation-timeout';
            const end = expired ? proposal.expiresAtEpochMs : result.completedAtEpochMs;
            recordMatchmakingOutcome(sink, {
                operation: expired ? 'confirmation-timeout' : format === 'event' ? 'hosted' : 'started',
                format,
                durationMs: end - proposal.createdAtEpochMs
            });
        }
    }
}
