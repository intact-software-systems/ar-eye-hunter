import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Raycaster, Vector2 } from 'three';

import { computeVolume, type SceneHit } from '../../drawing/extrusion.ts';
import { colourNames } from '../../drawing/palette.ts';
import { computeShapePatch, gestures, type ShapeSettings } from '../../drawing/sculpt/shape-patch.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import { pickSurface } from '../../scene/editing/scene-picking.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { ProfileThumbnail } from '../profile-thumbnail.tsx';
import { ModelPreview, useStage } from '../trick-stage.tsx';
import { useShapePreview, type ShapeDialogProps } from './use-shape-preview.ts';
import './shape-handle.css';

interface Patch {
    readonly hit: SceneHit;
    readonly x: number;
    readonly y: number;
    readonly amount: number;
}
interface Drag {
    readonly pointer: number;
    readonly x: number;
    readonly y: number;
    readonly angle: number;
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
function usePatch({ studio, item }: ShapeDialogProps, minimum: number) {
    const { canvas, stage, failed } = useStage(item, studio.graphics.level);
    const [patch, select] = useState<Patch>();
    const drag = useRef<Drag | undefined>(undefined);
    const angle = useRef(0);
    function rotate(yaw: number) {
        angle.current = yaw;
        stage.current?.draw({ lift: .32, yaw, roll: 0 }, 'Day');
    }
    useEffect(() => rotate(0), []);
    function keyboard(e: React.KeyboardEvent<HTMLCanvasElement>) {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) || drag.current) {
            return;
        }
        e.preventDefault();
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            rotate(angle.current + (e.key === 'ArrowLeft' ? -.25 : .25));
            select(undefined);
            return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        const target = patch ?? pick(rect.width / 2, rect.height / 2, rect);
        if (target) {
            select({
                ...target,
                amount: Math.max(minimum, Math.min(4, target.amount + (e.key === 'ArrowUp' ? 1 : -1)))
            });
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
        return hit ? { hit, x, y, amount: 0 } : undefined;
    }

    return { canvas, failed, patch, select, drag, keyboard, angle, rotate, pick };
}
function useDrag(props: ShapeDialogProps, minimum: number) {
    const editor = usePatch(props, minimum);
    const { patch, select, drag, angle, rotate, pick } = editor;
    function interrupt() {
        if (drag.current) {
            rotate(drag.current.angle);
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
        const next = pick(x, y, rect);
        drag.current = {
            pointer: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            angle: angle.current,
            patch: next,
            previous: patch
        };
        select(next);
    }
    function move(e: PointerEvent<HTMLCanvasElement>) {
        const start = drag.current;
        if (!start || start.pointer !== e.pointerId) {
            return;
        }
        if (!start.patch) {
            rotate(start.angle + (e.clientX - start.x) / 90);
            return;
        }
        select({ ...start.patch, amount: Math.max(minimum, Math.min(4, Math.round((start.y - e.clientY) / 16))) });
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
    const outline = gesture === 'Stretch' || gesture === 'Join' || gesture === 'Bend';
    return (
        <div className="patch-options">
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
                ? <small>Move the tip up or down on the drawing.</small>
                : (
                    <>
                        <label>
                            <input
                                type="checkbox"
                                checked={mirror}
                                onChange={(e) => change({ ...settings, mirror: e.target.checked })}
                            />Mirror pair
                        </label>
                        <label>
                            <input
                                type="checkbox"
                                checked={protect}
                                onChange={(e) => change({ ...settings, protect: e.target.checked })}
                            />Keep hard edges
                        </label>
                    </>
                )}
        </div>
    );
}
interface ViewProps {
    readonly gesture: ShapeSettings['gesture'];
    readonly editor: ReturnType<typeof useDrag>;
    readonly preview: WorldObject | undefined;
    readonly level: number;
}
function TouchView({ editor, preview, level, gesture }: ViewProps) {
    const { canvas, patch, down, move, release, interrupt, keyboard, angle } = editor;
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
            {preview && (
                <ModelPreview
                    drawing={preview}
                    level={level}
                    paused
                    label="Edited model"
                    yaw={angle.current}
                    light="Day"
                />
            )}
            {patch && (
                <output
                    aria-hidden="true"
                    style={{
                        left: patch.x + (patch.x < 80 ? 54 : -54),
                        top: 'clamp(18px,' + patch.y + 'px,100% - 18px)'
                    }}
                >
                    {gesture === 'Scarf' ? 1 + Math.max(0, amount) : amount > 0 ? '+' + amount : amount}
                </output>
            )}
            {patch && (gesture !== 'Recess' || !preview) && (
                <i
                    style={{
                        left: patch.x,
                        top: patch.y,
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
    const editor = useDrag(props, minimum);
    const { failed, patch, select } = editor;
    const amount = patch?.amount ?? 0;
    const result = useMemo(() => patch ? computeShapePatch(item, source, { ...settings, ...patch }) : item, [
        patch,
        source,
        item,
        settings
    ]);
    const next = typeof result === 'string' ? item : result;
    const base = next.sketch;
    const label = recess ? 'Tap the centre · Drag up to deepen' : settings.gesture === 'Scarf'
        ? 'Tap the neck · Pull to widen'
        : amount > 0
        ? 'Pull ' + amount
        : amount < 0
        ? 'Push ' + Math.abs(amount)
        : 'Drag up or down';
    function setOptions(next: ShapeSettings) {
        if (next.gesture !== settings.gesture && (recess || next.gesture === 'Recess')) {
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
        : notice || (typeof result === 'string' ? result : label + ' · Turn from empty space');
    return { close, item, apply, editor, settings, next, base, message, setOptions, right, minimum, amount, recess };
}
function ShapeDialog(props: ShapeDialogProps) {
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => ref.current?.showModal(), []);
    const { close, item, apply, editor, settings, next, base, message, setOptions, right, minimum, amount, recess } =
        useTouchShape(props);
    const { patch, select } = editor;
    return (
        <dialog className="shape-handle" ref={ref} aria-label="Shape by touch" onCancel={close}>
            <div className="row">
                <button onClick={close}>Cancel</button>
                <button
                    disabled={!patch || amount <= minimum}
                    onClick={() => patch && select({ ...patch, amount: amount - 1 })}
                >
                    {recess ? 'Less' : settings.gesture === 'Scarf' ? 'Narrow' : 'Push'}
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
                <button className="primary" disabled={next === item} onClick={() => apply(next)}>Keep edit</button>
            </div>
            <TouchView
                gesture={settings.gesture}
                editor={editor}
                preview={next === item ? undefined : next}
                level={props.studio.graphics.level}
            />
            <PatchOptions settings={settings} change={setOptions} />
            <footer>
                {recess ? <button onClick={right}>Right side</button> : (
                    <ProfileThumbnail
                        option={{ base, volume: computeVolume(base), profile: 'Soft', cutawayRow: undefined }}
                    />
                )}
                <span role="status">{message}</span>
            </footer>
        </dialog>
    );
}
