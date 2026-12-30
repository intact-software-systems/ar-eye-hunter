import './repeat-editor.css';
import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import { PreviewCanvas } from '../../scene/preview-canvas.tsx';
import type { FjordWorld, GroundPoint, WorldObject } from '../fjord-world.ts';
import type { Studio } from '../studio.ts';
import { repeatCreations, repeatModes, type RepeatStroke } from './repeat-creations.ts';
import { RepeatPosition, RepeatSettings } from './repeat-settings.tsx';
import { addPoint, initialStroke, useRepeatStroke } from './use-stroke-editor.ts';

interface RepeatProps {
    readonly item: WorldObject;
    readonly studio: Studio;
}

export interface StrokeControls {
    readonly stroke: RepeatStroke;
    update(patch: Partial<RepeatStroke>): void;
}

export interface StrokeEditor extends StrokeControls {
    readonly scene: React.RefObject<FjordScene | undefined>;
    readonly trail: React.RefObject<SVGPolylineElement | null>;
    readonly drag: React.RefObject<Drag | undefined>;
    reset(): void;
    applyPoints(points: GroundPoint[]): void;
    shift(dx: number, dz: number): void;
}

export interface Drag {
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
            <button aria-haspopup="dialog" onClick={() => setOpen(true)}>Make copies</button>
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
        <dialog ref={dialog} aria-label="Make copies" className="repeat-editor" onCancel={close}>
            <strong>Make copies of {item.group ? 'this group' : item.name}</strong>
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
        report('The world changed. Select Make copies again.');
        return;
    }
    const batch = repeatCreations(world, stroke, () => studio.nextId());
    if (batch.issue || !batch.copies.length) {
        report(batch.issue);
        return;
    }
    if (studio.commit({ ...world, objects: [...world.objects, ...batch.copies] })) {
        if (batch.copies.length > 1) {
            studio.multi(batch.copies.map((copy) => copy.id));
        }
        close();
    }
    else {
        report(studio.snapshot().notice || 'Could not place these copies.');
    }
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
                label="Copy preview"
                rate={0}
                start={preview}
            />
            <svg aria-hidden="true">
                <polyline ref={trail} fill="none" stroke="#83ffd8" strokeWidth="4" strokeLinecap="round" />
            </svg>
        </div>
    );
}
