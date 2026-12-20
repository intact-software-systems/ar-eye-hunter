import { RotateCw } from 'lucide-react';
import {
    useContext,
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { Depth } from '../../drawing/depth.tsx';
import { computeSize, computeVolume } from '../../drawing/extrusion.ts';
import { ChallengeGoalContext } from '../../drawing/guide/challenge-hints.tsx';
import { createMovingClearanceCheck } from '../../scene/editing/moving-clearance.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../fjord-world.ts';
import { computeFootprint } from '../geometry/footprint.ts';
import { canLower, computeWaterDepth } from '../geometry/placement-bounds.ts';
import {
    findSpot,
    surfaces,
    type Surface
} from '../release/find-spot.ts';
import type { Studio } from '../studio.ts';
import { placementSizes } from './placement-sizes.ts';
import { SnapTools, type Attachment } from './snap-tools.tsx';
import './placement.css';

interface PlacementProps {
    readonly studio: Studio;
    readonly item: WorldObject;
    readonly placed: (world: FjordWorld) => void;
}
export function Placement({ studio, item, placed }: PlacementProps) {
    const spots = useSpotSearch(studio, item);
    const goal = useContext(ChallengeGoalContext);
    const { invalid, placement, world, companions } = studio.snapshot();
    const neighbours = companions?.length
        ? world.objects.filter((object) => !companions.some((member) => member.id === object.id)).concat(companions)
        : world.objects;
    const movingClearance = useMemo(() => createMovingClearanceCheck(world.terrain), [world.terrain]);
    const sweep = movingClearance(item, neighbours);
    const [preview, attach] = useState<Attachment>();
    const aligned = preview?.world === world && preview.item === item ? preview : undefined;
    const attachment = aligned?.attach ? aligned.snap : undefined;
    const confirm = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        if (aligned) {
            confirm.current?.focus();
            confirm.current?.scrollIntoView({ block: 'nearest' });
        }
    }, [aligned]);
    async function place() {
        await studio.confirmPlacement(attachment);
        const next = studio.snapshot();
        if (!studio.room && next.world !== world && !next.pending && next.selected === item.id) {
            placed(next.world);
        }
    }
    const saving = studio.savingPlacement;
    return (
        <>
            <div className="placement-tools">
                <h2>Place {item.name}</h2>
                <SpotTools studio={studio} item={item} aligned={aligned} spots={spots} />
                {!studio.room && placement === 'new' && <small>Keep here also saves a copy in My library.</small>}

                <SnapTools studio={studio} item={item} onPreview={attach} />
                <PlacementAdjustments studio={studio} item={item} />
                <Depth studio={studio} item={item} />
            </div>
            <div className="placement-actions">
                {invalid && <Recovery spots={spots} invalid={invalid} />}
                {!invalid && sweep && (
                    <small role="status" className="moving-space">
                        {sweep.obstacle
                            ? 'Moving parts may hit ' + sweep.obstacle + '. Try a turn or move away.'
                            : 'The box shows room for moving parts.'}
                    </small>
                )}
                <div className="row">
                    <button onClick={() => studio.cancelPlacement()}>Cancel</button>
                    <button
                        aria-current={goal === 'Place' ? 'step' : undefined}
                        className="primary"
                        ref={confirm}
                        disabled={!!invalid || saving}
                        onClick={() => void place()}
                    >
                        {saving ? 'Saving…' : attachment ? 'Attach & place' : studio.room ? 'Place' : 'Keep here'}
                    </button>
                </div>
            </div>
        </>
    );
}

