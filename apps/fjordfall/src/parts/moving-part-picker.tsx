import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { AREA, computeVolume, GRID_SIZE, resolveFaceInk } from '../drawing/extrusion.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { movingDetails, movingPart } from './moving-part.ts';
import { createPart, type ObjectPart } from './part-selection.ts';
import { focusTool } from './selection-draft.ts';

interface Choice extends RuleFocus {
    readonly blocks: readonly number[];
    readonly name: string;
}

export function MovingPartPicker(props: Choice) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [id, open] = useState('');
    function start() {
        open(props.studio.nextId());
        dialog.current!.showModal();
    }
    return (
        <>
            <button disabled={!props.blocks.length} onClick={start}>Make it move</button>
            <dialog ref={dialog} aria-label="Moving part" onClose={() => open('')}>
                {id && <MotionChoice {...props} id={id} close={() => dialog.current?.close()} />}
            </dialog>
        </>
    );
}

interface MovingSelection extends Choice {
    readonly id: string;
    readonly close: () => void;
}

function MotionChoice({ studio, item, blocks, id, name, close }: MovingSelection) {
    const [kind, choose] = useState<typeof movingDetails[number]>('Ear');
    const [error, report] = useState('');
    const part = useMemo(() => {
        const selection = createPart({ id, blocks, name: name.trim() || kind, light: item.light });
        return movingPart(item, selection, kind);
    }, [id, item, blocks, kind, name]);
    function keep() {
        if (typeof part === 'string' || studio.selection !== item) {
            return;
        }
        if (studio.update({ ...item, parts: [...item.parts ?? [], part] })) {
            studio.partTool(focusTool(item.id, part));
            close();
        }
        else {
            report(studio.snapshot().notice || 'Cannot attach this part.');
        }
    }
    return (
        <div style={{ display: 'grid', gap: 10 }}>
            <strong>Make it move</strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 6 }}>
                {movingDetails.map((label) => (
                    <button
                        key={label}
                        aria-pressed={kind === label}
                        onClick={() => {
                            choose(label);
                            report('');
                        }}
                    >
                        {label}
                    </button>
                ))}
            </div>
            {typeof part === 'string'
                ? <small role="alert">{part}</small>
                : <PivotPreview key={kind} part={part} item={item} />}
            {error && <small role="alert">{error}</small>}
            <div className="row">
                <button onClick={close}>Cancel</button>
                <button className="primary" disabled={typeof part === 'string'} onClick={keep}>Keep motion</button>
            </div>
        </div>
    );
}

interface Preview {
    readonly part: ObjectPart;
    readonly item: WorldObject;
}

const pivotStyle = {
    position: 'static',
    height: 'auto',
    width: 'min(100%,35dvh)',
    justifySelf: 'center',
    borderRadius: 10
} as const;

function PivotPreview({ part, item }: Preview) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [angle, turn] = useState(0);
    const range = part.clip!.keys[1].rotation[2];
    const min = range === 360 ? 0 : -range;
    const volume = useMemo(() => computeVolume(item.sketch), [item]);
    useLayoutEffect(() => {
        const pen = canvas.current!.getContext('2d')!;
        const selected = new Set(part.blocks);
        const hidden = new Set(item.parts?.filter((entry) => entry.hidden).flatMap((entry) => entry.blocks));
        const step = canvas.current!.width / GRID_SIZE;
        const x = (block: number) => block % GRID_SIZE * step;
        const y = (block: number) => Math.floor(block % AREA / GRID_SIZE) * step;
        const cx = x(part.pivot) + step / 2, cy = y(part.pivot) + step / 2;
        function paint(block: number) {
            const ink = resolveFaceInk(volume, block, 5);
            pen.fillStyle = item.sketch.palette[ink - 1].colour;
            pen.fillRect(x(block), y(block), step, step);
        }
        pen.fillStyle = '#14273b';
        pen.fillRect(0, 0, canvas.current!.width, canvas.current!.height);
        pen.globalAlpha = .55;
        volume.cells.forEach((ink, block) => {
            if (ink && !hidden.has(block) && !selected.has(block)) {
                paint(block);
            }
        });
        pen.globalAlpha = 1;
        pen.save();
        pen.translate(cx, cy);
        pen.rotate(-angle * Math.PI / 180);
        pen.translate(-cx, -cy);
        part.blocks.forEach(paint);
        pen.restore();
        markPivot(pen, { cx, cy, step });
    }, [part, item, angle, volume]);
    return (
        <>
            <canvas
                aria-label="Pivot and angle"
                width={512}
                height={512}
                ref={canvas}
                style={pivotStyle}
            />
            <small>Green dot marks the pivot. {min}° to {range}°. Plays automatically.</small>
            <label>
                Try angle<input
                    aria-label="Try angle"
                    type="range"
                    min={min}
                    max={range}
                    value={angle}
                    onChange={(event) => turn(Number(event.target.value))}
                />
                {angle}°
            </label>
        </>
    );
}

function markPivot(
    pen: CanvasRenderingContext2D,
    { cx, cy, step }: { readonly cx: number; readonly cy: number; readonly step: number; }
) {
    pen.beginPath();
    pen.arc(cx, cy, step, 0, Math.PI * 2);
    pen.fillStyle = '#60edc3';
    pen.fill();
    pen.strokeStyle = '#081a27';
    pen.lineWidth = 3;
    pen.stroke();
}
