import { controlsMotion } from '../abilities/ability.ts';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
export const objectives = ['Checkpoint', 'Collect', 'Finish', 'Deliver', 'Build', 'Switch', 'Hazard', 'Spawn'] as const;
export interface Objective {
    readonly object: string;
    readonly kind: typeof objectives[number];
    readonly points: number;
    readonly item: string;
}
export interface GameDefinition {
    readonly diving?: boolean;
    readonly instructions: string;
    readonly seconds: number;
    readonly teams: boolean;
    readonly goal: number;
    readonly spawn: GroundPoint;
    readonly objectives: readonly Objective[];
}
export function gameIssues(game: GameDefinition, objects: readonly WorldObject[]) {
    const seen = new Set<string>();
    for (const goal of game.objectives) {
        const item = objects.find((candidate) => candidate.id === goal.object);
        if (seen.has(goal.object) || !item) {
            return ['Each objective needs a different existing creation.'];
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
    readonly scores: readonly Score[];
    readonly seconds: number;
    readonly result: string;
    readonly instruction: string;
    readonly place: number;
    readonly progress: string;
    readonly inventory: readonly string[];
}
