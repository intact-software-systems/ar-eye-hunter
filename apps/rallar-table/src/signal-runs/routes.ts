const lines = ['A', 'B', 'C', 'D'];
export const tiles = lines.flatMap((line) => Array.from({ length: 7 }, (_, i) => line + (i + 1)));
export const routes = computeRoutes();
export const goals = ['Express · Run of 4+', 'Junction · Group of 3+', 'Hub · Group of 4'];
interface Build {
    readonly points: number;
    readonly owners: readonly number[];
    readonly remaining: readonly string[];
}
interface RoutePlan {
    readonly routes: readonly string[];
    readonly rack: readonly string[];
    readonly goals: readonly number[];
}

function computeRoutes() {
    const legal = new Set<string>();
    for (const line of lines) {
        const row = tiles.filter((tile) => tile.startsWith(line));
        for (let start = 0; start <= 4; start++) {
            for (let end = start + 3; end <= 7; end++) {
                legal.add(row.slice(start, end).join(''));
            }
        }
    }
    for (let number = 1; number <= 7; number++) {
        const group = lines.map((line) => line + number);
        legal.add(group.join(''));
        for (const index of group.keys()) {
            legal.add(group.toSpliced(index, 1).join(''));
        }
    }
    return legal;
}

export function toTiles(route: string): string[] {
    return route.match(/../g) ?? [];
}

export function computeBuild(plan: RoutePlan, draft: readonly string[], side: number): Build | undefined {
    const placed = new Set(draft.flatMap(toTiles));
    const remaining = plan.rack.filter((tile) => !placed.has(tile));
    const played = plan.rack.length - remaining.length;
    const previous = plan.routes.flatMap(toTiles);
    const valid = draft.every((route) => routes.has(route)) && played > 0 &&
        previous.every((tile) => placed.has(tile)) && placed.size === previous.length + played &&
        placed.size === draft.join('').length / 2;
    if (!valid) {
        return;
    }
    const earned = [
        draft.some((route) => route.length >= 8 && route[0] === route[2]),
        draft.some((route) => route[0] !== route[2]),
        draft.some((route) => route.length === 8 && route[0] !== route[2])
    ];
    const owners = plan.goals.map((owner, index) => owner === -1 && earned[index] ? side : owner);
    const bonuses = owners.filter((owner, index) => owner !== plan.goals[index]).length;
    return { remaining, owners, points: 2 * played + 5 * bonuses + (remaining.length ? 0 : 6) };
}
