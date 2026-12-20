import { RotateCw } from 'lucide-react';
import {
    useContext,
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { Depth } from '../../drawing/depth.tsx';
import { ChallengeGoalContext } from '../../drawing/guide/challenge-hints.tsx';
import { createMovingClearanceCheck } from '../../scene/editing/moving-clearance.ts';
import type { FjordWorld, WorldObject } from '../fjord-world.ts';
import { canLower } from '../geometry/placement-bounds.ts';
import type { Studio } from '../studio.ts';
import { placementSizes } from './placement-sizes.ts';
import { SnapTools, type Attachment } from './snap-tools.tsx';
import {
    Recovery,
    SpotTools,
    useSpotSearch,
    type SpotToolsProps
} from './spot-tools.tsx';
import './placement.css';

interface PlacementProps {
    readonly studio: Studio;
    readonly item: WorldObject;
    readonly placed: (world: FjordWorld) => void;
}
export function Placement({ studio, item, placed }: PlacementProps) {
    const spots = useSpotSearch(studio, item);
    const { placement, world } = studio.snapshot();
    const [preview, attach] = useState<Attachment>();
    const aligned = preview?.world === world && preview.item === item ? preview : undefined;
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
            <PlacementActions studio={studio} item={item} placed={placed} aligned={aligned} spots={spots} />
        </>
    );
}

function PlacementActions({ studio, item, placed, aligned, spots }: PlacementProps & SpotToolsProps) {
    const goal = useContext(ChallengeGoalContext);
    const { invalid, missingSurface, world, companions } = studio.snapshot();
    const neighbours = companions?.length
        ? world.objects.filter((object) => !companions.some((member) => member.id === object.id)).concat(companions)
        : world.objects;
    const movingClearance = useMemo(() => createMovingClearanceCheck(world.terrain), [world.terrain]);
    const sweep = movingClearance(item, neighbours);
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
    const issue = missingSurface
        ? spots.current?.message ?? 'Choose another spot for ' + missingSurface.toLowerCase() + '.'
        : invalid;
    return (
        <div className="placement-actions">
            {issue && <Recovery studio={studio} item={item} spots={spots} invalid={issue} />}
            {!issue && sweep && (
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
                    disabled={!!issue || saving}
                    onClick={() => void place()}
                >
                    {saving ? 'Saving…' : attachment ? 'Attach & place' : studio.room ? 'Place' : 'Keep here'}
                </button>
            </div>
        </div>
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
            <Position studio={studio} item={item} />
            <Height studio={studio} item={item} />
        </>
    );
}

function Position({ studio, item }: { studio: Studio; item: WorldObject; }) {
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
        </>
    );
}

function Height({ studio, item }: { studio: Studio; item: WorldObject; }) {
    const minimum = canLower(item) ? -32 : 0;
    return (
        <>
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
