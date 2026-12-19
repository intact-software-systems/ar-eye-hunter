import type { WorldObject } from '../../world/fjord-world.ts';

export interface Physics {
    readonly weight: number;
    readonly grip: number;
    readonly restitution: number;
    readonly gravity: number;
}
export const materials = {
    Paint: { weight: 1, grip: 1, restitution: 0, gravity: 9.81 },
    Wood: { weight: 0.8, grip: 0.9, restitution: 0.12, gravity: 9.81 },
    Metal: { weight: 2, grip: 0.85, restitution: 0.04, gravity: 9.81 },
    Rubber: { weight: 1, grip: 1.3, restitution: 0.8, gravity: 9.81 },
    Ice: { weight: 1, grip: 0.12, restitution: 0.05, gravity: 9.81 },
    Stone: { weight: 2.4, grip: 1.6, restitution: 0, gravity: 9.81 },
    Glass: { weight: 1, grip: 0.7, restitution: 0, gravity: 9.81 }
} satisfies Record<string, Physics>;
export function materialFor(item: WorldObject): keyof typeof materials {
    if (item.material) {
        return item.material;
    }
    const first = item.sketch.grid.find(Boolean);
    const finish = first ? item.sketch.palette[first - 1].material : 'Paint';
    return finish === 'Timber' ? 'Wood' : finish === 'Steel' ? 'Metal' : finish;
}
export function physicsFor(item: WorldObject) {
    return item.physics ?? materials[materialFor(item)];
}
