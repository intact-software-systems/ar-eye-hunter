import type { FishProfile } from '../../drawing/forms/fish-profile.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

export function resolveSwimHeading(item: WorldObject, profile: FishProfile | undefined) {
    return item.swimDesign?.heading ?? profile?.head ?? 'Left';
}
