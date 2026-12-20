import { setAbility, type AbilitySettings } from '../abilities/ability.ts';
import type { Gait, rideFeels } from '../abilities/travel/travel-design.ts';
import type { WorldEffect } from '../abilities/world-effect.ts';
import { createSketch, type Sketch } from '../drawing/extrusion.ts';
import type {
    eyeSettings,
    eyeStyles,
    faceDetails,
    FacialFeature,
    FeaturePosition
} from '../drawing/face/face-details.ts';
import type { PaintProperties, surfaceEffects } from '../drawing/palette.ts';
import type { GameDefinition } from '../games/game-definition.ts';
import { bakedSketch, type Drawing } from '../layers/drawing-layers.ts';
import type { VillagePart, villageUses } from '../library/village/village-part.ts';
import type { ObjectPart } from '../parts/part-selection.ts';
import type { Behavior } from '../play/autonomy.ts';
import type { materials, Physics } from '../play/physics/material-physics.ts';
import type { Swimming } from '../play/swimming/swim.ts';
import {
    orderedRules,
    withRules,
    type LinkedRule
} from '../rules/linked-rules.ts';
import { SELF, type ObjectRule } from '../rules/object-rule.ts';
import type { RuleAction } from '../rules/rule-actions.ts';
import type { Terrain } from '../terrain/landscapes.ts';

export interface GroundPoint {
    readonly x: number;
    readonly z: number;
}
export interface TravelPart {
    readonly asset: string;
    readonly revision: string;
    readonly tint: number;
}

export interface WheelPair extends TravelPart {
    readonly springs?: 'Firm' | 'Soft';
}

export type TravelDesign =
    | {
        readonly version: 1;
        readonly wings?: TravelPart;
        readonly wheels?: never;
        readonly gait: { readonly kind: Gait; readonly tint: number; readonly painted?: true; };
    }
    | { readonly version: 1; readonly wings: TravelPart; readonly wheels?: WheelPair; readonly gait?: never; }
    | { readonly version: 1; readonly wings?: TravelPart; readonly wheels: WheelPair; readonly gait?: never; };

interface BlockMount {
    readonly face: number;
    readonly flip: boolean;
    readonly tint: number;
}
export interface FaceDesign extends BlockMount {
    readonly positions?: Readonly<Partial<Record<FacialFeature, FeaturePosition>>>;
    readonly brows?: typeof faceDetails.brows[number];
    readonly nose?: typeof faceDetails.nose[number];
    readonly mouth?: typeof faceDetails.mouth[number];
    readonly version: 1;
    readonly style: typeof eyeStyles[number];
    readonly gaze?: typeof eyeSettings.gaze[number];
    readonly eyeDepth?: typeof eyeSettings.eyeDepth[number];
    readonly highlight?: typeof eyeSettings.highlight[number];
    readonly personality: 'Curious' | 'Shy';
}
export interface SwimDesign {
    readonly version: 1;
    readonly heading: 'Left' | 'Right';
    readonly fin?: BlockMount & TravelPart;
}
type InkFinish = PaintProperties | { readonly style: NonNullable<PaintProperties['style']>; };

export interface WorldObject extends GroundPoint {
    readonly id: string;
    readonly libraryVersion?: string;
    readonly variationFamily?: string;
    readonly villagePart?: VillagePart;
    readonly villageUse?: typeof villageUses[number];
    readonly disabledRules?: readonly LinkedRule[];
    readonly group?: string;
    readonly name: string;
    readonly sketch: Sketch;
    readonly scale?: number;
    readonly height?: number;
    readonly turns: number;
    readonly headingOffset?: number;
    readonly forward: number;
    readonly speed: number;
    readonly solid: boolean;
    readonly light: string;
    readonly paintProperties?: Readonly<Partial<Record<number, InkFinish>>>;
    readonly surface?: 'Smooth';
    readonly surfaceEffects?: Readonly<Partial<Record<number, typeof surfaceEffects[number]>>>;
    readonly material?: keyof typeof materials;
    readonly cargo?: 'Push' | 'Lift';
    readonly physics?: Physics;
    readonly camera?: { readonly block: number; readonly yaw: number; readonly pitch: number; };
    readonly swim?: Swimming;
    readonly faceDesign?: FaceDesign;
    readonly swimDesign?: SwimDesign;
    readonly pilotFit?: {
        readonly side: 'Auto' | 'Left' | 'Centre' | 'Right';
        readonly grip: 'Auto' | 'Low' | 'High';
    };
    readonly rideFeel?: typeof rideFeels[number];
    readonly travelDesign?: TravelDesign;
    readonly behavior?: Behavior;
    readonly parts?: readonly ObjectPart[];
    readonly worldEffect?: WorldEffect;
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
    readonly sketch: Drawing;
    readonly objects: readonly WorldObject[];
}
export function projectName(landscape: string, worlds: readonly FjordWorld[]) {
    let name = landscape;
    let number = 2;
    while (worlds.some((world) => world.name === name)) {
        name = landscape + ' ' + number++;
    }
    return name;
}

