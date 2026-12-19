import { useMemo, useState } from 'react';

import { ProjectionEditor } from '../layers/projection-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { canTryRoundBody } from '../world/studio/outline-preview.ts';
import {
    computeSize,
    computeVolume,
    MAX_DEPTH
} from './extrusion.ts';
import { shapePresets } from './shape-presets.ts';

interface DepthProps {
    readonly studio: Studio;
    readonly item: WorldObject;
}

export function Depth({ studio, item }: DepthProps) {
    const sketch = item.sketch;
    function change(next: typeof sketch) {
        const changed = { ...item, sketch: next };
        if (studio.snapshot().pending) {
            studio.preview(changed);
        }
        else {
            studio.update(changed);
        }
    }
    const { mode, tool } = studio.snapshot();
    const shaping = mode === 'Create' && tool !== 'Paint' && tool !== 'Add' && tool !== 'Remove';
    const create = mode === 'Create' && !item.parts && !item.camera;
    const choices = useMemo(() => create ? shapePresets(sketch) : [], [create, sketch]);
    const active = choices.find((choice) => choice.active);
    function resize(depth: number) {
        if (sketch.faceInks || sketch.faceFinishes || !active || active.name === 'Block') {
            studio.depth(depth);
            return;
        }
        const resized = shapePresets({ ...sketch, depth, overrides: {} });
        const match = resized.find((choice) => choice.name === active.name);
        // On a shallow model the two trims coincide or would erase the silhouette.
        const fallback = active.name === 'Hollow' ? undefined : resized.find((choice) => choice.name === 'Round');
        change((match ?? fallback ?? resized[0]).sketch);
    }
    const volume = computeVolume(sketch);
    const size = computeSize(volume, item.scale);
    return (
        <>
            {shaping && <SurfaceChoice studio={studio} item={item} />}
            <DepthSlider label="Depth" current={sketch.depth} resize={resize} />
            {shaping && choices.length > 1 && <ShapeMenu choices={choices} change={change} />}
            <small>{volume.count} blocks · {size.width.toFixed(1)} × {size.depth.toFixed(1)} m footprint</small>
            {shaping && <ProjectionEditor studio={studio} item={item} />}
            {!active && Object.keys(sketch.overrides).length > 0 && (
                <div>
                    {volume.hidden} hidden edits
                    <button onClick={() => change({ ...sketch, overrides: {} })}>Reset blocks</button>
                </div>
            )}
        </>
    );
}

interface DepthSliderProps {
    readonly label: 'Depth' | 'Depth limit';
    readonly current: number;
    readonly resize: (depth: number) => void;
}
export function DepthSlider({ label, current, resize }: DepthSliderProps) {
    const [drag, setDrag] = useState<number>();
    return (
        <label>
            {label} · {drag ?? current} blocks<input
                type="range"
                min="1"
                max={MAX_DEPTH}
                value={drag ?? current}
                onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setDrag(current);
                }}
                onChange={(event) => {
                    const depth = event.target.valueAsNumber;
                    if (drag === undefined) {
                        resize(depth);
                    }
                    else {
                        setDrag(depth);
                    }
                }}
                onPointerUp={(event) => {
                    setDrag(undefined);
                    if (event.currentTarget.valueAsNumber !== current) {
                        resize(event.currentTarget.valueAsNumber);
                    }
                }}
                onLostPointerCapture={() => setDrag(undefined)}
            />
        </label>
    );
}

interface ShapeMenuProps {
    readonly choices: ReturnType<typeof shapePresets>;
    readonly change: (next: WorldObject['sketch']) => void;
}
function ShapeMenu({ choices, change }: ShapeMenuProps) {
    const active = choices.find((choice) => choice.active);
    return (
        <label>
            Shape preset<select
                value={active?.name}
                onChange={(event) => {
                    const choice = choices.find((c) => c.name === event.target.value);
                    if (choice) {
                        change(choice.sketch);
                    }
                }}
            >
                {choices.map((c) => <option key={c.name}>{c.name}</option>)}
            </select>
        </label>
    );
}

function SurfaceChoice({ studio, item }: DepthProps) {
    const { draftSource } = studio.snapshot();
    const round = useMemo(() => draftSource && canTryRoundBody(item, draftSource), [item, draftSource]);
    function choose(smooth: boolean) {
        const { surface, ...blocky } = item;
        if ((surface === 'Smooth') === smooth || studio.snapshot().draft !== item) {
            return;
        }
        studio.update(smooth ? { ...blocky, surface: 'Smooth' } : blocky);
    }
    return (
        <div className="row surface-choice" role="group" aria-label="Surface">
            <span>Surface</span>
            <button aria-pressed={!item.surface} onClick={() => choose(false)}>Blocky</button>
            <button aria-pressed={item.surface === 'Smooth'} onClick={() => choose(true)}>Smooth</button>
            {item.surface && !studio.room && (
                <button
                    aria-pressed={studio.graphics.fineCurves}
                    onClick={() => {
                        studio.graphics.fineCurves = !studio.graphics.fineCurves;
                        studio.quality(studio.graphics.choice);
                    }}
                >
                    Fine curves
                </button>
            )}
            {round && !studio.room && <button onClick={() => studio.outline('try-round')}>Try round body</button>}
        </div>
    );
}
