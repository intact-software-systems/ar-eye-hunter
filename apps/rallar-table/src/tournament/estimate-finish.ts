import { gameFor, type CupState } from './cup.ts';
import type { TournamentView } from './roster.ts';

const minutesFor = {
    'mist-patrol': 15,
    'festival-faces': 10,
    'ridge-lines': 15,
    'night-market': 15,
    waypoints: 15,
    'lantern-case': 15,
    'word-ferries': 15,
    'signal-runs': 15,
    'harbor-tiles': 10,
    sugoroku: 10,
    checkers: 15,
    battleship: 15,
    dominoes: 15,
    hex: 15,
    reversi: 15,
    'nine-mens-morris': 20,
    mancala: 15,
    hnefatafl: 30,
    ludo: 30,
    'chinese-checkers': 30,
    backgammon: 20,
    chess: 30,
    shogi: 45,
    xiangqi: 30,
    go: 15,
    'go-13': 30,
    'go-19': 60,
    'four-in-a-row': 5,
    'black-hole': 10,
    stigespill: 10,
    'stigespill-tactical': 20
} satisfies Record<CupState['game'], number>;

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
    const durations = new Set<number>();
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
        const minutes = minutesFor[gameFor(preview, matches[0])];
        durations.add(minutes);
        duration += minutes * Math.max(
            Math.ceil(matches.length / preview.tableCount),
            Math.ceil(needsStation / Math.max(stations.length, 1))
        );
    }
    const pace = [...durations].sort((a, b) => a - b).join(' or ');
    return 'Estimated finish · about ' + duration + ' minutes from start at ' + pace +
        ' minutes per match, allowing for shared stations.';
}
