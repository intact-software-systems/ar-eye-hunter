import { toParticipantCode } from '../../../packages/shared/api/room-events/to-participant-code.ts';
import type { EveningStandings, Standing } from '../src/game-night/standings/standings.ts';
import type { Outcome } from '../src/table-match.ts';
import type { RoundAccess } from './verify-round.ts';

export class EveningScores {
    private readonly people = new Map<string, Standing>();
    private readonly computer = new Map<string, Standing>();

    record(roster: readonly RoundAccess[], { winner }: Outcome) {
        const scores = roster.length === 1 ? this.computer : this.people;
        for (const [seat, { principalId }] of roster.entries()) {
            const previous = scores.get(principalId);
            scores.set(principalId, {
                player: toParticipantCode(principalId),
                wins: (previous?.wins ?? 0) + Number(winner === seat),
                draws: (previous?.draws ?? 0) + Number(winner === 'draw'),
                losses: (previous?.losses ?? 0) + Number(winner !== 'draw' && winner !== seat)
            });
        }
    }

    toStandings(): EveningStandings {
        return {
            people: [...this.people.values()].sort(compareStandings),
            computer: [...this.computer.values()].sort(compareStandings)
        };
    }
}

function compareStandings(left: Standing, right: Standing) {
    return right.wins - left.wins || right.draws - left.draws || left.player.localeCompare(right.player);
}
