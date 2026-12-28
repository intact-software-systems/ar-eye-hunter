import type { TournamentView } from './roster.ts';

function numberPrefix(id: number) {
    return '#' + id + ' · ';
}

export function entrantLabel(view: TournamentView, id: number) {
    const player = view.entrants.find((entry) => entry.id === id);
    if (!player) {
        return 'Player ' + id;
    }
    const namesake = view.entrants.some((other) => other.id !== id && other.label === player.label);
    return namesake || player.label.startsWith('#') ? numberPrefix(id) + player.label : player.label;
}

export function screenLabel(view: TournamentView, id: number) {
    const label = entrantLabel(view, id);
    const characters = Array.from(label);
    if (characters.length <= 13) {
        return label;
    }
    const prefix = numberPrefix(id);
    const name = label.startsWith(prefix) ? characters.slice(prefix.length) : characters;
    const room = 15 - prefix.length;
    if (room < 2) {
        return '#' + id;
    }
    return prefix + (name.length <= room ? name.join('') : name.slice(0, room - 1).join('').trimEnd() + '…');
}
