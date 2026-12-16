import { abilityConflict, setAbility } from '../abilities/ability.ts';
import { inside } from '../terrain/voxel-world.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { computeFootprint, onGround } from '../world/geometry/footprint.ts';

export function movementPath(source: WorldObject, route: readonly GroundPoint[], world: FjordWorld) {
    const moving = setAbility(source, 'Move', true);
    const problem = source.behavior ? 'Remove the existing behaviour to use a path.' : abilityConflict(moving);
    if (problem) {
        return { problem };
    }
    if (!route.length || route.length > 32) {
        return { problem: 'Choose 1 to 32 points.' };
    }
    const footprint = computeFootprint(source);
    for (const { x, z } of route) {
        if (
            !Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > 1000 || Math.abs(z) > 1000 ||
            !(world.terrain ? inside(world.terrain, x, z) : onGround({ ...footprint, x, z }))
        ) {
            return { problem: 'Choose a spot on land with room for your creation.' };
        }
    }
    return { item: { ...moving, abilities: { ...moving.abilities!, route } }, problem: '' };
}
