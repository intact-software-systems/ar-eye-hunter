import { controlsMotion } from '../abilities/ability.ts';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
export const objectives = [
    'Checkpoint',
    'Collect',
    'Craft',
    'Finish',
    'Deliver',
    'Build',
    'Switch',
    'Hazard',
    'Spawn'
] as const;
export type Objective =
    & {
        readonly object: string;
        readonly points: number;
        readonly item: string;
        readonly dialogue?: string;
    }
    & (
        | { readonly kind: Exclude<typeof objectives[number], 'Craft'>; }
        | { readonly kind: 'Craft'; readonly ingredients: readonly [string, string]; }
    );
export const outcomes = [
    'The Floating Village',
    'The Great Migration',
    'The Sleeping Mountain',
    'The Last Firefly',
    'The Impossible Railway',
    'The Festival of Dragons'
] as const;
export interface GameDefinition {
    readonly outcome?: typeof outcomes[number];
    readonly rounds?: number;
    readonly quest?: boolean;
    readonly diving?: boolean;
    readonly instructions: string;
    readonly seconds: number;
    readonly teams: boolean;
    readonly goal: number;
    readonly spawn: GroundPoint;
    readonly objectives: readonly Objective[];
}
export function gameIssues(game: GameDefinition, objects: readonly WorldObject[]) {
    if (
        game.outcome &&
        (game.objectives.length !== 3 || game.objectives.some((g) => g.kind !== 'Checkpoint') || game.rounds ||
            game.quest)
    ) {
        return ['Keep three different drawings in the adventure or choose Free play.'];
    }
    if (game.quest && game.objectives.some((goal) => goal.kind === 'Build' || goal.kind === 'Switch')) {
        return ['Remove Build and Switch objectives before starting an ordered quest.'];
    }
    const seen = new Set<string>();
    for (const goal of game.objectives) {
        const item = objects.find((candidate) => candidate.id === goal.object);
        if (seen.has(goal.object) || !item) {
            return ['Each objective needs a different existing creation.'];
        }
        if (goal.kind === 'Craft' && goal.ingredients.includes(goal.item || item.name)) {
            return ['Choose a crafted item different from both ingredients.'];
        }
        if (goal.kind === 'Build') {
            const moves = item.abilities?.enabled.some((name) =>
                controlsMotion(name) || ['Follow', 'Move', 'Pick up', 'Open and close', 'Spin'].includes(name)
            );
            if (moves || item.height || item.swim || item.behavior) {
                return [item.name + ' needs to stay on the ground and still to be a build site.'];
            }
        }
        seen.add(goal.object);
    }
    return [];
}
export interface Score {
    readonly name: string;
    readonly points: number;
}
export interface GameStatus {
    readonly hornLabel?: 'Sing';
    readonly scores: readonly Score[];
    readonly seconds: number;
    readonly result: string;
    readonly instruction: string;
    readonly place: number;
    readonly progress: string;
    readonly inventory: readonly string[];
}

export function ruleGifts(objects: readonly WorldObject[]) {
    const available = new Set<string>();
    for (const item of objects) {
        for (const rule of item.rules) {
            for (const action of rule.actions) {
                if (action.kind === 'Give item') {
                    available.add(action.name);
                }
            }
        }
    }
    return available;
}

// Start with independent sources. A station cannot depend on its own output, even through another station.
export function ingredientChoices(objects: readonly WorldObject[], goals: readonly Objective[], station: string) {
    const names = new Map(objects.map((item) => [item.id, item.name]));
    const available = ruleGifts(objects);
    const sources = goals.filter((goal) =>
        goal.object !== station && (goal.kind === 'Collect' || goal.kind === 'Craft')
    );
    let before;
    do {
        before = available.size;
        for (const goal of sources) {
            if (goal.kind === 'Craft' && !goal.ingredients.every((part) => available.has(part))) {
                continue;
            }
            const label = goal.item || names.get(goal.object);
            if (label?.trim()) {
                available.add(label);
            }
        }
    }
    while (before < available.size);
    return [...available];
}

export function standingLabel(game: GameStatus) {
    return game.progress + ' · ' + game.seconds + 's' + (game.place ? ' · Place ' + game.place : '');
}
