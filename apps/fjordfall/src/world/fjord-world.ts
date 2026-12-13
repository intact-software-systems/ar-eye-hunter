import { setAbility, type AbilitySettings } from '../abilities/ability.ts';
import { createSketch, type Sketch } from '../drawing/extrusion.ts';
import type { GameDefinition } from '../games/game-definition.ts';
import type { ObjectPart } from '../parts/part-selection.ts';
import type { Behavior } from '../play/autonomy.ts';
import type { materials, Physics } from '../play/material-physics.ts';
import { SELF, type ObjectRule } from '../rules/object-rule.ts';
import type { Terrain } from '../terrain/landscapes.ts';

export interface GroundPoint {
    readonly x: number;
    readonly z: number;
}
export interface WorldObject extends GroundPoint {
    readonly id: string;
    readonly name: string;
    readonly sketch: Sketch;
    readonly turns: number;
    readonly forward: number;
    readonly speed: number;
    readonly solid: boolean;
    readonly light: string;
    readonly material?: keyof typeof materials;
    readonly physics?: Physics;
    readonly camera?: { readonly block: number; readonly yaw: number; readonly pitch: number; };
    readonly behavior?: Behavior;
    readonly parts?: readonly ObjectPart[];
    readonly abilities?: AbilitySettings;
    readonly rules: readonly ObjectRule[];
}
export interface FjordWorld {
    readonly version: 1;
    readonly game?: GameDefinition;
    readonly terrain?: Terrain;
    readonly landscape: 'cove';
    readonly id: string;
    readonly name: string;
    readonly sketch: Sketch;
    readonly objects: readonly WorldObject[];
}
export function createWorld(id: string): FjordWorld {
    return { version: 1, landscape: 'cove', name: 'Fjordfall', id, sketch: createSketch(), objects: [] };
}
export function createObject(world: FjordWorld, id: string, point: GroundPoint): WorldObject {
    return {
        ...point,
        id,
        name: 'Creation ' + (world.objects.length + 1),
        sketch: world.sketch,
        turns: 0,
        forward: 0,
        speed: 8,
        solid: true,
        light: '#ffbf52',
        rules: []
    };
}
export function replaceObject(world: FjordWorld, object: WorldObject): FjordWorld {
    return { ...world, objects: world.objects.map((item) => item.id === object.id ? object : item) };
}
export function rulesLostOnDeletion(world: FjordWorld, id: string) {
    const portals = new Set(world.objects.filter((item) => item.abilities?.destination === id).map((item) => item.id));
    const lost = new Set<ObjectRule>();
    for (const source of world.objects) {
        for (const rule of source.rules) {
            const affected = rule.actions.some((action) =>
                action.target === id ||
                (action.kind === 'Teleport' && portals.has(action.target === SELF ? source.id : action.target))
            );
            if (affected) {
                lost.add(rule);
            }
        }
    }
    return lost;
}
export function deleteObject(world: FjordWorld, id: string): FjordWorld {
    const lost = rulesLostOnDeletion(world, id);
    const objects = world.objects.filter((item) => item.id !== id).map((item) => {
        let next = item;
        if (item.abilities?.destination === id) {
            next = setAbility({ ...item, abilities: { ...item.abilities, destination: '' } }, 'Teleport', false);
        }
        if (next.behavior?.target === id || next.behavior?.destination === id) {
            const { behavior, ...rest } = next;
            next = rest;
        }
        return { ...next, rules: next.rules.filter((rule) => !lost.has(rule)) };
    });
    if (!world.game) {
        return { ...world, objects };
    }
    const objectives = world.game.objectives.filter((goal) => goal.object !== id);
    return { ...world, objects, game: { ...world.game, objectives } };
}

export type PlacementKind = 'new' | 'copy' | 'move';

export function placeObject(world: FjordWorld, pending: WorldObject, kind: PlacementKind): FjordWorld {
    if (kind === 'move') {
        return replaceObject(world, pending);
    }
    return {
        ...world,
        sketch: kind === 'new' ? createSketch() : world.sketch,
        objects: [...world.objects, pending]
    };
}
