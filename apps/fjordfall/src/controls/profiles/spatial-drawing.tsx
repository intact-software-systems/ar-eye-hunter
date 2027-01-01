import {
    Brush,
    Pencil,
    Redo2,
    Rotate3D,
    Spline,
    Undo2,
    X
} from 'lucide-react';
import { useRef, useState } from 'react';

import { AREA, computeVolume } from '../../drawing/extrusion.ts';
import { colourNames, colours } from '../../drawing/palette.ts';
import {
    applySpatialMagic,
    spatialMagic,
    type SpatialMagic
} from '../../drawing/sculpt/space/apply-spatial-magic.ts';
import { createSpaceDrawing } from '../../drawing/sculpt/space/space-guide.ts';
import {
    drawSpatialStroke,
    pullShapes,
    type PullShape,
    type SpatialStroke
} from '../../drawing/sculpt/space/spatial-stroke.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { usePlayDialog } from '../session/use-play-dialog.ts';
import { SpatialCanvas } from './spatial-canvas.tsx';
import type { DrawingSession } from './spatial-input.ts';
import { useShapePreview, type ShapeDialogProps } from './use-shape-preview.ts';

import './spatial-drawing.css';

interface DrawingStep {
    readonly item: WorldObject;
    readonly offset: number;
    readonly strokes: number;
    readonly action?: SpatialMagic;
}

const modes = { Pencil, Brush, Pull: Spline, Turn: Rotate3D };

export function SpatialDrawing({ studio, item }: RuleFocus) {
    const [base, open] = useState<WorldObject>();
    return (
        <>
            <button className="primary" onClick={() => open(item)}>Draw in 3D</button>
            {base && <SpatialDialog studio={studio} item={base} close={() => open(undefined)} />}
        </>
    );
}

function useDrawing(props: ShapeDialogProps) {
    const { source, report, notice, apply } = useShapePreview(props, 'Draw in 3D');
    // Adding blocks preserves the original owners, but a larger volume no longer matches the source layers.
    const [opening] = useState(() => createSpaceDrawing(props.item, source));
    const [mode, choose] = useState<DrawingSession['mode']>('Pencil');
    const [shape, selectShape] = useState<PullShape>('Curl');
    const [ink, paint] = useState(props.studio.snapshot().ink);
    const [history, record] = useState<DrawingStep[]>([{ item: props.item, offset: 0, strokes: 0 }]);
    const [index, select] = useState(0);
    const [drawing, busy] = useState(false);
    const { item, offset, strokes } = history[index];
    const protectedBlock = (block: number) => opening.protectedBlock(block - offset * AREA);

    function finish(stroke: SpatialStroke) {
        const result = drawSpatialStroke(stroke, protectedBlock);
        if (typeof result === 'string') {
            report(result);
            return;
        }
        const shift = stroke.backRoom ? result.sketch.depth - item.sketch.depth : 0;
        record([...history.slice(0, index + 1), { item: result, offset: offset + shift, strokes: strokes + 1 }]);
        step(index + 1);
    }

    function reshape(action: SpatialMagic) {
        const result = applySpatialMagic({ item, volume: computeVolume(item.sketch), protectedBlock }, action);
        if (typeof result === 'string') {
            report(result);
            return;
        }
        record([...history.slice(0, index + 1), { item: result, offset, strokes, action }]);
        step(index + 1);
    }

    function step(next: number) {
        report('');
        select(next);
    }

    const session = { mode, shape, item, offset, ink, finish, busy, report };
    return { session, drawing, notice, apply, index, history, step, reshape, choose, selectShape, paint };
}

function nextAction(mode: DrawingSession['mode'], { strokes, action }: DrawingStep) {
    if (mode === 'Turn') {
        return 'Drag to turn. Pinch or scroll to zoom.';
    }
    if (mode === 'Pull') {
        return 'Pull on paint. Drag empty space to turn.';
    }
    const width = mode === 'Pencil' ? 'thin' : 'thick';
    if (!strokes && !action) {
        return 'Drag for a ' + width + ' line. Choose Turn to rotate. Grid in Shape → Edit details.';
    }
    const progress = action ?? (strokes === 1 ? '1 stroke' : strokes + ' strokes');
    return progress + ' · Apply to keep. Drag to add a ' + width + ' line.';
}

