import { heartsCourt } from '../rallar-cards/public-description.ts';
import { minimumPlayers, publicDescription as trivia } from '../rallar-party/public-description.ts';
import { nightGames } from '../rallar-table/src/game-night/round.ts';
import { isEventGame } from '../rallar-table/src/game-night/table-layout.ts';

export const activityNames = { ...nightGames, [heartsCourt.id]: heartsCourt.name, [trivia.id]: trivia.name };
export const courtCapacities = { table: 2, [heartsCourt.id]: heartsCourt.capacity, [trivia.id]: trivia.capacity };

const triviaCourt = {
    id: trivia.id,
    name: trivia.name,
    capacity: trivia.capacity,
    app: 'Party',
    description: 'Two to six players. Each player opens Trivia in Party from their own seat.',
    resultReady: 'the match in Party is finished',
    minimumPlayers
};

export function resolveNightDestination(activity: string | undefined) {
    if (activity === heartsCourt.id) {
        return heartsCourt;
    }
    if (activity === trivia.id) {
        return triviaCourt;
    }
    if (isEventGame(activity)) {
        return {
            id: activity,
            name: nightGames[activity],
            capacity: courtCapacities.table,
            app: 'Table',
            description: 'Two players. Open the board in Table from your own seat.',
            resultReady: 'the match in Table is finished and both pages confirmed its result'
        };
    }
}

export function isNightCourt(activity: string | undefined, capacity: number): activity is keyof typeof activityNames {
    return resolveNightDestination(activity)?.capacity === capacity;
}
