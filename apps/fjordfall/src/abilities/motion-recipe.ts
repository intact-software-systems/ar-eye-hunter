import { AREA, computeVolume, GRID_SIZE } from '../drawing/extrusion.ts';
import { wholeCreation } from '../parts/animation-track.ts';
import { createClip, type AnimationKey } from '../parts/animation.ts';
import { movementPath } from '../parts/movement-path.ts';
import { defaultBehavior } from '../play/autonomy.ts';
import type { Swimming, SwimSchedule } from '../play/swim.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { abilityConflict, abilityLabel, controlsMotion, isTravelControl, setAbility } from './ability.ts';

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

function animate(
    item: WorldObject,
    id: string,
    recipe: Extract<MotionRecipe, { kind: 'Walk' | 'Moving platform' | 'Living plant'; }>
): WorldObject | string {
    const parts = item.parts ?? [];
    if (parts.some((part) => part.whole)) {
        return 'Remove the existing whole creation clip in Animate first.';
    }
    if (parts.length >= 32) {
        return 'Free a part slot in Parts first.';
    }
    const track = wholeCreation(item);
    const volume = computeVolume(item.sketch);
    const pivot = track.pivot - Math.floor((track.pivot % AREA) / GRID_SIZE) * GRID_SIZE + volume.minRow * GRID_SIZE;
    const plant = recipe.kind === 'Living plant';
    const clip = createClip('Swing', 'z', 1);
    const duration = plant ? recipe.duration : Math.max(.3, 1.6 / recipe.speed);
    const keys = clip.keys.map((key, index): AnimationKey => ({
        ...key,
        time: key.time * duration,
        rotation: [0, 0, key.rotation[2] * (plant ? recipe.sway : 7) / 60],
        translation: [0, !plant && index % 2 ? 1 : 0, 0]
    }));
    const motion = {
        ...track,
        id,
        pivot,
        axis: 'z' as const,
        ability: 'Automatic' as const,
        clip: { ...clip, keys, name: recipe.kind, duration }
    };
    return { ...item, parts: [...parts, motion] };
}

interface RecipeInput {
    readonly world: FjordWorld;
    readonly item: WorldObject;
    readonly recipe: MotionRecipe;
    readonly trackId: string;
    readonly destination: string;
}
export function applyRecipe({ world, item, recipe, trackId, destination }: RecipeInput): WorldObject | string {
    const enabled = item.abilities?.enabled ?? [];
    if (recipe.kind === 'Living plant') {
        return animate(item, trackId, recipe);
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
    if (item.swim) {
        return 'This creation already swims. Edit its swim settings first.';
    }
    if (item.behavior) {
        return 'Remove the existing autonomous behavior in Shape first.';
    }
    if ((recipe.kind === 'Moving platform' || recipe.kind === 'Walk') && item.abilities?.route.length) {
        return 'Remove the existing movement path first.';
    }
    const travel = recipe.kind === 'Fly' || recipe.kind === 'Vehicle';
    const owner = enabled.find((name) =>
        (controlsMotion(name) && !(travel && isTravelControl(name))) ||
        ['Follow', 'Move', 'Spin', 'Pick up', 'Open and close'].includes(name)
    );
    if (owner) {
        return 'Remove ' + abilityLabel(owner) + ' in Abilities first.';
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
            const door = setAbility(item, 'Open and close', true);
            const conflict = abilityConflict(door);
            if (conflict) {
                return conflict;
            }
            if (!recipe.bell) {
                return door;
            }
            if (enabled.includes('Play sound')) {
                return 'Remove Play sound before adding a doorbell.';
            }
            const audible = setAbility(door, 'Play sound', true);
            return { ...audible, abilities: { ...audible.abilities!, sound: 'Bell' } };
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
            const { direction, distance } = recipe;
            const x = item.x + (direction === 'Left' ? -distance : direction === 'Right' ? distance : 0);
            const z = item.z + (direction === 'Forward' ? -distance : direction === 'Back' ? distance : 0);
            const result = movementPath({ ...item, speed: recipe.speed }, [{ x, z }], world);
            if (!result.item) {
                return result.problem;
            }
            return recipe.kind === 'Walk'
                ? animate(result.item, trackId, recipe)
                : { ...result.item, abilities: { ...result.item.abilities, rideable: true } };
        }
    }
}
