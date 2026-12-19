import { RotateCw } from 'lucide-react';
import {
    useContext,
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { Depth } from '../../drawing/depth.tsx';
import { ChallengeGoalContext } from '../../drawing/guide/challenge-hints.tsx';
import type { WorldObject } from '../fjord-world.ts';
import {
    findSpot,
    surfaces,
    type Surface
} from '../release/find-spot.ts';
import type { Studio } from '../studio.ts';
import { placementSizes } from './placement-sizes.ts';
import { SnapTools, type Attachment } from './snap-tools.tsx';
import './placement.css';

export function Placement({ studio, item }: { studio: Studio; item: WorldObject; }) {
    const goal = useContext(ChallengeGoalContext);
    const { invalid, placement, world } = studio.snapshot();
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
    const saving = studio.savingPlacement;
    return (
        <>
            <div className="placement-tools">
                <h2>Place {item.name}</h2>
                <SpotTools studio={studio} item={item} aligned={aligned} />
                {!studio.room && placement === 'new' && <small>Placing saves an editable copy in My library.</small>}

                <SnapTools studio={studio} item={item} onPreview={attach} />
                <PlacementAdjustments studio={studio} item={item} />
                <Depth studio={studio} item={item} />
            </div>
            <div className="placement-actions">
                {invalid && <small role="status" className="warning">{invalid}</small>}
                <div className="row">
                    <button onClick={() => studio.cancelPlacement()}>Cancel</button>
                    <button
                        aria-current={goal === 'Place' ? 'step' : undefined}
                        className="primary"
                        ref={confirm}
                        disabled={!!invalid || saving}
                        onClick={() => void studio.confirmPlacement(attachment)}
                    >
                        {saving ? 'Saving…' : attachment ? 'Attach & place' : 'Place'}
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

function FineAdjustments({ studio, item }: { studio: Studio; item: WorldObject; }) {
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
                    min="0"
                    max="64"
                    step="0.1"
                    value={item.height ?? 0}
                    onChange={(event) =>
                        studio.preview({ ...item, height: Math.min(64, Math.max(0, Number(event.target.value))) })}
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
}

function SpotTools({ studio, item, aligned }: SpotToolsProps) {
    const { world, companions, invalid } = studio.snapshot();
    const saving = studio.savingPlacement;
    const [result, report] = useState<{ item: WorldObject; message: string; surface?: Surface; }>();
    const current = result?.item === item ? result : undefined;
    function snap(surface: Surface) {
        const next = findSpot(world, { pending: item, companions, gridSnap: studio.gridSnap }, surface);
        if (typeof next === 'string') {
            report({ item, message: next });
            return;
        }
        studio.preview(next);
        const view = studio.snapshot();
        if (view.pending && !view.invalid && !view.notice) {
            report({ item: view.pending, surface, message: surface + ' spot found. Adjust or place.' });
        }
        else {
            report(undefined);
        }
    }
    return (
        <div className="spot-tools">
            <strong>Find a spot</strong>
            <div className="spot-options">
                {surfaces.map((surface) => (
                    <button
                        key={surface}
                        disabled={saving}
                        aria-pressed={current?.surface === surface}
                        onClick={() => snap(surface)}
                    >
                        {surface}
                    </button>
                ))}
            </div>
            <small role="status">
                {aligned
                    ? 'Aligned with ' + aligned.snap.target.name + ' · ' + aligned.snap.face + '. ' +
                        (aligned.attach ? 'Adjusting clears the link.' : 'Place separately.')
                    : current?.message ?? (!invalid && 'Tap or drag to move. Tap a creation to stack.')}
            </small>
        </div>
    );
}
