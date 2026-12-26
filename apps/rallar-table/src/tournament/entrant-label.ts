import type { TournamentView } from './roster.ts';

export function entrantLabel(view: TournamentView, id: number) {
    const player = view.entrants.find((entry) => entry.id === id);
    if (!player) {
        return 'Player ' + id;
    }
    return view.entrants.some((other) => other.id !== id && other.label === player.label)
        ? '#' + id + ' · ' + player.label
        : player.label;
}
