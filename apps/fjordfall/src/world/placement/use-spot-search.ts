import { useMemo, useState } from 'react';

import { currentMovements, proposePower } from '../../abilities/movement-power.ts';
import { distanceLabel, placementLandmarks, type Waypoint } from '../../play/exploration-map.ts';
import type { GroundPoint, WorldObject } from '../fjord-world.ts';
import { computeFootprint } from '../geometry/footprint.ts';
import { computeWaterDepth } from '../geometry/placement-bounds.ts';
import { findSpot, spotSearchRadius, type Surface } from '../release/find-spot.ts';
import type { Studio } from '../studio.ts';
import { placementSurface } from './resident-surface.ts';

interface SpotResult {
    readonly item: WorldObject;
    readonly surface: Surface;
    readonly message: string;
    readonly landmark?: Waypoint;
    readonly visited: readonly GroundPoint[];
}

function waterDistance(point: GroundPoint, landmark: Waypoint) {
    return 'Home · ' + distanceLabel(point, landmark) + ' from ' + landmark.name;
}

function spotDescription(surface: Surface, point: GroundPoint, places: readonly Waypoint[]) {
    if (surface === 'Water' && places.length) {
        const distance = (place: GroundPoint) => Math.hypot(point.x - place.x, point.z - place.z);
        const nearest = places.reduce((a, b) => distance(a) <= distance(b) ? a : b);
        return {
            message: waterDistance(point, nearest),
            landmark: distance(nearest) <= spotSearchRadius ? nearest : undefined
        };
    }
    return { message: surface + ' spot found. Adjust or place.' };
}

interface SpotRequest {
    readonly item: WorldObject;
    readonly surface: Surface;
    readonly height: number | undefined;
    readonly skip: readonly GroundPoint[];
    readonly closer?: Waypoint;
}

function searchSurface(studio: Studio, { item, surface, height, skip, closer }: SpotRequest) {
    const { world, companions } = studio.snapshot();
    if (closer) {
        // A better home may be inside the usual two-metre spacing between suggestions.
        const pending = { ...item, x: closer.x, z: closer.z };
        return findSpot(world, { pending, gridSnap: studio.gridSnap, refineWaterHome: true }, 'Water');
    }
    const pending = height === undefined ? item : { ...item, height };
    const search = { pending, companions, gridSnap: studio.gridSnap, skip };
    // Prefer a point with room to turn, without changing a still drawing's powers.
    const swimmer = surface === 'Water' && !studio.room && !world.game && !companions?.length &&
            !height && currentMovements(pending).includes('Stay')
        ? proposePower(world, pending, 'Swim')
        : undefined;
    const pool = swimmer && typeof swimmer !== 'string'
        ? findSpot(world, { ...search, pending: swimmer }, surface)
        : undefined;
    return pool && typeof pool !== 'string'
        ? { ...pending, x: pool.x, z: pool.z, height: pool.height }
        : findSpot(world, search, surface);
}

function previewSpot(studio: Studio, request: SpotRequest, places: readonly Waypoint[]) {
    const { item, surface, skip, closer } = request;
    const next = searchSurface(studio, request);
    if (closer) {
        const distance = (point: GroundPoint) => Math.hypot(point.x - closer.x, point.z - closer.z);
        if (
            typeof next === 'string' || distance(next) >= distance(item) ||
            distanceLabel(next, closer) === distanceLabel(item, closer)
        ) {
            return { item, surface, message: 'No closer spot. ' + waterDistance(item, closer), visited: skip };
        }
    }
    if (typeof next === 'string') {
        studio.preview(item, { missingSurface: surface });
        return { item, surface, message: next, visited: [] };
    }
    studio.preview(next, { missingSurface: undefined });
    const view = studio.snapshot();
    if (view.pending && !view.invalid && !view.notice) {
        const visited = [...skip, { x: next.x, z: next.z }].slice(-12);
        const description = closer
            ? { message: waterDistance(view.pending, closer) }
            : spotDescription(surface, view.pending, places);
        return { item: view.pending, surface, visited, ...description };
    }
}

export function useSpotSearch(studio: Studio, item: WorldObject) {
    const { world, companions, missingSurface, placement, invalid } = studio.snapshot();
    const [result, report] = useState<SpotResult>();
    const swimming = !!item.swim && !studio.room && !world.game && !companions?.length;
    const places = useMemo(() => swimming ? placementLandmarks(world) : [], [swimming, world]);
    const required = placementSurface(world, { pending: item, shared: !!studio.room, companions });
    const wet = !item.height && computeWaterDepth(world.terrain, computeFootprint(item)) > 0;
    const found = required ?? (wet ? 'Water' : undefined);
    const current: SpotResult | undefined = result?.item === item ? result : found && !invalid && !missingSurface
        ? { item, surface: found, visited: [item], ...spotDescription(found, item, places) }
        : undefined;
    const previous = result?.item.id === item.id ? result.surface : undefined;
    const preferred = required ??
        (wet || item.swim || (item.height ?? 0) < 0 ? 'Water' : missingSurface ?? previous ?? 'Land');
    function snap(surface: Surface, height = item.height) {
        report(previewSpot(studio, { item, surface, height, skip: [] }, places));
    }
    function nextSpot(skip: readonly GroundPoint[], closer?: Waypoint) {
        report(previewSpot(studio, { item, surface: preferred, height: item.height, skip, closer }, places));
    }
    const swimmer = !studio.room && !companions?.length && !item.swim && !item.height && placement === 'new'
        ? world.objects.findLast((object) => object.swim)
        : undefined;
    function bank() {
        if (!swimmer) {
            return;
        }
        const pending = { ...item, x: swimmer.x, z: swimmer.z };
        const next = findSpot(world, { pending, gridSnap: studio.gridSnap, radius: 11 }, 'Land');
        if (typeof next === 'string') {
            studio.preview(item, { missingSurface: 'Land' });
            report({ item, surface: 'Land', message: next, visited: [] });
            return;
        }
        studio.preview(next, { missingSurface: undefined });
        report({
            item: next,
            surface: 'Land',
            message: 'On land near ' + swimmer.name + '. Adjust or place here.',
            visited: []
        });
    }
    return { snap, preferred, current, nextSpot, swimmer, bank, required, wet };
}
