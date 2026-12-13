import { useRef, useState, type PointerEvent } from 'react';
import { GRID_SIZE } from '../drawing/extrusion.ts';
import type { Studio } from '../world/studio.ts';
import type { Drawing } from './drawing-layers.ts';
import { selectArea, transformSelection, type Selection } from './drawing-selection.ts';

function inkBounds(grid: readonly number[]) {
    let left = GRID_SIZE, top = GRID_SIZE, right = 0, bottom = 0;
    grid.forEach((ink, i) => {
        if (!ink) {
            return;
        }
        left = Math.min(left, i % GRID_SIZE);
        right = Math.max(right, i % GRID_SIZE);
        top = Math.min(top, Math.floor(i / GRID_SIZE));
        bottom = Math.floor(i / GRID_SIZE);
    });
    return left === GRID_SIZE
        ? selectArea(0, grid.length - 1)
        : selectArea(top * GRID_SIZE + left, bottom * GRID_SIZE + right);
}
function pixel(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const cell = (n: number) => Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(n * GRID_SIZE / rect.width)));
    return cell(event.clientX - rect.left) + GRID_SIZE * cell(event.clientY - rect.top);
}
interface PreviewProps {
    readonly drawing: Drawing;
    readonly area: Selection;
    readonly select: (next: Selection) => void;
}
function Preview({ drawing, area, select }: PreviewProps) {
    const drag = useRef<{ id: number; start: number; before: Selection; } | undefined>(undefined);
    const rotated = area.turns % 2 && area.mode !== 'Erase';
    const erase = area.mode === 'Erase';
    return (
        <svg
            className="selection-preview"
            viewBox="0 0 64 64"
            aria-label="Selection preview"
            onPointerDown={(e) => {
                if (drag.current) {
                    return;
                }
                e.currentTarget.setPointerCapture(e.pointerId);
                const start = pixel(e);
                drag.current = { id: e.pointerId, start, before: area };
                select(selectArea(start, start));
            }}
            onPointerMove={(e) => {
                if (drag.current?.id === e.pointerId) {
                    select(selectArea(drag.current.start, pixel(e)));
                }
            }}
            onPointerUp={(e) => {
                if (drag.current?.id !== e.pointerId) {
                    return;
                }
                select(selectArea(drag.current.start, pixel(e)));
                drag.current = undefined;
            }}
            onLostPointerCapture={(e) => {
                if (drag.current?.id !== e.pointerId) {
                    return;
                }
                select(drag.current.before);
                drag.current = undefined;
            }}
        >
            {drawing.grid.map((ink, i) =>
                ink
                    ? (
                        <rect
                            key={i}
                            x={i % GRID_SIZE}
                            y={Math.floor(i / GRID_SIZE)}
                            width={1}
                            height={1}
                            fill={drawing.palette[ink - 1].colour}
                        />
                    )
                    : null
            )}
            <rect
                x={erase ? area.left : area.x}
                y={erase ? area.top : area.y}
                width={rotated ? area.height : area.width}
                height={rotated ? area.width : area.height}
                fill="#60edc321"
                stroke={erase ? '#fc9168' : '#60edc3'}
                strokeWidth={0.4}
            />
        </svg>
    );
}
interface EditorProps {
    readonly studio: Studio;
    readonly layer: string;
    readonly close: () => void;
}
export function SelectionEditor({ studio, layer, close }: EditorProps) {
    const [base] = useState<{ drawing: Drawing; layer: string; world: string; object: string; }>(() => ({
        drawing: studio.sketch,
        layer,
        world: studio.snapshot().world.id,
        object: studio.snapshot().selected
    }));
    const current = base.drawing.layers?.find((l) => l.id === base.layer);
    const all = inkBounds(current?.grid ?? base.drawing.grid);
    const [area, select] = useState(all);
    const preview = transformSelection(base.drawing, base.layer, area);
    const erase = area.mode === 'Erase';
    const stale = () =>
        studio.sketch !== base.drawing || studio.snapshot().world.id !== base.world ||
        studio.snapshot().selected !== base.object || base.layer !== layer;
    const error = stale() ? 'Drawing changed. Cancel and select again.' : preview.error;
    const changed = preview.drawing.grid.some((n, i) => n !== base.drawing.grid[i]) ||
        preview.drawing.layers?.some((l) => l.id === layer && l.grid.some((n, i) => n !== current?.grid[i]));
    return (
        <>
            <div className="row">
                <strong>{current?.name ?? 'Select area'}</strong>
                <button onClick={() => select(all)}>Select all ink</button>
            </div>
            <small>Drag a box around the part you want to edit.</small>
            <Preview area={area} drawing={preview.drawing} select={select} />
            <div className="selection-controls">
                {(['Move', 'Copy', 'Erase'] as const).map((mode) => (
                    <button
                        key={mode}
                        aria-pressed={area.mode === mode}
                        onClick={() => select({ ...area, mode })}
                    >
                        {mode}
                    </button>
                ))}
            </div>
            {!erase && (
                <>
                    <div className="selection-controls">
                        <button onClick={() => select({ ...area, turns: (area.turns + 1) % 4 })}>Rotate 90°</button>
                        <button aria-pressed={area.flip} onClick={() => select({ ...area, flip: !area.flip })}>
                            Flip
                        </button>
                    </div>
                    <div className="selection-controls">
                        <button aria-label="Left one pixel" onClick={() => select({ ...area, x: area.x - 1 })}>
                            ←
                        </button>
                        <button aria-label="Up one pixel" onClick={() => select({ ...area, y: area.y - 1 })}>↑</button>
                        <button aria-label="Down one pixel" onClick={() => select({ ...area, y: area.y + 1 })}>
                            ↓
                        </button>
                        <button aria-label="Right one pixel" onClick={() => select({ ...area, x: area.x + 1 })}>
                            →
                        </button>
                    </div>
                </>
            )}
            <small role="status">
                {error || (preview.overwrites
                    ? 'Paint to replace · ' + preview.overwrites
                    : area.width + ' × ' + area.height + ' pixels')}
            </small>
            <div className="selection-controls">
                <button onClick={close}>Cancel</button>
                <button
                    className="primary"
                    disabled={!!error || !changed}
                    onClick={() => {
                        if (!stale() && studio.paint(preview.drawing)) {
                            close();
                        }
                    }}
                >
                    {preview.overwrites ? 'Replace paint' : 'Apply selection'}
                </button>
            </div>
        </>
    );
}
