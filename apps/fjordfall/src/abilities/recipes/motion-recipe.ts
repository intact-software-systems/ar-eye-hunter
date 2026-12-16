import { movementPath } from '../../parts/movement-path.ts';
import { defaultBehavior } from '../../play/autonomy.ts';
import type { Swimming, SwimSchedule } from '../../play/swimming/swim.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { abilityConflict, setAbility } from '../ability.ts';
import { animateRecipe } from './animate-recipe.ts';
import { motionConflict } from './motion-conflict.ts';

export const recipeNames = [
    'Swim',
    'Fly',
    'Companion',
    'Vehicle',
    'Walk',
    'Wander',
    'Living plant',
    'Door',
    'Portal',
    'Moving platform'
] as const;
export type MotionRecipe =
    | {
        readonly kind: 'Swim';
        readonly schedule?: SwimSchedule;
        readonly speed: number;
        readonly personality: Swimming['personality'];
        readonly nearby: boolean;
        readonly radius: number;
    }
    | { readonly kind: 'Vehicle' | 'Fly'; readonly speed: number; readonly horn: boolean; readonly lights: boolean; }
    | { readonly kind: 'Companion' | 'Wander'; readonly speed: number; readonly distance: number; }
    | {
        readonly kind: 'Moving platform' | 'Walk';
        readonly speed: number;
        readonly distance: number;
        readonly direction: 'Left' | 'Right' | 'Forward' | 'Back';
    }
    | { readonly kind: 'Living plant'; readonly sway: number; readonly duration: number; }
    | { readonly kind: 'Door'; readonly bell: boolean; }
    | { readonly kind: 'Portal'; readonly solid: boolean; };

export function createRecipe(kind: typeof recipeNames[number]): MotionRecipe {
    switch (kind) {
        case 'Swim':
            return { kind, speed: 2, personality: 'Curious', nearby: false, radius: 6 };
        case 'Vehicle':
        case 'Fly':
            return { kind, speed: 8, horn: true, lights: true };
        case 'Companion':
        case 'Wander':
            return { kind, speed: 3, distance: kind === 'Companion' ? 2 : 6 };
        case 'Moving platform':
        case 'Walk':
            return { kind, speed: 2, distance: 4, direction: 'Right' };
        case 'Living plant':
            return { kind, sway: 12, duration: 4 };
        case 'Door':
            return { kind, bell: false };
        case 'Portal':
            return { kind, solid: false };
    }
}

interface RecipeInput {
    readonly world: FjordWorld;
    readonly item: WorldObject;
    readonly recipe: MotionRecipe;
    readonly trackId: string;
    readonly destination: string;
}
export function applyRecipe({ world, item, recipe, trackId, destination }: RecipeInput): WorldObject | string {
    if (recipe.kind === 'Living plant') {
        return animateRecipe(item, trackId, recipe);
    }
    if (recipe.kind === 'Portal') {
        if (!world.objects.some((other) => other.id === destination && other.id !== item.id)) {
            return 'Choose another creation as the destination.';
        }
        if (item.abilities?.destination && item.abilities.destination !== destination) {
            return 'Remove the existing Teleport link first.';
        }
        const portal = setAbility(item, 'Teleport', true);
        return { ...portal, solid: recipe.solid, abilities: { ...portal.abilities!, destination } };
    }
    const issue = motionConflict(item, recipe);
    if (issue) {
        return issue;
    }
    switch (recipe.kind) {
        case 'Swim': {
            const swim: Swimming = {
                personality: recipe.personality,
                ...(recipe.schedule ? { schedule: recipe.schedule } : {}),
                mode: recipe.nearby ? 'Stay nearby' : 'Free swim',
                radius: recipe.radius,
                route: []
            };
            return { ...item, speed: recipe.speed, swim, solid: false };
        }
        case 'Vehicle':
        case 'Fly': {
            const driven = setAbility(item, recipe.kind === 'Vehicle' ? 'Drive' : 'Fly', true);
            return abilityConflict(driven) ||
                {
                    ...driven,
                    speed: recipe.speed,
                    abilities: { ...driven.abilities!, horn: recipe.horn, lights: recipe.lights }
                };
        }
        case 'Door': {
            return doorRecipe(item, recipe.bell);
        }
        case 'Companion':
        case 'Wander': {
            const behavior = defaultBehavior(item);
            return {
                ...item,
                speed: recipe.speed,
                behavior: recipe.kind === 'Wander'
                    ? { ...behavior, kind: 'Wander', range: recipe.distance }
                    : { ...behavior, spacing: recipe.distance }
            };
        }
        case 'Walk':
        case 'Moving platform': {
            return routeRecipe({ item, world, recipe, trackId });
        }
    }
}
function doorRecipe(item: WorldObject, bell: boolean): WorldObject | string {
    const door = setAbility(item, 'Open and close', true);
    const conflict = abilityConflict(door);
    if (conflict) {
        return conflict;
    }
    if (!bell) {
        return door;
    }
    if (item.abilities?.enabled.includes('Play sound')) {
        return 'Remove Play sound before adding a doorbell.';
    }
    const audible = setAbility(door, 'Play sound', true);
    return { ...audible, abilities: { ...audible.abilities!, sound: 'Bell' } };
}
function routeRecipe(
    { item, world, recipe, trackId }: Pick<RecipeInput, 'item' | 'world' | 'trackId'> & {
        recipe: Extract<MotionRecipe, { kind: 'Walk' | 'Moving platform'; }>;
    }
): WorldObject | string {
    const { direction, distance } = recipe;
    const x = item.x + (direction === 'Left' ? -distance : direction === 'Right' ? distance : 0);
    const z = item.z + (direction === 'Forward' ? -distance : direction === 'Back' ? distance : 0);
    const result = movementPath({ ...item, speed: recipe.speed }, [{ x, z }], world);
    if (!result.item) {
        return result.problem;
    }
    return recipe.kind === 'Walk'
        ? animateRecipe(result.item, trackId, recipe)
        : { ...result.item, abilities: { ...result.item.abilities, rideable: true } };
}