function PlacementAdjustments({ studio, item }: { studio: Studio; item: WorldObject; }) {
    const { companions } = studio.snapshot();
    const saving = studio.savingPlacement;
    const scale = item.scale ?? 1;
    const sizes = [...new Set([...placementSizes, scale])].sort((a, b) => a - b);
    function fitsGroup(size: number) {
        const ratio = size / scale;
        return !companions?.some((member) => {
            const value = (member.scale ?? 1) * ratio;
            return value < .5 || value > 2;
        });
    }
    return (
        <>
            <label>
                {companions?.length ? 'Group size' : 'Creation size'}
                <select
                    value={scale}
                    disabled={saving}
                    onChange={(event) => studio.preview({ ...item, scale: Number(event.target.value) })}
                >
                    {sizes.map((size) => (
                        <option value={size} disabled={!fitsGroup(size)} key={size}>
                            {Number((size * 100).toFixed(2))}%
                        </option>
                    ))}
                </select>
            </label>
            <FineAdjustments studio={studio} item={item} />
        </>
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

function FineAdjustments({ studio, item }: { studio: Studio; item: WorldObject; }) {
    const minimum = canLower(item) ? -32 : 0;
    return (
        <>
            <strong>Fine adjustments</strong>
            <div className="row">
                {(['x', 'z'] as const).map((axis) => (
                    <label key={axis}>
                        {axis.toUpperCase()}
                        <input
                            type="number"
                            value={item[axis]}
                            step="0.1"
                            onChange={(event) =>
                                studio.placeAt({
                                    ...item,
                                    [axis]: studio.gridSnap
                                        ? Math.round(event.target.valueAsNumber || 0)
                                        : Number(event.target.value)
                                })}
                        />
                    </label>
                ))}
                <button
                    aria-label="Rotate"
                    onClick={() => studio.preview({ ...item, turns: (item.turns + 1) % 4 })}
                >
                    <RotateCw />
                </button>
            </div>
            <label>
                Height (m)<input
                    type="number"
                    min={minimum}
                    max="64"
                    step="0.1"
                    value={item.height ?? 0}
                    onChange={(event) =>
                        studio.preview({
                            ...item,
                            height: Math.min(64, Math.max(minimum, Number(event.target.value)))
                        })}
                />
            </label>
            <label>
                <input
                    type="checkbox"
                    checked={studio.gridSnap}
                    onChange={(event) => {
                        studio.gridSnap = event.target.checked;
                        studio.preview(
                            studio.gridSnap ? { ...item, x: Math.round(item.x), z: Math.round(item.z) } : item
                        );
                    }}
                />Grid snap
            </label>
        </>
    );
}

interface SpotToolsProps {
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

function useSpotSearch(studio: Studio, item: WorldObject) {
    const { world, companions } = studio.snapshot();
    const [result, report] = useState<SpotResult>();
    const current = result?.item === item ? result : undefined;
    const preferred = item.swim || (item.height ?? 0) < 0 ? 'Water' : result?.surface ?? 'Land';
    function snap(surface: Surface, skip: readonly GroundPoint[] = [], height = item.height) {
        const pending = height === undefined ? item : { ...item, height };
        const next = findSpot(world, { pending, companions, gridSnap: studio.gridSnap, skip }, surface);
        if (typeof next === 'string') {
            report({ item, surface, message: next, visited: [] });
            return;
        }
        studio.preview(next);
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
            report({ item, surface: 'Land', message: next, visited: [] });
            return;
        }
        studio.preview(next);
        report({
            item: next,
            surface: 'Land',
            message: 'On land near ' + swimmer.name + '. Adjust or keep here.',
            visited: []
        });
    }
    return { snap, preferred, current, swimmer, bank };
}

function Recovery({ spots, invalid }: Pick<SpotToolsProps, 'spots'> & { readonly invalid: string; }) {
    const { snap, preferred, current } = spots;
    return (
        <div className="placement-recovery">
            <small role="status" className="warning">{current?.message ?? invalid}</small>
            <button onClick={() => snap(preferred)}>Try nearby {preferred.toLowerCase()}</button>
        </div>
    );
}

function SpotTools({ studio, item, aligned, spots }: SpotToolsProps) {
    const { invalid } = studio.snapshot();
    const { snap, preferred, current } = spots;
    const saving = studio.savingPlacement;
    return (
        <div className="spot-tools">
            <strong className="placement-world">
                {studio.room ? 'Find a spot' : 'Finding a home · ' + studio.snapshot().world.name}
            </strong>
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
                    : !invalid &&
                        (current?.message ??
                            'Tap a spot or drag your creation. Drag empty space to pan. Tap another creation to stack.')}
            </small>
        </div>
    );
}
