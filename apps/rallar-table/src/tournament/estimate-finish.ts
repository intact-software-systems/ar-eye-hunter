import { gameFor } from './cup.ts';
import type { TournamentView } from './roster.ts';

function minutesFor(game: 'checkers' | 'four-in-a-row') {
    return game === 'checkers' ? 15 : 5;
}
export function estimateFinish({ preview, entrants, stations }: TournamentView) {
    if (!preview) {
        return '';
    }
    const shared = new Set(entrants.filter((player) => !player.personal).map((player) => player.id));
    if (shared.size && !stations.length) {
        return 'Estimated finish · pair a station for a digital estimate, or play on a physical board.';
    }
    const sharedSlots = new Set<number>();
    let duration = 0;
    const minutes = minutesFor(preview.game);
    for (const round of new Set(preview.draw.matches.map((match) => match.round))) {
        const matches = preview.draw.matches.filter((match) => match.round === round);
        let needsStation = 0;
        for (const { slot, players, sources } of matches) {
            const possibleWinner = sources?.some((source) => sharedSlots.has(source)) ||
                (preview.draw.format === 'winner-stays' && sharedSlots.has(slot - 1));
            if (possibleWinner || players.some((id) => id !== null && shared.has(id))) {
                sharedSlots.add(slot);
                needsStation++;
            }
        }
        duration += minutesFor(gameFor(preview, matches[0])) * Math.max(
            Math.ceil(matches.length / preview.tableCount),
            Math.ceil(needsStation / Math.max(stations.length, 1))
        );
    }
    const pace = preview.mixedGames ? '5 or 15' : minutes;
    return 'Estimated finish · about ' + duration + ' minutes from start at ' + pace +
        ' minutes per match, allowing for shared stations.';
}
