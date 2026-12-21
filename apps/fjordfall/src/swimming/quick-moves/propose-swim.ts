import { proposePower } from '../../abilities/movement-power.ts';
import { motionConflict } from '../../abilities/recipes/motion-conflict.ts';
import { createRecipe } from '../../abilities/recipes/motion-recipe.ts';
import { PlayObject } from '../../play/play-object.ts';
import { swimHomeClearance } from '../../play/swimming/swim-issue.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { placementSizes } from '../../world/placement/placement-sizes.ts';
import type { Destination } from '../../world/release-creation.ts';
import { prepareWaterPlacement } from '../../world/release/launch.ts';
import type { Studio } from '../../world/studio.ts';
import { prepareIsland, swimTrial } from '../prepare-island.ts';
import type { MoveOffer } from './propose-moves.ts';

const shallowDepth = 2;

function resolveShallowCopy(source: WorldObject) {
    if (source.scale !== undefined || source.swim || swimHomeClearance(source).height <= shallowDepth) {
        return source;
    }
    const scale = placementSizes.findLast((size) =>
        size < 1 && swimHomeClearance({ ...source, scale: size }).height <= shallowDepth
    );
    return scale ? { ...source, scale } : source;
}

function swimSize(source: WorldObject, fish: WorldObject) {
    const scale = fish.scale ?? 1;
    if (scale >= (source.scale ?? 1)) {
        return;
    }
    const shallow = swimHomeClearance(fish).height <= shallowDepth;
    return Math.round(scale * 100) + '%' + (shallow ? ' for shallow water' : '');
}

function proposeCoveSwim(
    studio: Studio,
    source: WorldObject,
    origin: FjordWorld
): Omit<MoveOffer, 'reason'> | undefined {
    const swimmer = proposePower(origin, source, 'Swim');
    if (typeof swimmer === 'string') {
        return;
    }
    const local = prepareWaterPlacement({
        source: { ...swimmer, x: 11, z: -14 },
        origin,
        destination: origin,
        nextId: studio.nextId,
        gridSnap: studio.gridSnap
    });
    if (typeof local !== 'string') {
        return { move: 'Swim', model: source, destination: origin, world: local.world, item: local.item };
    }
}

export function proposeSwim(
    studio: Studio,
    source: WorldObject,
    origin: FjordWorld
): Omit<MoveOffer, 'reason'> | string {
    const recipe = createRecipe('Swim');
    if (recipe.kind !== 'Swim' || new PlayObject(source).broken) {
        return 'Check your creation before swimming.';
    }
    const conflict = motionConflict(source, recipe);
    if (conflict) {
        return conflict;
    }
    if (!origin.terrain && !origin.game) {
        const local = proposeCoveSwim(studio, source, origin);
        if (local) {
            return local;
        }
    }
    let issue = 'Choose Swim to check water and placement.';
    const item = resolveShallowCopy(source);
    const destinations: Destination[] = origin.game ? ['Archipelago'] : [origin, 'Archipelago'];
    for (const destination of destinations) {
        const prepared = prepareIsland({ studio, item }, destination);
        const trial = swimTrial({ prepared, recipe, history: [], route: [] });
        if (trial && !trial.issue) {
            return {
                move: 'Swim',
                model: source,
                destination,
                world: trial.world,
                item: trial.fish,
                swimSize: swimSize(source, trial.fish)
            };
        }
        issue = trial?.issue ?? prepared.error ?? issue;
    }
    return issue;
}
