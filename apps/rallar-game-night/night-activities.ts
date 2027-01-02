import { heartsCourt } from '../rallar-cards/public-description.ts';
import { minimumPlayers, publicDescription as trivia } from '../rallar-party/public-description.ts';
import { replayedGames, type ReplayedGame } from '../rallar-table/public-description.ts';

export type NightActivity = NightDestination['id'];

export const activityNames = Object.fromEntries(
    [...replayedGames, heartsCourt, trivia].map(({ id, name }) => [id, name])
) as Readonly<Record<NightActivity, string>>;
export const courtCapacities = { table: 2, [heartsCourt.id]: heartsCourt.capacity, [trivia.id]: trivia.capacity };

interface TableCourt {
    readonly id: ReplayedGame;
    readonly name: string;
    readonly capacity: number;
    readonly app: 'Table';
    readonly description: string;
    readonly resultReady: string;
}

type NightDestination = typeof heartsCourt | typeof triviaCourt | TableCourt;

const triviaCourt = {
    id: trivia.id,
    name: trivia.name,
    capacity: trivia.capacity,
    app: 'Party',
    description: 'Two to six players. Each player opens Trivia in Party from their own seat.',
    resultReady: 'the match in Party is finished',
    minimumPlayers
} as const;

export function resolveNightDestination(activity: string | undefined): NightDestination | undefined {
    if (activity === heartsCourt.id) {
        return heartsCourt;
    }
    if (activity === trivia.id) {
        return triviaCourt;
    }
    const game = replayedGames.find(({ id }) => id === activity);
    if (game) {
        return {
            id: game.id,
            name: game.name,
            capacity: courtCapacities.table,
            app: 'Table',
            description: 'Two players. Open the board in Table from your own seat.',
            resultReady: 'the match in Table is finished and both pages confirmed its result'
        };
    }
}

export function isNightCourt(activity: string | undefined, capacity: number): activity is NightActivity {
    return resolveNightDestination(activity)?.capacity === capacity;
}
