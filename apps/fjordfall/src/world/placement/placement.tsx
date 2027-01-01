import {
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { currentMovements } from '../../abilities/movement-power.ts';
import { AdvancedTools, TrayVisible } from '../../controls/settings/advanced-tools.tsx';
import { Depth } from '../../drawing/depth.tsx';
import { ChallengeGoalContext, placementLabel } from '../../drawing/guide/challenge-hints.tsx';
import { heightAboveTreetop, mapSurface } from '../../play/exploration-map.ts';
import { createMovingClearanceCheck } from '../../scene/editing/moving-clearance.ts';
import { cabinPineAt } from '../../terrain/archipelago-shore.ts';
import type { WorldObject } from '../fjord-world.ts';
import { canLower } from '../geometry/placement-bounds.ts';
import type { Studio } from '../studio.ts';
import { placementSizes } from './placement-sizes.ts';
import { SnapTools, type Attachment } from './snap-tools.tsx';
import {
    Recovery,
    SpotTools,
    type SpotToolsProps
} from './spot-tools.tsx';
import { useSpotSearch } from './use-spot-search.ts';
import './placement.css';

interface PlacementProps {
    readonly studio: Studio;
    readonly item: WorldObject;
}
export function Placement({ studio, item }: PlacementProps) {
    const spots = useSpotSearch(studio, item);
    const open = useContext(TrayVisible);
    const { placement, world } = studio.snapshot();
    const [preview, attach] = useState<Attachment>();
    const aligned = preview?.world === world && preview.item === item ? preview : undefined;
    return (
        <>
            <div className="placement-tools">
                <SpotTools studio={studio} item={item} aligned={aligned} spots={spots} />
                <div className="placement-adjustments">
                    {open && <PlacementSize studio={studio} item={item} />}
                    <AdvancedTools task="placement">
                        <Position studio={studio} item={item} />
                        <Height studio={studio} item={item} />
                        <Depth studio={studio} item={item} />
                    </AdvancedTools>
                </div>
                <SnapTools studio={studio} item={item} onPreview={attach} />
                <small>Tap a spot or drag your creation. Drag empty space to pan. Tap another creation to stack.</small>
                {!studio.room && placement === 'new' && <small>Place here also saves a copy in My library.</small>}
            </div>

            <PlacementActions studio={studio} item={item} aligned={aligned} spots={spots} />
        </>
    );
}

function SavingHint() {
    const [waiting, show] = useState(false);
    useEffect(() => {
        const timer = window.setTimeout(() => show(true), 1000);
        return () => window.clearTimeout(timer);
    }, []);
    return waiting ? <small role="status">Draw another when saved.</small> : null;
}

function TreetopHeight({ studio, item }: PlacementProps) {
    const open = useContext(TrayVisible);
    const { world, companions, placement } = studio.snapshot();
    if (studio.room || world.game || companions?.length || (placement !== 'move' && placement !== 'new')) {
        return null;
    }
    const still = placement === 'new' && currentMovements(item).includes('Stay');
    const height = still && mapSurface(world, item) === 'Leaves' ? item.height : heightAboveTreetop(world, item);
    if (height === undefined || height < 0 || (placement === 'new' && height === 0)) {
        return null;
    }
    const pine = !still && cabinPineAt(world.terrain, item);
    return (
        <small role="status" className="moving-space">
            {pine && pine + ' · '}
            {height === 0
                ? 'On treetop · Move here to perch.'
                : (Math.ceil(height * 10) / 10) + '\u00a0m above treetop · To perch, use ' +
                    (open ? '' : 'More tools → ') + 'Advanced → Height 0\u00a0m.'}
        </small>
    );
}

function PlacementActions({ studio, item, aligned, spots }: SpotToolsProps) {
    const open = useContext(TrayVisible);
    const goal = useContext(ChallengeGoalContext);
    const { invalid, missingSurface, world, companions, placement } = studio.snapshot();
    const neighbours = companions?.length
        ? world.objects.filter((object) => !companions.some((member) => member.id === object.id)).concat(companions)
        : world.objects;
    const movingClearance = useMemo(() => createMovingClearanceCheck(world.terrain), [world.terrain]);
    const sweep = movingClearance(item, neighbours);
    const attachment = aligned?.attach ? aligned.snap : undefined;
    const confirmLabel = attachment ? 'Attach & place' : placementLabel(studio, 'Place');
    const confirm = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        if (aligned) {
            confirm.current?.focus();
            confirm.current?.scrollIntoView({ block: 'nearest' });
        }
    }, [aligned]);
    const saving = studio.savingPlacement;
    const soloDrawing = placement === 'new' && !world.game && !studio.room;
    const issue = missingSurface
        ? spots.current?.message || invalid || 'Choose another spot for ' + missingSurface.toLowerCase() + '.'
        : invalid;
    return (
        <div className="placement-actions">
            {saving && soloDrawing && <SavingHint />}
            {issue && <Recovery studio={studio} item={item} spots={spots} invalid={issue} />}
            {!issue && !aligned && <TreetopHeight studio={studio} item={item} />}
            {!issue && sweep && (
                <small role="status" className="moving-space">
                    {sweep.obstacle
                        ? 'Moving parts may hit ' + sweep.obstacle + '. Try a turn or move away.'
                        : 'The box shows room for moving parts.'}
                </small>
            )}
            <div className="row">
                {!open && soloDrawing && <PlacementSize studio={studio} item={item} />}
                <button disabled={saving && placement === 'move'} onClick={() => studio.cancelPlacement()}>
                    Cancel
                </button>
                <button
                    aria-current={goal === 'Place' ? 'step' : undefined}
                    className="primary"
                    ref={confirm}
                    disabled={!!issue || saving}
                    onClick={() => void studio.confirmPlacement(attachment)}
                >
                    {saving ? 'Saving…' : confirmLabel}
                </button>
            </div>
        </div>
    );
}

function PlacementSize({ studio, item }: PlacementProps) {
    const { companions } = studio.snapshot();
    const label = companions?.length ? 'Group size' : 'Creation size';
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
        <label className="placement-size">
            <span>{label}</span>
            <select
                aria-label={label}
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
    );
}

function Position({ studio, item }: PlacementProps) {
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
            </div>
        </>
    );
}

function Height({ studio, item }: PlacementProps) {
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
