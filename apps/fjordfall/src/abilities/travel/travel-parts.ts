import type {
    TravelDesign,
    TravelPart,
    WorldObject
} from '../../world/fjord-world.ts';

export const travelParts = {
    wings: { asset: 'feather-wing', revision: '1', tint: 0x41e3d1 },
    wheels: { asset: 'spoke-wheel', revision: '1', tint: 0xff514a }
} as const satisfies Record<'wings' | 'wheels', TravelPart>;

interface TravelDimensions {
    readonly width: number;
    readonly depth: number;
    readonly height: number;
}

interface TravelSize extends TravelDimensions {
    readonly clearance: number;
}
interface TravelFit {
    readonly legs: TravelDesign['gait'];
    readonly length: number;
    readonly clearance: number;
    readonly wing: number;
    readonly radius: number;
    readonly axles: readonly number[];
    readonly side: number;
    readonly hinge: number;
    readonly bounds: TravelDimensions;
}

export function isTravelPart(pair: keyof typeof travelParts, part: TravelPart): boolean {
    const approved = travelParts[pair];
    return part.asset === approved.asset && part.revision === approved.revision;
}

export function computeTravelSize(size: TravelDimensions, item: WorldObject): TravelSize {
    const { bounds, clearance } = computeTravelFit(size, item);
    const scale = item.scale ?? 1;
    return {
        width: bounds.width * scale,
        depth: bounds.depth * scale,
        height: bounds.height * scale,
        clearance: clearance * scale
    };
}

// Work in unscaled drawing space. The model's nose points along -X and the axles span Z.
export function computeTravelFit(
    size: TravelDimensions,
    item: Pick<WorldObject, 'forward' | 'travelDesign'>
): TravelFit {
    const across = item.forward % 2 ? size.depth : size.width;
    const length = item.forward % 2 ? size.width : size.depth;
    const span = Math.max(length, across, size.height);
    const radius = item.travelDesign?.wheels ? Math.min(.45, span * .16, Math.max(size.height * .25, span * .06)) : 0;
    const wing = item.travelDesign?.wings ? Math.min(1.8, span * .56) : 0;
    const hinge = Math.max(size.height * .68, radius * 2 + wing * .09);
    const axles = length >= 4 * radius ? [-length * .28, length * .28] : [0];
    const gait = item.travelDesign?.gait?.painted ? undefined : item.travelDesign?.gait;
    const crawling = gait?.kind === 'Crawl';
    const clearance = crawling
        ? Math.min(.42, Math.max(.15, span * .16))
        : gait
        ? Math.min(.85, Math.max(.18, span * .32))
        : 0;
    const reach = clearance * (crawling ? 1.4 : .85);
    const stride = clearance * (crawling ? 1.45 : .65);
    const width = across + 2 * Math.max(wing * 1.02, radius * .64, reach);
    const depth = Math.max(length + stride * 2, wing * .72, 2 * (Math.abs(axles[0]) + radius));
    const height = clearance + Math.max(size.height, radius * 2, hinge + wing * .8);
    const bounds = item.forward % 2 ? { width: depth, depth: width, height } : { width, depth, height };
    return { length, clearance, legs: gait, wing, radius, axles, side: across / 2, hinge, bounds };
}
