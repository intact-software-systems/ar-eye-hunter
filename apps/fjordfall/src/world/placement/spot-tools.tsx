import { RotateCw } from 'lucide-react';
import { useState } from 'react';
import { computeSize, computeVolume } from '../../drawing/extrusion.ts';
import type { GroundPoint, WorldObject } from '../fjord-world.ts';
import { computeFootprint } from '../geometry/footprint.ts';
import { canLower, computeWaterDepth } from '../geometry/placement-bounds.ts';
import {
    findSpot,
    surfaces,
    type Surface
} from '../release/find-spot.ts';
import type { Studio } from '../studio.ts';
import type { Attachment } from './snap-tools.tsx';
import { WaterDestination } from './water-destination.tsx';
export interface SpotToolsProps {
    readonly studio: Studio;
    readonly item: WorldObject;
    readonly aligned: Attachment | undefined;
    readonly spots: ReturnType<typeof useSpotSearch>;
}

interface SpotResult {
    readonly item: WorldObject;
    readonly surface: Surface;
    readonly message: string;
    readonly visited: readonly GroundPoint[];
}

export function useSpotSearch(studio: Studio, item: WorldObject) {
    const { world, companions, missingSurface } = studio.snapshot();
    const [result, report] = useState<SpotResult>();
    const current = result?.item === item ? result : undefined;
    const previous = result?.item.id === item.id ? result.surface : undefined;
    const preferred = item.swim || (item.height ?? 0) < 0 ? 'Water' : missingSurface ?? previous ?? 'Land';
    function snap(surface: Surface, skip: readonly GroundPoint[] = [], height = item.height) {
        const pending = height === undefined ? item : { ...item, height };
        const next = findSpot(world, { pending, companions, gridSnap: studio.gridSnap, skip }, surface);
        if (typeof next === 'string') {
            studio.preview(item, { missingSurface: surface });
            report({ item, surface, message: next, visited: [] });
            return;
        }
        studio.preview(next, { missingSurface: undefined });
        const view = studio.snapshot();
        if (view.pending && !view.invalid && !view.notice) {
            const visited = [...skip, { x: next.x, z: next.z }].slice(-12);
            report({ item: view.pending, surface, message: surface + ' spot found. Adjust or place.', visited });
        }
        else {
            report(undefined);
        }
    }
    const swimmer =
        !studio.room && !companions?.length && !item.swim && !item.height && studio.snapshot().placement === 'new'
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
            message: 'On land near ' + swimmer.name + '. Adjust or keep here.',
            visited: []
        });
    }
    return { snap, preferred, current, swimmer, bank };
}

export function Recovery(
    { studio, item, spots, invalid }: Omit<SpotToolsProps, 'aligned'> & {
        readonly invalid: string;
    }
) {
    const { snap, preferred } = spots;
    const { missingSurface, companions } = studio.snapshot();
    const water = missingSurface === 'Water';
    const alternative = water && !item.swim && !companions?.some((member) => member.swim) ? 'Land' : preferred;
    return (
        <div className="placement-recovery">
            <small role="status" className="warning">{invalid}</small>
            {water && <WaterDestination studio={studio} item={item} />}
            <button onClick={() => snap(alternative)}>Try nearby {alternative.toLowerCase()}</button>
        </div>
    );
}

export function SpotTools({ studio, item, aligned, spots }: SpotToolsProps) {
    const { invalid, missingSurface } = studio.snapshot();
    const { snap, preferred, current } = spots;
    const saving = studio.savingPlacement;
    return (
        <div className="spot-tools" data-submerged={(item.height ?? 0) < 0}>
            <div className="spot-options">
                {surfaces.map((surface) => (
                    <button
                        key={surface}
                        disabled={saving}
                        aria-pressed={!!current?.visited.length && current.surface === surface}
                        onClick={() => snap(surface)}
                    >
                        {surface}
                    </button>
                ))}
                <button
                    aria-label="Rotate"
                    disabled={saving}
                    onClick={() => studio.preview({ ...item, turns: (item.turns + 1) % 4 })}
                >
                    <RotateCw />
                </button>
            </div>
            {spots.swimmer && (
                <button disabled={saving} title={spots.swimmer.name} onClick={spots.bank}>Bank near swimmer</button>
            )}
            <WaterDepth studio={studio} item={item} spots={spots} />
            {!!current?.visited.length && (
                <button
                    disabled={saving}
                    onClick={() => snap(preferred, current?.visited)}
                >
                    {'Next ' + preferred.toLowerCase() + ' spot'}
                </button>
            )}
            <small role="status">
                {aligned
                    ? 'Aligned with ' + aligned.snap.target.name + ' · ' + aligned.snap.face + '. ' +
                        (aligned.attach ? 'Adjusting clears the link.' : 'Place separately.')
                    : !invalid && !missingSurface &&
                        current?.message}
            </small>
        </div>
    );
}

function WaterDepth({ studio, item, spots }: Omit<SpotToolsProps, 'aligned'>) {
    const { world, companions } = studio.snapshot();
    if (!canLower(item) || companions?.length) {
        return null;
    }
    const depth = computeWaterDepth(world.terrain, computeFootprint(item));
    const height = item.height ?? 0;
    if (!depth && height >= 0) {
        return null;
    }
    const size = computeSize(computeVolume(item.sketch), item.scale);
    const submerged = Math.ceil(size.height * 10 + 1) / 10;
    return (
        <div className="row">
            <small>{height < 0 ? 'Base · ' + -height + ' m deep' : 'Water depth · ' + depth + ' m'}</small>
            <button onClick={() => studio.preview({ ...item, height: height < 0 ? 0 : -depth })}>
                {height < 0 ? 'Raise to surface' : 'Lower to bottom'}
            </button>
            {height > -submerged && (
                <button onClick={() => spots.snap('Water', [], -submerged)}>
                    Hide underwater
                </button>
            )}
        </div>
    );
}
