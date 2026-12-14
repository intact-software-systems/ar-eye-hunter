import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';

import type { FjordScene } from '../scene/fjord-scene.ts';
import { PreviewCanvas } from '../scene/preview-canvas.tsx';
import type { FjordWorld, GroundPoint, WorldObject } from './fjord-world.ts';
import { computeFootprint } from './footprint.ts';
import { repeatCreations, repeatModes, type RepeatStroke } from './repeat-creations.ts';
import type { Studio } from './studio.ts';
import './repeat-editor.css';

interface RepeatProps {
    readonly item: WorldObject;
    readonly studio: Studio;
}

interface StrokeControls {
    readonly stroke: RepeatStroke;
    update(patch: Partial<RepeatStroke>): void;
}

interface StrokeEditor extends StrokeControls {
    readonly scene: React.RefObject<FjordScene | undefined>;
    readonly trail: React.RefObject<SVGPolylineElement | null>;
    readonly drag: React.RefObject<Drag | undefined>;
    reset(): void;
    applyPoints(points: GroundPoint[]): void;
    shift(dx: number, dz: number): void;
}

interface Drag {
    readonly id: number;
    readonly points: GroundPoint[];
    readonly pixels: string[];
}

interface RepeatPreview extends RepeatProps {
    readonly world: FjordWorld;
    readonly editor: StrokeEditor;
    readonly result: ReturnType<typeof repeatCreations>;
}

const hints = {
    Paint: 'Drag a path or tap to add points.',
    Line: 'Drag between two points or tap each end.',
    Scatter: 'Tap to scatter around a centre. Shuffle to try another layout.'
};

export function RepeatButton({ studio, item }: RepeatProps) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button aria-haspopup="dialog" onClick={() => setOpen(true)}>Repeat</button>
            {open && <RepeatEditor key={item.id} studio={studio} item={item} close={() => setOpen(false)} />}
        </>
    );
}

function RepeatEditor({ studio, item, close }: RepeatProps & { close: () => void; }) {
    const { world } = studio.snapshot();
    const dialog = useRef<HTMLDialogElement>(null);
    const [error, report] = useState('');
    const editor = useRepeatStroke(item, report);
    const { stroke, update } = editor;
    const [prefix] = useState(() => crypto.randomUUID());
    const result = useMemo(() => {
        let index = 0;
        return repeatCreations(world, stroke, () => prefix + '_' + (++index));
    }, [world, stroke, prefix]);
    useLayoutEffect(() => {
        dialog.current?.showModal();
    }, []);
    const count = result.copies.length;
    const message = error || result.issue ||
        (count
            ? count + ' new ' + (count === 1 ? 'creation' : 'creations') +
                (result.skipped ? ' · ' + result.skipped + ' blocked spots skipped' : '')
            : 'Draw a stroke to preview copies.');
    return (
        <dialog ref={dialog} aria-label="Repeat creations" className="repeat-editor" onCancel={close}>
            <strong>Repeat {item.group ? 'group' : item.name}</strong>
            <div className="row">
                {repeatModes.map((mode) => (
                    <button
                        key={mode}
                        aria-pressed={stroke.mode === mode}
                        onClick={() => update({ mode, points: mode === 'Line' ? initialStroke(item).points : [] })}
                    >
                        {mode}
                    </button>
                ))}
            </div>
            <small>{hints[stroke.mode]}</small>
            <RepeatView item={item} studio={studio} world={world} result={result} editor={editor} />
            <RepeatSettings stroke={stroke} update={update} />
            <RepeatPosition item={item} editor={editor} />
            <small role="status">{message}</small>
            <div className="row">
                <button onClick={close}>Cancel</button>
                <button
                    className="primary"
                    disabled={!count || !!result.issue}
                    onClick={() => placeCopies({ item, world, studio, stroke, report, close })}
                >
                    {count === 1 ? 'Place 1 copy' : count ? 'Place ' + count + ' copies' : 'Place copies'}
                </button>
            </div>
        </dialog>
    );
}

