import { restingCompanion } from '../../../play/companions/travelling-companion.ts';
import {
    growthStage,
    type CompanionBond,
    type CompanionHouse,
    type GrowthStage
} from '../../../world/companion-choice.ts';
import type { FjordWorld, WorldObject } from '../../../world/fjord-world.ts';
import { fitInsideHouse } from './companion-house.ts';

export function companionAppearance(item: WorldObject, inside: boolean, growth?: GrowthStage) {
    const model = inside ? fitInsideHouse(item, growth) : item;
    return growth ? { ...model, growth } : model;
}

// Use the same fitted model for display and play while keeping the saved source intact.
export function restingFriends(world: FjordWorld, friends: readonly CompanionBond[]) {
    const passive: WorldObject[] = [];
    const local = new Map(
        friends.filter((friend) => friend.world === world.id).map((friend) => [friend.object, friend])
    );
    const cabins: { drawing: WorldObject; house: CompanionHouse; }[] = [];
    const objects = local.size
        ? world.objects.map((drawing) => {
            const friend = local.get(drawing.id);
            if (!friend) {
                return drawing;
            }
            if (friend.house) {
                cabins.push({ drawing, house: friend.house });
            }
            const model = companionAppearance(restingCompanion(drawing), !!friend.house, growthStage(friend));
            passive.push(model);
            return model;
        })
        : world.objects;
    return { objects, cabins, passive };
}
