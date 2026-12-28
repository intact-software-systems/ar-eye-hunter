import { drawingGift } from '../library/drawing-gift.ts';
import { createClip } from '../parts/animation/animation.ts';
import { turnPivot } from '../parts/assembly/attachment-pivot.ts';
import { computePair, findPairs } from '../parts/pairs/part-pairs.ts';
import { prepareIsland, swimTrial } from '../swimming/prepare-island.ts';
import {
    replaceObject,
    type FjordWorld,
    type WorldObject
} from '../world/fjord-world.ts';
import { prepareLaunch } from '../world/release/launch.ts';
import type { Studio } from '../world/studio.ts';
import {
    travelPairs,
    withTravelPart,
    type TravelControl
} from './travel/travel-design.ts';
import { travelParts } from './travel/travel-parts.ts';

// Start from visible artwork, without the original's rules, controls or hidden parts.
export function variationDrawing(item: WorldObject) {
    const { travelDesign, ...drawing } = drawingGift(item).objects[0];
    return {
        ...drawing,
        x: item.x,
        z: item.z,
        name: item.name,
        turns: item.turns,
        forward: item.forward,
        scale: item.scale ?? 1
    };
}
export function travelVariation(studio: Studio, drawing: WorldObject, choice: TravelControl) {
    const pair = travelPairs[choice];
    const item = withTravelPart(drawing, pair, travelParts[pair]);
    const trial = prepareLaunch({
        source: item,
        destination: studio.snapshot().world,
        kind: choice === 'Fly' ? 'Bird' : 'Vehicle',
        nextId: studio.nextId
    });
    if (typeof trial === 'string' || 'issue' in trial) {
        return { item, issue: typeof trial === 'string' ? trial : trial.issue };
    }
    return { item: trial.item, issue: '' };
}

function paddles(item: WorldObject) {
    for (const pair of findPairs(item)) {
        if (pair.wheels) {
            continue;
        }
        const copy = computePair({ item, ids: ['port', 'starboard'] }, pair);
        if (typeof copy === 'string') {
            continue;
        }
        const parts = copy.parts!.map((part, index) => {
            const pivot = turnPivot(copy, part);
            if (pivot === undefined) {
                return;
            }
            const clip = createClip('Swing', 'y', 0);
            return {
                ...part,
                name: index ? 'Right paddle' : 'Left paddle',
                pivot,
                ability: 'Automatic' as const,
                clip: { ...clip, reverse: !!index }
            };
        });
        if (parts[0] && parts[1]) {
            return { ...copy, parts: [parts[0], parts[1]] };
        }
    }
    return item;
}

export function paddleVariation(studio: Studio, drawing: WorldObject) {
    const item = paddles(drawing);
    const { world } = studio.snapshot();
    const actual = prepareIsland({ studio, item }, world);
    const prepared = actual.error ? prepareIsland({ studio, item }, 'Preview') : actual;
    const trial = swimTrial({
        prepared,
        recipe: { kind: 'Swim', personality: 'Curious', radius: 6, speed: 2, nearby: false },
        route: [],
        history: []
    });
    return { trial, issue: actual.error ?? trial?.issue ?? prepared.error ?? '' };
}

interface KeepVariationInput {
    readonly world: FjordWorld;
    readonly source: WorldObject;
    readonly copy: WorldObject;
    readonly name: string;
    readonly nextId: () => string;
}

export function keepVariation({ world, source, copy, name, nextId }: KeepVariationInput) {
    const variationFamily = source.variationFamily ?? nextId();
    const original = replaceObject(world, { ...source, variationFamily });
    const item = { ...copy, name: name.trim(), variationFamily };
    return { ...original, objects: [...original.objects, item] };
}