interface Placement extends RepeatProps {
    readonly world: FjordWorld;
    readonly stroke: RepeatStroke;
    report(error: string): void;
    close(): void;
}

function placeCopies({ item, studio, world, stroke, report, close }: Placement) {
    if (studio.snapshot().world !== world || studio.snapshot().mode !== 'Build' || studio.selection !== item) {
        report('The world changed. Reopen Repeat.');
        return;
    }
    const batch = repeatCreations(world, stroke, () => studio.nextId());
    if (batch.issue || !batch.copies.length) {
        report(batch.issue);
        return;
    }
    if (studio.commit({ ...world, objects: [...world.objects, ...batch.copies] })) {
        close();
    }
    else {
        report(studio.snapshot().notice || 'Could not place these copies.');
    }
}

function initialStroke(item: WorldObject): RepeatStroke {
    const box = computeFootprint(item);
    const spacing = Math.ceil(Math.max(box.width, box.depth) + .4);
    const z = item.z - spacing;
    return {
        source: item.id,
        mode: 'Line',
        points: [{ x: item.x - spacing, z }, { x: item.x + spacing, z }],
        spacing,
        seed: 1,
        radius: 9,
        count: 5
    };
}

function useRepeatStroke(item: WorldObject, report: (error: string) => void): StrokeEditor {
    const scene = useRef<FjordScene | undefined>(undefined);
    const drag = useRef<Drag | undefined>(undefined);
    const trail = useRef<SVGPolylineElement>(null);
    const [stroke, change] = useState(() => initialStroke(item));
    function reset() {
        drag.current = undefined;
        trail.current?.removeAttribute('points');
    }
    function update(patch: Partial<RepeatStroke>) {
        reset();
        report('');
        change({ ...stroke, ...patch });
    }
    function applyPoints(points: GroundPoint[]) {
        if (!points.length) {
            return;
        }
        if (
            points.length === 1 && (stroke.mode === 'Paint' || (stroke.mode === 'Line' && stroke.points.length === 1))
        ) {
            update({ points: [...stroke.points, ...points] });
        }
        else {
            update({ points });
        }
    }
    function shift(dx: number, dz: number) {
        const points = stroke.points.length ? stroke.points : [item];
        update({ points: points.map((p) => ({ x: p.x + dx, z: p.z + dz })) });
    }
    return { scene, drag, trail, stroke, update, applyPoints, reset, shift };
}

function addPoint({ scene, drag, trail, stroke }: StrokeEditor, event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) {
        return;
    }
    const point = scene.current?.ground({ x: event.clientX, z: event.clientY });
    if (!point) {
        return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const pixel = (event.clientX - rect.x) + ',' + (event.clientY - rect.y);
    if (stroke.mode === 'Scatter') {
        active.points.length = 0;
        active.pixels.length = 0;
    }
    if (stroke.mode === 'Line' && active.points.length > 1) {
        active.points.length = 1;
        active.pixels.length = 1;
    }
    const last = active.points.at(-1);
    if (last && Math.hypot(last.x - point.x, last.z - point.z) < .1) {
        return;
    }
    if (active.points.length >= 512) {
        return;
    }
    active.points.push(point);
    active.pixels.push(pixel);
    trail.current?.setAttribute('points', active.pixels.join(' '));
}

