import { defaults } from '../abilities/ability.ts';
import type { WorldObject } from '../world/fjord-world.ts';

// An invitation borrows the drawing and its appearance, never bindings to the original project.
export function companionModel(source: WorldObject): WorldObject {
    const { group, libraryVersion, disabledRules, swim, behavior, physics, camera, ...drawing } = source;
    return {
        ...drawing,
        height: 0,
        speed: 5,
        solid: false,
        abilities: { ...defaults, enabled: ['Follow'] },
        rules: []
    };
}
