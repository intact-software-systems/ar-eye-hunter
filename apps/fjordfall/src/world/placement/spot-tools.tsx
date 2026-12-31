import {
    Cloud,
    Hand,
    Mountain,
    RotateCw,
    Route,
    Undo2,
    Waves
} from 'lucide-react';
import { useState } from 'react';

import { currentMovements, proposePower } from '../../abilities/movement-power.ts';
import { MovementOptions, PowersButton } from '../../abilities/power-picker.tsx';
import { computeSize, computeVolume } from '../../drawing/extrusion.ts';
import { heightAboveTreetop, mapSurface } from '../../play/exploration-map.ts';
import { EditSwimming } from '../../swimming/edit-swimming.tsx';
import { cabinPineAt } from '../../terrain/archipelago-shore.ts';
import type { FjordWorld, WorldObject } from '../fjord-world.ts';
import { computeFootprint } from '../geometry/footprint.ts';
import { canLower, computeWaterDepth } from '../geometry/placement-bounds.ts';
import { surfaces } from '../release/find-spot.ts';
import type { Studio } from '../studio.ts';
import type { Attachment } from './snap-tools.tsx';
import { usePlacementUndo } from './use-placement-undo.ts';
import type { useSpotSearch } from './use-spot-search.ts';
import { WaterDestination } from './water-destination.tsx';

export interface SpotToolsProps {
    readonly studio: Studio;
    readonly item: WorldObject;
    readonly aligned: Attachment | undefined;
    readonly spots: ReturnType<typeof useSpotSearch>;
}

export function Recovery(
    { studio, item, spots, invalid }: Omit<SpotToolsProps, 'aligned'> & {
        readonly invalid: string;
    }
) {
    const { snap, preferred } = spots;
    const { missingSurface, companions, placement } = studio.snapshot();
    const water = missingSurface === 'Water';
    const keepHome = water && placement === 'move' && !studio.room && !item.group &&
        item.abilities?.enabled.includes('Float');
    const alternative = water && !spots.required && !item.swim && !companions?.some((member) => member.swim)
        ? 'Land'
        : preferred;
    return (
        <div className="placement-recovery">
            <small role="status" className="warning">{invalid}</small>
            {water && <WaterDestination studio={studio} item={item} />}
            {keepHome
                ? <button onClick={() => studio.cancelPlacement()}>Keep original spot</button>
                : <button onClick={() => snap(alternative)}>Try nearby {alternative.toLowerCase()}</button>}
        </div>
    );
}

interface SurfaceOptionsProps extends Omit<SpotToolsProps, 'aligned'> {
    readonly solo: boolean;
    readonly panel: 'Powers' | 'Free' | undefined;
    readonly show: (panel: 'Powers' | 'Free' | undefined) => void;
    readonly undo: ReturnType<typeof usePlacementUndo>;
}

const surfaceIcons = { Land: Mountain, Road: Route, Water: Waves, Air: Cloud };

function SurfaceOptions({ studio, item, spots, solo, panel, show, undo }: SurfaceOptionsProps) {
    const { missingSurface } = studio.snapshot();
    const { snap, current } = spots;
    const saving = studio.savingPlacement;
    return (
        <div className="spot-options" data-solo={solo}>
            {surfaces.map((surface) => {
                const Icon = surfaceIcons[surface];
                return (
                    <button
                        key={surface}
                        disabled={saving}
                        aria-pressed={!panel && !!current?.visited.length && current.surface === surface}
                        onClick={() => {
                            show(undefined);
                            snap(surface);
                        }}
                    >
                        <Icon aria-hidden="true" />
                        {surface}
                    </button>
                );
            })}
            {solo && (
                <button
                    disabled={saving}
                    aria-pressed={panel === 'Free'}
                    onClick={() => {
                        studio.gridSnap = false;
                        if (missingSurface) {
                            studio.preview(item, { missingSurface: undefined });
                        }
                        show('Free');
                    }}
                >
                    <Hand aria-hidden="true" />Free
                </button>
            )}
            <button
                aria-label="Rotate"
                disabled={saving}
                onClick={() => studio.preview({ ...item, turns: (item.turns + 1) % 4 })}
            >
                <RotateCw />
            </button>
            {solo && (
                <>
                    <PowersButton item={item} disabled={saving} open={() => show('Powers')} />
                    <button
                        aria-label="Undo adjustment"
                        disabled={saving || !undo}
                        onClick={undo}
                    >
                        <Undo2 aria-hidden="true" />Undo
                    </button>
                </>
            )}
        </div>
    );
}

