import { useMemo, useState } from 'react';

import { ProjectionEditor } from '../layers/projection-editor.tsx';
import { PatternStudio } from '../materials/pattern-studio.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { computeSize, computeVolume, MAX_DEPTH } from './extrusion.ts';
import { shapePresets } from './shape-presets.ts';
export function Depth({ studio, item }: { studio: Studio; item: WorldObject; }) {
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
    const create = studio.snapshot().mode === 'Create' && !item.parts && !item.camera;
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
            <DepthSlider current={sketch.depth} resize={resize} />
            <small>{volume.count} blocks · {size.width.toFixed(1)} × {size.depth.toFixed(1)} m footprint</small>
            {choices.length > 1 && <ShapeMenu choices={choices} change={change} />}
            {studio.snapshot().mode === 'Create' && (
                <div className="layer-pair">
                    <ProjectionEditor studio={studio} item={item} />
                    <PatternStudio studio={studio} />
                </div>
            )}
            {!active && Object.keys(sketch.overrides).length > 0 && (
                <div>
                    {volume.hidden} hidden edits
                    <button
                        onClick={() => change({ ...sketch, overrides: {} })}
                    >
                        Reset blocks
                    </button>
                </div>
            )}
        </>
    );
}

interface DepthSliderProps {
    readonly current: number;
    readonly resize: (depth: number) => void;
}
function DepthSlider({ current, resize }: DepthSliderProps) {
    const [drag, setDrag] = useState<number>();
    return (
        <label>
            Depth · {drag ?? current} blocks<input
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
