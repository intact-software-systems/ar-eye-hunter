import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Raycaster, Vector2 } from 'three';

import { AREA, computeVolume, GRID_SIZE, type SceneHit, type Sketch } from '../../drawing/extrusion.ts';
import { colourNames } from '../../drawing/palette.ts';
import {
    computeShapePatch,
    directionalGesture,
    gestures,
    type ShapeSettings
} from '../../drawing/sculpt/shape-patch.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import { pickSurface } from '../../scene/editing/scene-picking.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

import { usePlayDialog } from '../session/use-play-dialog.ts';
import { ModelPreview, useStage } from '../trick-stage.tsx';
import { useShapePreview, type ShapeDialogProps } from './use-shape-preview.ts';
import './shape-handle.css';

interface Patch {
    readonly hit: SceneHit;
    readonly left: number;
    readonly top: number;
    readonly x: number;
    readonly y: number;
    readonly amount: number;
    readonly sideways: number;
}
interface Drag {
    readonly pointer: number;
    readonly x: number;
    readonly y: number;
    readonly angle: number;
    readonly pitch: number;
    readonly patch: Patch | undefined;
    readonly previous: Patch | undefined;
}
export function ShapeHandle({ studio, item }: RuleFocus) {
    const [base, show] = useState<WorldObject>();
    return (
        <>
            <button onClick={() => show(item)}>Shape by touch</button>
            {base && <ShapeDialog item={base} studio={studio} close={() => show(undefined)} />}
        </>
    );
}
function usePatch({ studio, item }: ShapeDialogProps, minimum: number, directional: boolean) {
    const { canvas, stage, failed } = useStage(item, studio.graphics.level);
    const [patch, select] = useState<Patch>();
    const drag = useRef<Drag | undefined>(undefined);
    const angle = useRef(0);
    const [view, inspect] = useState(false);
    const [orientation, turn] = useState({ yaw: 0, pitch: .15 });
    const [cursor, aim] = useState<{ x: number; y: number; }>();
    function rotate(yaw: number) {
        angle.current = yaw;
        stage.current?.draw({ lift: .32, yaw, roll: 0 }, 'Day');
    }
    useEffect(() => {
        rotate(directional ? -.24 : 0);
        aim(undefined);
    }, [directional]);
    function keyboard(e: React.KeyboardEvent<HTMLCanvasElement>) {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) || drag.current) {
            return;
        }
        e.preventDefault();
        const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
        if (view) {
            turn({
                yaw: orientation.yaw + (horizontal ? e.key === 'ArrowLeft' ? -.25 : .25 : 0),
                pitch: orientation.pitch + (horizontal ? 0 : e.key === 'ArrowUp' ? .25 : -.25)
            });
            return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        if (directional && e.shiftKey) {
            const step = Math.min(rect.width, rect.height) / 36;
            const from = cursor ?? patch ?? { x: rect.width / 2, y: rect.height / 2 };
            const x = Math.min(
                rect.width,
                Math.max(0, from.x + (horizontal ? e.key === 'ArrowLeft' ? -step : step : 0))
            );
            const y = Math.min(
                rect.height,
                Math.max(0, from.y + (horizontal ? 0 : e.key === 'ArrowUp' ? -step : step))
            );
            aim({ x, y });
            select(pick(x, y, rect));
            return;
        }
        if (horizontal && !directional) {
            rotate(angle.current + (e.key === 'ArrowLeft' ? -.25 : .25));
            select(undefined);
            return;
        }
        const target = patch ?? (cursor ? pick(cursor.x, cursor.y, rect) : firstSurface(rect));
        if (target && horizontal) {
            const dx = e.key === 'ArrowLeft' ? -1 : 1;
            select({ ...target, sideways: Math.max(-6, Math.min(6, target.sideways + dx)) });
        }
        else if (target) {
            select({
                ...target,
                amount: Math.max(minimum, Math.min(4, target.amount + (e.key === 'ArrowUp' ? 1 : -1)))
            });
        }
    }
    function firstSurface(rect: DOMRect) {
        // An arch or a pair of legs can leave the centre ray empty. Only auto-aim the first keyboard edit.
        const x = rect.width / 2;
        const y = rect.height / 2;
        const centre = pick(x, y, rect);
        if (centre) {
            return centre;
        }
        for (const fraction of [.05, .12, .22, .32]) {
            const offset = fraction * Math.min(rect.width, rect.height);
            const nearby = pick(x, y - offset, rect) ?? pick(x - offset, y, rect) ?? pick(x + offset, y, rect) ??
                pick(x, y + offset, rect);
            if (nearby) {
                return nearby;
            }
        }
    }
    function pick(x: number, y: number, rect: DOMRect) {
        const life = stage.current?.life;
        if (!life) {
            return;
        }
        const ray = new Raycaster();
        ray.setFromCamera(new Vector2(2 * x / rect.width - 1, 1 - 2 * y / rect.height), life.camera);
        const hit = pickSurface(ray, [[item.id, life.model]]);
        return hit
            ? { hit, x, y, left: 100 * x / rect.width, top: 100 * y / rect.height, amount: 0, sideways: 0 }
            : undefined;
    }

    return {
        view,
        inspect,
        orientation,
        turn,
        canvas,
        failed,
        cursor,
        aim,
        directional,
        patch,
        select,
        drag,
        keyboard,
        angle,
        rotate,
        pick
    };
}
function useDrag(props: ShapeDialogProps, minimum: number, directional: boolean) {
    const editor = usePatch(props, minimum, directional);
    const { patch, select, drag, angle, rotate, pick } = editor;
    function interrupt() {
        if (drag.current) {
            if (editor.view) {
                editor.turn({ yaw: drag.current.angle, pitch: drag.current.pitch });
            }
            else {
                rotate(drag.current.angle);
            }
            select(drag.current.previous);
            drag.current = undefined;
        }
    }
    function down(e: PointerEvent<HTMLCanvasElement>) {
        if (drag.current || !e.isPrimary) {
            interrupt();
            return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left, y = e.clientY - rect.top;
        editor.aim(undefined);
        const next = editor.view ? undefined : pick(x, y, rect);
        drag.current = {
            pointer: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            angle: editor.view ? editor.orientation.yaw : angle.current,
            pitch: editor.orientation.pitch,
            patch: next,
            previous: patch
        };
        if (!editor.view) {
            select(next);
        }
    }
    function move(e: PointerEvent<HTMLCanvasElement>) {
        const start = drag.current;
        if (!start || start.pointer !== e.pointerId) {
            return;
        }
        if (editor.view) {
            editor.turn({
                yaw: start.angle + (e.clientX - start.x) / 90,
                pitch: start.pitch + (e.clientY - start.y) / 90
            });
            return;
        }
        if (!start.patch) {
            if (!directional) {
                rotate(start.angle + (e.clientX - start.x) / 90);
            }
            return;
        }
        select({
            ...start.patch,
            sideways: directional ? Math.max(-6, Math.min(6, Math.round((e.clientX - start.x) / 16))) : 0,
            amount: Math.max(minimum, Math.min(4, Math.round((start.y - e.clientY) / 16)))
        });
    }
    function release(e: PointerEvent<HTMLCanvasElement>) {
        if (drag.current?.pointer === e.pointerId) {
            move(e);
            drag.current = undefined;
        }
    }
    return { ...editor, down, move, release, interrupt };
}

function PatchOptions(
    { settings, change }: {
        readonly settings: ShapeSettings;
        readonly change: (s: ShapeSettings) => void;
    }
) {
    const { gesture, mirror, protect } = settings;
    const directional = directionalGesture(gesture);
    const outline = gesture === 'Join' || gesture === 'Soft join';
    return (
        <div className="patch-options">
            <button aria-pressed={gesture === 'Inflate'} onClick={() => change({ ...settings, gesture: 'Inflate' })}>
                Puff
            </button>
            <select
                aria-label="Shape gesture"
                value={gesture}
                onChange={(e) => change({ ...settings, gesture: gestures[e.target.selectedIndex] })}
            >
                {gestures.map((name) => <option key={name}>{name}</option>)}
            </select>
            {gesture === 'Scarf'
                ? (
                    <select
                        aria-label="Scarf colour"
                        value={settings.scarfInk}
                        onChange={(e) => change({ ...settings, scarfInk: Number(e.target.value) })}
                    >
                        {colourNames.map((colour, i) => <option key={colour} value={i + 1}>{colour}</option>)}
                    </select>
                )
                : outline
                ? <small>Drag from one part to another.</small>
                : (
                    <>
                        <label>
                            <input
                                type="checkbox"
                                checked={mirror}
                                onChange={(e) => change({ ...settings, mirror: e.target.checked })}
                            />Mirror pair
                        </label>
                        {directional ? <small>{gesture === 'Move' ? 'Drag a part' : 'Drag a tip'}</small> : (
                            <label>
                                <input
                                    type="checkbox"
                                    checked={protect}
                                    onChange={(e) => change({ ...settings, protect: e.target.checked })}
                                />Keep hard edges
                            </label>
                        )}
                    </>
                )}
        </div>
    );
}
function ShapeCube({ yaw, pitch }: { readonly yaw: number; readonly pitch: number; }) {
    // Match the stage's initial three-quarter view and the downward CSS Y axis.
    const heading = yaw + .24;
    const x = -Math.sin(heading) * Math.cos(pitch), y = Math.sin(pitch), z = Math.cos(heading) * Math.cos(pitch);
    const directions = [z, x, -z, -x, y, -y];
    const labels = ['Front', 'Right', 'Rear', 'Left', 'Top', 'Base'];
    const nearest = labels[directions.indexOf(Math.max(...directions))];
    return (
        <div
            className="shape-cube"
            role="img"
            aria-label={'Viewing from ' + nearest}
        >
            {labels.map((name, index) => (
                <span
                    key={name}
                    hidden={directions[index] <= 0}
                    style={{
                        transform: 'rotateX(' + (-pitch) + 'rad) rotateY(' + heading + 'rad) ' + (index < 4
                            ? 'rotateY(' + index * 90 + 'deg)'
                            : index === 4
                            ? 'rotateX(90deg)'
                            : 'rotateX(-90deg)') +
                            ' translateZ(20px)'
                    }}
                >
                    {name}
                </span>
            ))}
        </div>
    );
}

interface ViewProps {
    readonly gesture: ShapeSettings['gesture'];
    readonly mirror: boolean;
    readonly editor: ReturnType<typeof useDrag>;
    readonly preview: WorldObject | undefined;
    readonly level: number;
}
function TouchView({ editor, preview, level, gesture, mirror }: ViewProps) {
    const { canvas, patch, cursor, directional, down, move, release, interrupt, keyboard, angle } = editor;
    const amount = patch?.amount ?? 0;
    return (
        <div className="touch-view">
            <canvas
                aria-label="Touch model"
                tabIndex={0}
                onKeyDown={keyboard}
                ref={canvas}
                onPointerDown={down}
                onPointerMove={move}
                onPointerUp={release}
                onPointerCancel={interrupt}
                onLostPointerCapture={interrupt}
            />
            {!editor.view && cursor && directional && !patch && (
                <i style={{ left: cursor.x, top: cursor.y, transform: 'translate(-50%,-50%)' }} />
            )}
            {preview && (
                <ModelPreview
                    drawing={preview}
                    level={level}
                    paused
                    label="Edited model"
                    key={editor.view ? 'inspect' : 'edit'}
                    yaw={editor.view ? editor.orientation.yaw : angle.current}
                    pitch={editor.view ? editor.orientation.pitch : undefined}
                    light="Day"
                />
            )}
            {editor.view && <ShapeCube {...editor.orientation} />}
            {!editor.view && mirror && directional && (
                <span role="img" aria-label="Mirror axis" className="mirror-axis" />
            )}
            {!editor.view && patch && (
                <output
                    aria-hidden="true"
                    style={{
                        left: 'calc(' + patch.left + '% + ' + (patch.left < 28 ? 54 : -54) + 'px)',
                        top: 'clamp(18px,' + patch.top + '%,100% - 18px)'
                    }}
                >
                    {directional
                        ? patch.sideways + ' / ' + amount
                        : gesture === 'Scarf'
                        ? 1 + Math.max(0, amount)
                        : amount > 0
                        ? '+' + amount
                        : amount}
                </output>
            )}
            {!editor.view && patch && (gesture !== 'Recess' || !preview) && (
                <i
                    style={{
                        left: patch.left + '%',
                        top: patch.top + '%',
                        transform: 'translate(-50%,-50%) translateY(' + (-amount * 3) + 'px)'
                    }}
                />
            )}
        </div>
    );
}
function useTouchShape(props: ShapeDialogProps) {
    const { item, close } = props;
    const { source, apply, notice } = useShapePreview(props, 'Shape by touch');
    const [settings, change] = useState<ShapeSettings>({
        gesture: 'Pull / push',
        scarfInk: 4,
        mirror: false,
        protect: false
    });
    const recess = settings.gesture === 'Recess';
    const minimum = recess || settings.gesture === 'Scarf' ? 0 : -4;
    const directional = directionalGesture(settings.gesture);
    const editor = useDrag(props, minimum, directional);
    const { failed, patch, select } = editor;
    const amount = patch?.amount ?? 0;
    const result = useMemo(() => patch ? computeShapePatch(item, source, { ...settings, ...patch }) : item, [
        patch,
        source,
        item,
        settings
    ]);
    const inward = useMemo(() => {
        if (!patch || patch.amount <= 0 || settings.gesture !== 'Pull / push' || typeof result !== 'string') {
            return false;
        }
        const trial = computeShapePatch(item, source, { ...settings, ...patch, amount: -1 });
        return typeof trial !== 'string' && trial !== item;
    }, [item, source, patch, settings, result]);
    const next = typeof result === 'string' ? item : result;
    const base = next.sketch;
    const label = directional
        ? 'Across ' + (patch?.sideways ?? 0) + ' · Up ' + amount
        : recess
        ? 'Tap the centre · Drag up to deepen'
        : settings.gesture === 'Scarf'
        ? 'Tap the neck · Pull to widen'
        : amount > 0
        ? (settings.gesture === 'Inflate' ? 'Puff ' : settings.gesture === 'Smooth' ? 'Smooth ' : 'Pull ') + amount
        : amount < 0
        ? 'Push ' + Math.abs(amount)
        : settings.gesture === 'Inflate'
        ? 'Drag up to puff'
        : settings.gesture === 'Smooth'
        ? 'Drag up to smooth'
        : 'Drag up or down';
    function setOptions(next: ShapeSettings) {
        if (next.gesture !== settings.gesture) {
            select(undefined);
        }
        change(next);
    }
    function right() {
        // The shared stage starts with a 0.24 radian three-quarter turn.
        editor.rotate(-Math.PI / 2 - .24);
        select(undefined);
    }
    const message = failed
        ? 'Preview unavailable'
        : notice ||
            (typeof result === 'string'
                ? inward ? 'Pull blocked. Try inward or touch another spot.' : result
                : directional
                ? label + ' · Shift + arrows to aim'
                : label);
    return {
        close,
        item,
        apply,
        editor,
        settings,
        next,
        base,
        message,
        setOptions,
        right,
        minimum,
        amount,
        recess,
        inward
    };
}
export function ShapeDialog(props: ShapeDialogProps) {
    const ref = usePlayDialog(props.play?.input);
    const {
        close,
        item,
        apply,
        editor,
        settings,
        next,
        base,
        message,
        setOptions,
        right,
        minimum,
        amount,
        recess,
        inward
    } = useTouchShape(props);
    const { patch, select } = editor;
    const [compact, collapse] = useState(false);
    return (
        <dialog
            className="shape-handle"
            data-compact={compact && !editor.view}
            ref={ref}
            aria-label="Shape by touch"
            onCancel={close}
        >
            <div className="row">
                <button onClick={close}>Cancel</button>
                {editor.view
                    ? (
                        <button
                            onClick={() => {
                                editor.interrupt();
                                editor.inspect(false);
                            }}
                        >
                            Resume shaping
                        </button>
                    )
                    : (
                        <>
                            <button
                                disabled={!patch || amount <= minimum}
                                onClick={() => patch && select({ ...patch, amount: inward ? -1 : amount - 1 })}
                            >
                                {inward
                                    ? 'Try inward'
                                    : recess
                                    ? 'Less'
                                    : settings.gesture === 'Scarf'
                                    ? 'Narrow'
                                    : 'Push'}
                            </button>
                            <button
                                disabled={!patch || amount >= 4}
                                onClick={() =>
                                    patch &&
                                    select({
                                        ...patch,
                                        amount: Math.max(minimum, amount) + 1
                                    })}
                            >
                                {recess ? 'Deeper' : settings.gesture === 'Scarf' ? 'Widen' : 'Pull'}
                            </button>
                        </>
                    )}
                <button className="primary" disabled={next === item} onClick={() => apply(next)}>Keep edit</button>
            </div>
            <TouchView
                gesture={settings.gesture}
                mirror={settings.mirror && settings.gesture !== 'Join' && settings.gesture !== 'Soft join'}
                editor={editor}
                preview={editor.view || next !== item ? next : undefined}
                level={props.studio.graphics.level}
            />
            {editor.view
                ? (
                    <div className="row">
                        <button onClick={() => editor.turn({ yaw: -.24, pitch: 0 })}>Front</button>
                        <button onClick={() => editor.turn({ yaw: -Math.PI / 2 - .24, pitch: 0 })}>Side</button>
                        <button onClick={() => editor.turn({ yaw: -.24, pitch: Math.PI / 2 })}>Top</button>
                        <button onClick={() => editor.turn({ yaw: Math.PI - .24, pitch: 0 })}>Rear</button>
                        <button onClick={() => editor.turn({ yaw: 0, pitch: .15 })}>Fit</button>
                    </div>
                )
                : !compact && <PatchOptions settings={settings} change={setOptions} />}
            <footer>
                {!editor.view && (
                    <>
                        <button
                            className="view-toggle"
                            onClick={() => {
                                editor.interrupt();
                                editor.turn({ yaw: editor.angle.current, pitch: .15 });
                                editor.inspect(true);
                            }}
                        >
                            View
                        </button>
                        <button
                            className="view-toggle"
                            aria-expanded={!compact}
                            onClick={() => {
                                editor.interrupt();
                                collapse(!compact);
                            }}
                        >
                            {compact ? 'Tools' : 'Hide'}
                        </button>
                        {!compact && (editor.directional && patch
                            ? <TipDetail base={base} patch={patch} />
                            : recess
                            ? <button onClick={right}>Right side</button>
                            : !editor.directional && settings.gesture !== 'Scarf' && (
                                <select
                                    aria-label="Brush width"
                                    value={settings.width ?? 0}
                                    onChange={(e) =>
                                        setOptions({ ...settings, width: Number(e.target.value) || undefined })}
                                >
                                    <option value={0}>Width</option>
                                    {[3, 5, 7, 9].map((width) => <option key={width} value={width}>{width}</option>)}
                                </select>
                            ))}
                    </>
                )}
                <span role="status">{editor.view ? 'Drag or use arrows to turn' : message}</span>
            </footer>
        </dialog>
    );
}

function TipDetail({ base, patch }: { readonly base: Sketch; readonly patch: Patch; }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useLayoutEffect(() => {
        const pen = ref.current?.getContext('2d');
        if (!pen) {
            return;
        }
        const tip = patch.hit.block % AREA;
        const left = tip % GRID_SIZE + patch.sideways - 8;
        const top = Math.floor(tip / GRID_SIZE) - patch.amount - 4;
        const { cells } = computeVolume(base);
        pen.fillStyle = '#112238';
        pen.fillRect(0, 0, 170, 90);
        for (let y = 0; y < 9; y++) {
            for (let x = 0; x < 17; x++) {
                if (x + left < 0 || x + left >= GRID_SIZE || y + top < 0 || y + top >= GRID_SIZE) {
                    continue;
                }
                let block = (y + top) * GRID_SIZE + x + left + (base.depth - 1) * AREA;
                while (block >= 0 && !cells[block]) {
                    block -= AREA;
                }
                if (block >= 0) {
                    pen.fillStyle = base.palette[cells[block] - 1].colour;
                    pen.fillRect(x * 10, y * 10, 10, 10);
                }
            }
        }
        pen.strokeStyle = 'white';
        pen.lineWidth = 3;
        pen.strokeRect(79, 39, 12, 12);
    }, [base, patch]);
    return <canvas ref={ref} role="img" aria-label="Tip detail" width={170} height={90} />;
}
