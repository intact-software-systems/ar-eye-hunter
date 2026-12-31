import type { Difficulty } from '../computer-match.tsx';
import {
    computeBuild,
    routes,
    toTiles
} from './routes.ts';
import type { Action, View } from './signal-runs.ts';

const options = [...routes].map((route) => ({ route, tiles: toTiles(route) }));

export function chooseTurn(view: View, level: Difficulty, random: number): Action | undefined {
    if (view.result) {
        return;
    }
    const fallback = view.stockCount ? 'draw' : 'pass';
    const choices = computeChoices(view, level);
    if (!choices.length) {
        return fallback;
    }
    if (level === 'Easy') {
        return choices[Math.floor(random * choices.length)].routes;
    }
    const best = choices.reduce((best, choice) => choice.value > best.value ? choice : best);
    return best.routes;
}

function computeChoices(view: View, level: Difficulty) {
    const choices = [];
    const available = new Set([...view.rack, ...view.routes.flatMap(toTiles)]);
    const possible = options.filter((option) => option.tiles.every((tile) => available.has(tile)));
    for (const option of possible) {
        const used = view.routes.filter((route) => option.tiles.some((tile) => route.includes(tile)));
        if (used.length > 0 && level === 'Beginner') {
            continue;
        }
        const keep = view.routes.filter((route) => !used.includes(route));
        const stranded = used.flatMap(toTiles).filter((tile) => !option.tiles.includes(tile));
        const drafts = level === 'Expert'
            ? completeRoutes({ available, possible, draft: [...keep, option.route], stranded })
            : [[...keep, option.route]];
        for (const draft of drafts) {
            const build = computeBuild(view, draft, view.side);
            if (build) {
                const size = view.rack.length - build.remaining.length;
                const value = level === 'Beginner' ? -size : level === 'Medium' ? size : build.points;
                choices.push({ routes: draft, value });
            }
        }
    }
    return choices;
}

interface RouteSearch {
    readonly available: ReadonlySet<string>;
    readonly possible: typeof options;
    readonly draft: readonly string[];
    readonly stranded: readonly string[];
}
function completeRoutes({ available, possible, draft, stranded }: RouteSearch) {
    const remaining = new Set(available);
    for (const tile of draft.flatMap(toTiles)) {
        remaining.delete(tile);
    }
    const choices = [draft];
    for (const option of possible) {
        if (
            !stranded.every((tile) => option.tiles.includes(tile)) || !option.tiles.every((tile) => remaining.has(tile))
        ) {
            continue;
        }
        choices.push([...draft, option.route]);
    }
    return choices;
}
