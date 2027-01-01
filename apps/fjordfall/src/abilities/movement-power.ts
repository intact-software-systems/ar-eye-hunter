import { computeFollowingDistance } from '../play/companions/travelling-companion.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { abilityConflict, movesCreation, setAbility } from './ability.ts';
import { applyRecipe, createRecipe } from './recipes/motion-recipe.ts';
import { activeGait, proposeGait, proposeTravel } from './travel/travel-design.ts';

export const movementPowers = ['Stay', 'Walk', 'Crawl', 'Swim', 'Fly', 'Drive', 'Float', 'Follow'] as const;

export type MovementPower = typeof movementPowers[number];

export function currentMovements(item: WorldObject) {
    const names: string[] = item.swim ? ['Swim'] : item.behavior ? [item.behavior.kind] : [];
    for (const ability of item.abilities?.enabled ?? []) {
        if (movesCreation(ability)) {
            names.push(ability === 'Drive' ? activeGait(item) ?? ability : ability);
        }
    }
    if (item.rules.some((rule) => rule.actions.some((action) => action.kind === 'Drive'))) {
        names.push('Drive rule');
    }
    return names.length ? names : ['Stay'];
}

function stopMovement(source: WorldObject, next: MovementPower): WorldObject {
    const { swim, behavior, abilities, ...still } = source;
    if (!abilities) {
        return still;
    }
    const enabled = abilities.enabled.filter((name) => !movesCreation(name));
    if (!enabled.length && (next === 'Stay' || next === 'Swim' || next === 'Follow')) {
        return still;
    }
    const { rideable, moveNearby, ...effects } = abilities;
    const route = abilities.enabled.includes('Move') ? [] : abilities.route;
    return { ...still, abilities: { ...effects, enabled, route } };
}

export function proposePower(world: FjordWorld, source: WorldObject, power: MovementPower): WorldObject | string {
    const current = currentMovements(source);
    if (current.includes(power)) {
        return source;
    }
    if (power === 'Stay' && current.includes('Drive rule')) {
        return 'Edit the Drive rule in Rules before choosing Stay.';
    }
    const item = current.includes('Stay') ? source : stopMovement(source, power);
    switch (power) {
        case 'Stay':
            return item;
        case 'Walk':
        case 'Crawl':
            return proposeGait(world, item, power);
        case 'Fly':
        case 'Drive':
            return proposeTravel(world, item, power);
        case 'Swim':
        case 'Follow': {
            const recipe = power === 'Follow'
                ? { ...createRecipe('Companion'), distance: computeFollowingDistance(item, 'Powers') }
                : createRecipe('Swim');
            return applyRecipe({
                world,
                item,
                recipe,
                trackId: '',
                destination: ''
            });
        }
        case 'Float': {
            const boat = setAbility(item, 'Float', true);
            return abilityConflict(boat) || boat;
        }
    }
}