function RepeatView({ item, world, studio, editor, result }: RepeatPreview) {
    const { scene, drag, trail, reset, applyPoints } = editor;
    const add = (event: PointerEvent<HTMLDivElement>) => addPoint(editor, event);
    function preview(next: FjordScene) {
        if (scene.current !== next) {
            scene.current = next;
            next.survey({ x: item.x, z: item.z - 4 });
            next.orbit(0, .35, Math.max(1.28, 1.52 / next.aspect));
        }
        next.show([...world.objects, ...result.copies], item.id, {
            ghosts: result.copies.map((o) => o.id),
            invalid: !!result.issue,
            isolated: false
        });
        return () => next.draw();
    }
    function end(event: PointerEvent<HTMLDivElement>) {
        if (drag.current?.id !== event.pointerId) {
            return;
        }
        add(event);
        const { points } = drag.current;
        reset();
        applyPoints(points);
    }
    return (
        <div
            className="repeat-view"
            onPointerDown={(event) => {
                if (event.button !== 0 || !(event.target instanceof HTMLCanvasElement)) {
                    return;
                }
                if (drag.current) {
                    reset();
                    return;
                }
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { id: event.pointerId, points: [], pixels: [] };
                add(event);
            }}
            onPointerMove={add}
            onPointerUp={end}
            onLostPointerCapture={(event) => {
                if (event.pointerId === drag.current?.id) {
                    reset();
                }
            }}
            onPointerCancel={reset}
        >
            <PreviewCanvas
                world={world}
                quality={studio.graphics.choice}
                label="Repeat preview"
                rate={0}
                start={preview}
            />
            <svg aria-hidden="true">
                <polyline ref={trail} fill="none" stroke="#83ffd8" strokeWidth="4" strokeLinecap="round" />
            </svg>
        </div>
    );
}

function RepeatSettings({ stroke, update }: StrokeControls) {
    return (
        <div className="repeat-settings">
            <label>
                Spacing<select value={stroke.spacing} onChange={(e) => update({ spacing: Number(e.target.value) })}>
                    {[.5, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16].map((n) => <option value={n} key={n}>{n} m</option>)}
                </select>
            </label>
            {stroke.mode === 'Scatter' && (
                <>
                    <label>
                        Copies<select
                            value={stroke.count}
                            onChange={(e) => update({ count: Number(e.target.value) })}
                        >
                            {[2, 3, 4, 5, 6, 8, 10, 12, 16, 24].map((n) => <option key={n}>{n}</option>)}
                        </select>
                    </label>
                    <label>
                        Radius<select
                            value={stroke.radius}
                            onChange={(e) => update({ radius: Number(e.target.value) })}
                        >
                            {[3, 6, 9, 12, 16, 24].map((n) => <option value={n} key={n}>{n} m</option>)}
                        </select>
                    </label>
                    <button onClick={() => update({ seed: stroke.seed + 1 })}>Shuffle</button>
                </>
            )}
            <button onClick={() => update({ points: [] })}>Clear stroke</button>
        </div>
    );
}

function RepeatPosition({ item, editor }: { item: WorldObject; editor: StrokeEditor; }) {
    const { shift, scene, applyPoints, stroke } = editor;
    return (
        <>
            <div className="row" aria-label="Adjust position" role="group">
                <button aria-label="Move left" onClick={() => shift(-1, 0)}>←</button>
                <button aria-label="Move forward" onClick={() => shift(0, -1)}>↑</button>
                <button aria-label="Move back" onClick={() => shift(0, 1)}>↓</button>
                <button aria-label="Move right" onClick={() => shift(1, 0)}>→</button>
                <button aria-label="Zoom out" onClick={() => scene.current?.orbit(0, 0, 1.35)}>−</button>
                <button aria-label="Zoom in" onClick={() => scene.current?.orbit(0, 0, .75)}>+</button>
            </div>
            <details>
                <summary>Place by coordinates</summary>
                <form
                    className="repeat-settings"
                    onSubmit={(event) => {
                        event.preventDefault();
                        const data = new FormData(event.currentTarget);
                        applyPoints([{ x: Number(data.get('x')), z: Number(data.get('z')) }]);
                    }}
                >
                    <label>
                        X position<input name="x" type="number" step="any" required defaultValue={item.x} />
                    </label>
                    <label>
                        Z position<input name="z" type="number" step="any" required defaultValue={item.z} />
                    </label>
                    <button type="submit">{stroke.mode === 'Scatter' ? 'Set centre' : 'Add point'}</button>
                </form>
            </details>
        </>
    );
}
