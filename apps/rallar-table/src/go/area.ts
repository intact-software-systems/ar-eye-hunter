import type { Seat } from '../table-match.ts';
import type { Position } from './go.ts';
import { computeGroup, points } from './stones.ts';

export const komi = 7.5;

export interface Area {
    readonly owners: readonly (Seat | null)[];
    readonly black: number;
    readonly white: number;
    readonly neutral: number;
}

export function computeArea({ board, dead }: Position): Area {
    const live = board.map((stone, point) => dead.includes(point) ? null : stone);
    const owners = live.slice();
    const visited = new Set<number>();
    for (const point of points) {
        if (live[point] !== null || visited.has(point)) {
            continue;
        }
        const { members, border } = computeGroup(live, point);
        const colours = new Set([...border].map((next) => live[next]));
        const owner = colours.size === 1 ? [...colours][0] : null;
        for (const member of members) {
            visited.add(member);
            owners[member] = owner;
        }
    }
    const black = owners.filter((owner) => owner === 0).length;
    const white = owners.filter((owner) => owner === 1).length;
    return { owners, black, white: white + komi, neutral: points.length - black - white };
}