export function createWorld(id: string): FjordWorld {
    return { version: 1, landscape: 'cove', name: 'Fjordfall', id, sketch: createSketch(), objects: [] };
}
function nextCreationName(world: FjordWorld) {
    const taken = new Set(world.objects.map((item) => item.name));
    let number = world.objects.length + 1;
    while (taken.has('Creation ' + number)) {
        number++;
    }
    return 'Creation ' + number;
}
export function nameLaunchCopy(copy: WorldObject, origin: FjordWorld | undefined, destination: FjordWorld) {
    const { name } = copy;
    if (!origin || !/^Creation [1-9]\d*$/.test(name) || !destination.objects.some((item) => item.name === name)) {
        return copy;
    }
    // A retained draft can still carry the number of its first placement.
    const retained = origin.objects.some((item) => item.name === name);
    return retained || name === nextCreationName(origin) ? { ...copy, name: nextCreationName(destination) } : copy;
}
export function createObject(world: FjordWorld, id: string, point: GroundPoint): WorldObject {
    return {
        ...point,
        id,
        name: nextCreationName(world),
        sketch: bakedSketch(world.sketch),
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
function actionDependsOnDeletion(world: FjordWorld, id: string) {
    const portals = new Set(world.objects.filter((item) => item.abilities?.destination === id).map((item) => item.id));
    return (source: WorldObject, action: RuleAction) =>
        action.target === id ||
        (action.kind === 'Teleport' && portals.has(action.target === SELF ? source.id : action.target));
}
export function ruleDependsOnDeletion(world: FjordWorld, id: string) {
    const losesTarget = actionDependsOnDeletion(world, id);
    return (source: WorldObject, rule: ObjectRule) => rule.actions.some((action) => losesTarget(source, action));
}
function removeTarget(item: WorldObject, losesTarget: (item: WorldObject, action: RuleAction) => boolean) {
    const entries = orderedRules(item).flatMap((entry) => {
        const { rule, missing } = entry;
        if (!missing.length) {
            return rule.actions.some((action) => losesTarget(item, action)) ? [] : [entry];
        }
        const unresolved: number[] = [];
        const actions = rule.actions.map((action, index) => {
            if (!missing.includes(index) && !losesTarget(item, action)) {
                return action;
            }
            unresolved.push(index);
            return { ...action, target: SELF };
        });
        return [{ rule: { ...rule, actions }, missing: unresolved }];
    });
    return withRules(item, entries);
}
export function deleteObject(world: FjordWorld, id: string): FjordWorld {
    const losesTarget = actionDependsOnDeletion(world, id);
    const group = world.objects.find((item) => item.id === id)?.group;
    const survivors = group ? world.objects.filter((item) => item.id !== id && item.group === group) : [];
    const objects = world.objects.filter((item) => item.id !== id).map((item) => {
        let next = item;
        if (group && item.group === group) {
            const { group: removed, ...rest } = item;
            next = survivors.length === 1 ? rest : { ...item, group: group === id ? survivors[0].id : group };
        }
        if (item.abilities?.destination === id) {
            next = setAbility({ ...next, abilities: { ...item.abilities, destination: '' } }, 'Teleport', false);
        }
        if (next.behavior?.target === id || next.behavior?.destination === id) {
            const { behavior, ...rest } = next;
            next = rest;
        }
        return removeTarget(next, losesTarget);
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
