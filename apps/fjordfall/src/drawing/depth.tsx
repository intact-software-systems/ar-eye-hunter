import {
    useMemo,
    useState,
    type PointerEvent,
    type ReactNode
} from 'react';

import { AdvancedTools } from '../controls/settings/advanced-tools.tsx';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import {
    computeSize,
    computeVolume,
    MAX_DEPTH
} from './extrusion.ts';
import { shapePresets } from './forms/shape-presets.ts';
import { useDepthResize } from './use-depth-resize.ts';

interface DepthToolsProps extends RuleFocus {
    readonly actions?: ReactNode;
    readonly details?: boolean;
    readonly children?: ReactNode;
    readonly advanced?: ReactNode;
}

export function Depth({ studio, item, actions, details, children, advanced }: DepthToolsProps) {
    const sketch = item.sketch;
    const { mode, tool } = studio.snapshot();
    const shaping = mode === 'Create' && tool !== 'Paint' && tool !== 'Add' && tool !== 'Remove';
    const create = mode === 'Create' && !item.parts && !item.camera;
    const choices = useMemo(() => create ? shapePresets(sketch) : [], [create, sketch]);
    const active = choices.find((choice) => choice.active);
    const { change, resize, preview, showSlider } = useDepthResize({ studio, item }, active?.name);
    const volume = computeVolume(sketch);
    const size = computeSize(volume, item.scale);
    const measurements = (
        <>
            {mode === 'Create' && <small>{sketch.depth === 1 ? '1 block deep' : sketch.depth + ' blocks deep'}</small>}
            <small>{volume.count} blocks · {size.width.toFixed(1)} × {size.depth.toFixed(1)} m footprint</small>
            {!active && Object.keys(sketch.overrides).length > 0 && (
                <div>
                    {volume.hidden} hidden edits
                    <button onClick={() => change({ ...sketch, overrides: {} })}>Reset blocks</button>
                </div>
            )}
        </>
    );
    return (
        <>
            {showSlider && (
                <DepthSlider
                    label={mode === 'Create' ? 'Thickness' : 'Depth'}
                    current={sketch.depth}
                    resize={resize}
                    preview={preview}
                    item={item}
                />
            )}
            {shaping && <SurfaceChoice studio={studio} item={item} />}
            {actions}
            {details && choices.length > 1 && <ShapeMenu choices={choices} current={active?.name} change={change} />}
            {children}
            {mode === 'Create' || advanced
                ? (
                    <AdvancedTools task={mode === 'Create' ? 'sculpture' : 'build'}>
                        {measurements}
                        {advanced}
                    </AdvancedTools>
                )
                : measurements}
        </>
    );
}

interface DepthSliderProps {
    readonly preview?: (depth: number | undefined) => void;
    readonly item?: WorldObject;
    readonly label: 'Depth' | 'Depth limit' | 'Thickness';
    readonly current: number;
    readonly resize: (depth: number) => void;
}
interface DepthDrag {
    readonly pointer: number;
    readonly depth: number;
    readonly item: WorldObject | undefined;
}

export function DepthSlider({ label, current, resize, preview, item }: DepthSliderProps) {
    const [drag, setDrag] = useState<DepthDrag>();
    const [generation, reset] = useState(0);
    // Undo may restore this exact item while the old pointer is still down.
    if (drag && drag.item !== item) {
        setDrag(undefined);
        reset(generation + 1);
    }
    function cancel(event: PointerEvent<HTMLInputElement>) {
        if (event.pointerId === drag?.pointer) {
            setDrag(undefined);
            preview?.(undefined);
            // Lost capture can leave a native range drag sending input until release.
            reset(generation + 1);
        }
    }
    return (
        <label>
            {label}
            {label !== 'Thickness' && ' · ' + (drag?.depth ?? current) + ' blocks'}
            <input
                key={generation}
                type="range"
                min="1"
                max={MAX_DEPTH}
                value={drag?.depth ?? current}
                onPointerDown={(event) => {
                    if (!event.isPrimary || drag) {
                        event.preventDefault();
                        return;
                    }
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setDrag({ pointer: event.pointerId, depth: current, item });
                }}
                onChange={(event) => {
                    const depth = event.target.valueAsNumber;
                    if (drag === undefined) {
                        resize(depth);
                    }
                    else {
                        setDrag({ ...drag, depth });
                        preview?.(depth);
                    }
                }}
                onPointerUp={(event) => {
                    if (drag?.pointer !== event.pointerId) {
                        return;
                    }
                    setDrag(undefined);
                    preview?.(undefined);
                    if (event.currentTarget.valueAsNumber !== current) {
                        resize(event.currentTarget.valueAsNumber);
                    }
                }}
                onPointerCancel={cancel}
                onLostPointerCapture={cancel}
            />
        </label>
    );
}

interface ShapeMenuProps {
    readonly choices: ReturnType<typeof shapePresets>;
    readonly current: string | undefined;
    readonly change: (next: WorldObject['sketch']) => void;
}
function ShapeMenu({ choices, current, change }: ShapeMenuProps) {
    return (
        <label>
            Shape preset<select
                value={current}
                onChange={(event) => {
                    const choice = choices.find((c) => c.name === event.target.value);
                    if (choice) {
                        change(choice.sketch);
                    }
                }}
            >
                {choices.map((c) => (
                    <option key={c.name} value={c.name}>{c.name === 'Round' ? 'Round edges' : c.name}</option>
                ))}
            </select>
        </label>
    );
}

function SurfaceChoice({ studio, item }: RuleFocus) {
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
        </div>
    );
}