function SpatialDialog(props: ShapeDialogProps) {
    const dialog = usePlayDialog(undefined);
    const drawing = useDrawing(props);
    const { session, notice, index, history, step, apply } = drawing;
    const [lost, unavailable] = useState(false);
    const disabled = drawing.drawing || lost;
    const hint = nextAction(session.mode, history[index]);
    return (
        <dialog ref={dialog} className="spatial-drawing" aria-label="Draw in 3D" onCancel={props.close}>
            <div className="spatial-actions">
                <button onClick={props.close}>Cancel</button>
                <strong>Draw in 3D</strong>
                <button aria-label="Undo" disabled={disabled || !index} onClick={() => step(index - 1)}>
                    <Undo2 aria-hidden="true" />
                </button>
                <button
                    aria-label="Redo"
                    disabled={disabled || index === history.length - 1}
                    onClick={() => step(index + 1)}
                >
                    <Redo2 aria-hidden="true" />
                </button>
                <button className="primary" disabled={disabled || !index} onClick={() => apply(session.item)}>
                    Apply
                </button>
            </div>
            <SpatialCanvas level={props.studio.graphics.level} session={session} unavailable={unavailable} />
            <small role="status" className={notice || lost ? 'warning' : undefined}>
                {lost ? '3D view unavailable. Cancel to return to your model.' : notice || hint}
            </small>
            <DrawingTools {...drawing} />
            <div className="spatial-magic" role="group" aria-label="Magic">
                {spatialMagic.map((name) => (
                    <button
                        key={name}
                        disabled={disabled}
                        onClick={() => drawing.reshape(name)}
                    >
                        {name}
                    </button>
                ))}
            </div>
        </dialog>
    );
}

function DrawingTools({ session, drawing, choose, selectShape, paint }: ReturnType<typeof useDrawing>) {
    const { ink, mode, report } = session;
    return (
        <div className="spatial-tools">
            {(['Pencil', 'Brush', 'Pull', 'Turn'] as const).map((name) => {
                const Icon = modes[name];
                return (
                    <button
                        key={name}
                        disabled={drawing}
                        aria-pressed={mode === name}
                        onClick={() => {
                            report('');
                            choose(name);
                        }}
                    >
                        <Icon aria-hidden="true" />
                        {name}
                    </button>
                );
            })}
            {mode === 'Pull'
                ? (
                    <select
                        aria-label="Pull shape"
                        value={session.shape}
                        disabled={drawing}
                        onChange={(event) => {
                            report('');
                            selectShape(pullShapes[event.currentTarget.selectedIndex]);
                        }}
                    >
                        {pullShapes.map((name) => <option key={name}>{name}</option>)}
                    </select>
                )
                : <StrokeColour ink={ink} drawing={drawing} paint={paint} />}
        </div>
    );
}

interface StrokeColourProps {
    readonly ink: number;
    readonly drawing: boolean;
    readonly paint: (ink: number) => void;
}

function StrokeColour({ ink, drawing, paint }: StrokeColourProps) {
    const selected = (ink - 1) % colours.length;
    const dialog = useRef<HTMLDialogElement>(null);
    const current = useRef<HTMLButtonElement>(null);
    const [preview, show] = useState(selected);
    function open() {
        dialog.current?.showModal();
        current.current?.focus();
    }
    function select(index: number) {
        paint(ink - selected + index);
        dialog.current?.close();
    }
    return (
        <>
            <button
                disabled={drawing}
                aria-label={'Stroke colour · ' + colourNames[selected]}
                aria-haspopup="dialog"
                onClick={open}
            >
                <i style={{ backgroundColor: colours[selected] }} />Colour
            </button>
            <dialog
                ref={dialog}
                className="stroke-colour"
                aria-label="Choose stroke colour"
                onCancel={(event) => event.stopPropagation()}
                onClick={(event) => {
                    if (event.target === event.currentTarget) {
                        event.currentTarget.close();
                    }
                }}
            >
                <div>
                    <strong>{colourNames[preview]}</strong>
                    <button aria-label="Close colours" onClick={() => dialog.current?.close()}>
                        <X />
                    </button>
                    {colourNames.map((name, i) => (
                        <button
                            key={name}
                            ref={selected === i ? current : undefined}
                            aria-pressed={selected === i}
                            aria-label={name}
                            style={{ backgroundColor: colours[i] }}
                            onFocus={() => show(i)}
                            onPointerEnter={() => show(i)}
                            onClick={() => select(i)}
                        />
                    ))}
                </div>
            </dialog>
        </>
    );
}
