import { withTravelPart } from '../abilities/travel/travel-design.ts';
import { isTravelPart } from '../abilities/travel/travel-parts.ts';
import { computeLooseMounts } from '../drawing/block-mount.ts';
import { computeVolume } from '../drawing/extrusion.ts';
import { isStripedFin } from '../scene/creations/striped-fin.ts';
import {
    createObject,
    createWorld,
    type FjordWorld,
    type WorldObject
} from '../world/fjord-world.ts';
import { visibleArtwork } from '../world/miniature-copy.ts';

function usedPaint<T>(values: Readonly<Partial<Record<number, T>>> | undefined, inks: Set<number>) {
    if (!values) {
        return;
    }
    const entries = Object.entries(values).filter(([key]) => inks.has(Number(key)));
    return entries.length ? Object.fromEntries(entries) : undefined;
}

function decorations(source: WorldObject) {
    let item = source;
    for (const pair of ['wings', 'wheels'] as const) {
        const part = item.travelDesign?.[pair];
        if (part && !isTravelPart(pair, part)) {
            item = withTravelPart(item, pair, undefined);
        }
    }
    return item.travelDesign ? { travelDesign: item.travelDesign, forward: item.forward } : {};
}

export function drawingGift(source: WorldObject): FjordWorld {
    const world = createWorld('drawing-gift');
    const sketch = visibleArtwork(source);
    const { cells } = computeVolume(sketch);
    const { needsFace, needsFin } = computeLooseMounts(source, cells);
    const inks = new Set(cells);
    for (const ink of Object.values(sketch.faceInks ?? {})) {
        inks.add(ink);
    }
    const paintProperties = usedPaint(source.paintProperties, inks);
    const surfaceEffects = usedPaint(source.surfaceEffects, inks);
    // Build from an empty object so new private fields never travel by default.
    const gift: WorldObject = {
        ...createObject(world, 'gift', { x: 0, z: 4 }),
        name: 'Gift',
        sketch,
        ...(paintProperties && { paintProperties }),
        ...(surfaceEffects && { surfaceEffects }),
        ...(source.surface && { surface: source.surface }),
        ...(source.material && { material: source.material }),
        ...(source.faceDesign && !needsFace && { faceDesign: source.faceDesign }),
        ...(source.swimDesign?.fin && !needsFin && isStripedFin(source.swimDesign.fin) &&
            { swimDesign: source.swimDesign }),
        ...decorations(source)
    };
    return { ...world, name: 'A gift', objects: [structuredClone(gift)] };
}