function WaterChoice({ studio, item, apply, keep }: Pick<SpotToolsProps, 'studio' | 'item'> & {
    readonly apply: (candidate: WorldObject) => void;
    readonly keep: (id: string) => void;
}) {
    const { world } = studio.snapshot();
    const saving = studio.savingPlacement;
    function choose(power: 'Swim' | 'Float') {
        const candidate = proposePower(world, item, power);
        if (typeof candidate === 'string') {
            studio.message(candidate);
        }
        else {
            apply(candidate);
        }
    }
    return (
        <div className="water-choice">
            <span>Make it swim?</span>
            <button disabled={saving} onClick={() => choose('Swim')}>Swim</button>
            <button disabled={saving} onClick={() => choose('Float')}>Float</button>
            <button disabled={saving} onClick={() => keep(item.id)}>Keep as is</button>
        </div>
    );
}

export function SpotTools(props: SpotToolsProps) {
    const { studio, item, aligned, spots } = props;
    const { invalid, missingSurface, world, companions, placement } = studio.snapshot();
    const { preferred, current } = spots;
    const saving = studio.savingPlacement;
    const [panel, show] = useState<'Powers' | 'Free'>();
    const [kept, keep] = useState('');
    const undo = usePlacementUndo(studio, item);
    const solo = !studio.room && !world.game && !companions?.length;
    const still = solo && currentMovements(item).includes('Stay');
    const offer = still && spots.wet && kept !== item.id;
    const closer = placement === 'new' && !aligned && current?.visited.length === 1
        ? current.landmark
        : undefined;
    function apply(candidate: WorldObject) {
        studio.preview(candidate, { missingSurface: undefined, power: true });
        show(undefined);
    }
    if (panel === 'Powers' && solo && !saving) {
        const movement = { world, item, apply, canUndoSwitch: false };
        return (
            <div className="spot-tools">
                <button className="placement-back" onClick={() => show(undefined)}>Back</button>
                <EditSwimming studio={studio} item={item}>
                    {(edit) => <MovementOptions {...movement} onEditSwim={edit} />}
                </EditSwimming>
            </div>
        );
    }
    const hint = panel === 'Free' ? 'Tap or drag to choose the exact spot.' : current?.message;
    const treetop = solo && placement === 'new' ? treetopHint(world, item, still) : undefined;
    return (
        <div className="spot-tools" data-submerged={(item.height ?? 0) < 0}>
            <SurfaceOptions {...props} solo={solo} panel={panel} show={show} undo={undo} />
            {offer && <WaterChoice studio={studio} item={item} apply={apply} keep={keep} />}
            {spots.swimmer && (
                <button disabled={saving} title={spots.swimmer.name} onClick={spots.bank}>Bank near swimmer</button>
            )}
            {!offer && <WaterDepth studio={studio} item={item} spots={spots} />}
            {!offer && !panel && !!current?.visited.length && (
                <button
                    disabled={saving}
                    onClick={() => spots.nextSpot(current.visited, closer)}
                >
                    {closer ? 'Closer to ' + closer.name : 'Next ' + preferred.toLowerCase() + ' spot'}
                </button>
            )}
            <small role="status">
                {aligned
                    ? 'Aligned with ' + aligned.snap.target.name + ' · ' + aligned.snap.face + '. ' +
                        (aligned.attach ? 'Adjusting clears the link.' : 'Place separately.')
                    : !invalid && !missingSurface && !offer && (treetop ?? hint)}
            </small>
        </div>
    );
}

function treetopHint(world: FjordWorld, item: WorldObject, still: boolean) {
    if (mapSurface(world, item) !== 'Leaves') {
        return;
    }
    const pine = cabinPineAt(world.terrain, item);
    const location = pine ? pine + ' · ' : '';
    if (still) {
        return location + 'Stays here. To fly, choose Powers → Fly.';
    }
    if (heightAboveTreetop(world, item) === 0) {
        return location + 'Treetop · Place here, then Steer it to fly.';
    }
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
                <button onClick={() => spots.snap('Water', -submerged)}>
                    Hide underwater
                </button>
            )}
        </div>
    );
}
