import { Either } from '../../../../packages/shared/resilience/Either.ts';

import {
    physicalStatus,
    type CupCommand,
    type PhysicalReport
} from '../../src/tournament/cup.ts';
import type { Roster } from './compute-roster.ts';
import type { Assignment } from './cup.ts';

export function createPhysicalReport(players: readonly [number, number], roster: Roster): PhysicalReport {
    const needsWitness = players.some((id) => roster.entrants.find((player) => player.id === id)?.owner === null);
    return { reports: [null, null], needsWitness };
}

export function computePhysicalReport(
    { physical, players }: Assignment,
    command: Extract<CupCommand, { type: 'report' | 'witness'; }>
): Either<string, PhysicalReport | number | 'draw'> {
    if (!physical) {
        return Either.ofLeft('Only physical tables accept reports.');
    }
    const [first, second] = physical.reports;
    if (command.type === 'witness') {
        return physical.needsWitness && first !== null && physicalStatus(physical) === 'agreed'
            ? Either.ofRight(first)
            : Either.ofLeft('Wait for both players to agree.');
    }
    const { outcome, seat } = command;
    if (outcome !== 'draw' && !players.includes(outcome)) {
        return Either.ofLeft('Choose one of the two players.');
    }
    const updated: PhysicalReport = { ...physical, reports: seat === 0 ? [outcome, second] : [first, outcome] };
    return Either.ofRight(!updated.needsWitness && physicalStatus(updated) === 'agreed' ? outcome : updated);
}
