import { useId, useState } from 'react';

import { GRID_SIZE } from '../../drawing/extrusion.ts';
import type { Studio } from '../../world/studio.ts';
import type { Drawing } from '../drawing-layers.ts';
import { inkBounds, transformSelection, type Selection } from './drawing-selection.ts';
import { emptyPart, SelectionPreview, type SelectionMethod } from './selection-preview.tsx';
import './selection-editor.css';

interface EditorProps {
    readonly studio: Studio;
    readonly layer: string;
    readonly close: () => void;
}

interface SelectionProps {
    readonly area: Selection;
    readonly select: (next: Selection) => void;
}

export function SelectionEditor({ studio, layer, close }: EditorProps) {
    const [base] = useState<{ drawing: Drawing; layer: string; world: string; object: string; }>(() => ({
        drawing: studio.sketch,
        layer,
        world: studio.snapshot().world.id,
        object: studio.snapshot().selected
    }));
    const current = base.drawing.layers?.find((candidate) => candidate.id === base.layer);
    const [all] = useState(() => inkBounds(current?.grid ?? base.drawing.grid));
    const [area, select] = useState(all);
    const [method, choose] = useState<SelectionMethod>('Box');
    const preview = transformSelection(base.drawing, base.layer, area);
    const stale = () =>
        studio.sketch !== base.drawing || studio.snapshot().world.id !== base.world ||
        studio.snapshot().selected !== base.object || base.layer !== layer;
    const error = stale() ? 'Drawing changed. Cancel and select again.' : preview.error;
    const changed = preview.drawing.grid.some((ink, i) => ink !== base.drawing.grid[i]) ||
        preview.drawing.layers?.some((candidate) =>
            candidate.id === layer && candidate.grid.some((ink, i) => ink !== current?.grid[i])
        );
    function apply() {
        if (!stale() && studio.paint(preview.drawing)) {
            close();
        }
    }
    return (
        <>
            <MethodButtons method={method} choose={choose} select={select} all={all} />
            <SelectionPreview
                area={area}
                preview={preview}
                select={select}
                method={method}
                grid={current?.grid ?? base.drawing.grid}
            />
            <SelectionControls area={area} select={select} />
            <SelectionFooter
                method={method}
                layer={current?.name}
                error={error}
                changed={!!changed}
                overwrites={preview.overwrites}
                apply={apply}
                close={close}
            />
        </>
    );
}

interface MethodProps {
    readonly method: SelectionMethod;
    readonly choose: (method: SelectionMethod) => void;
    readonly all: Selection;
    readonly select: (area: Selection) => void;
}

function MethodButtons({ method, choose, all, select }: MethodProps) {
    return (
        <div className="selection-controls selection-method">
            {(['Box', 'Lasso', 'Part'] as const).map((name) => (
                <button
                    key={name}
                    aria-pressed={method === name}
                    onClick={() => {
                        choose(name);
                        if (name === 'Part') {
                            select(emptyPart);
                        }
                    }}
                >
                    {name}
                </button>
            ))}
            <button onClick={() => select(all)}>Select all ink</button>
        </div>
    );
}

interface FooterProps {
    readonly method: SelectionMethod;
    readonly layer?: string;
    readonly error: string;
    readonly changed: boolean;
    readonly overwrites: number;
    readonly apply: () => void;
    readonly close: () => void;
}

function SelectionFooter({ method, layer, error, changed, overwrites, apply, close }: FooterProps) {
    const hint = useId();
    return (
        <div className="selection-footer">
            <small role="status" id={hint}>
                {layer && <strong>{layer} ·</strong>}
                {error || (overwrites
                    ? 'Paint to replace · ' + overwrites
                    : !changed
                    ? 'Move, copy or erase to apply a change.'
                    : method === 'Part'
                    ? 'Tap connected paint or use arrows and Enter.'
                    : 'Drag or use Shift + arrows.')}
            </small>
            <div className="selection-controls">
                <button onClick={close}>Cancel</button>
                <button className="primary" aria-describedby={hint} disabled={!!error || !changed} onClick={apply}>
                    {overwrites ? 'Replace paint' : 'Apply selection'}
                </button>
            </div>
        </div>
    );
}

function SelectionControls({ area, select }: SelectionProps) {
    return (
        <div className="drawing-selection-actions">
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
            {area.mode !== 'Erase' && (
                <>
                    <Resize area={area} select={select} />
                    <label className="selection-bend">
                        Bend
                        <input
                            type="range"
                            min={-8}
                            max={8}
                            disabled={area.scaledHeight < 3 && area.scaledWidth < 3}
                            value={area.bend}
                            onChange={(event) => select({ ...area, bend: event.currentTarget.valueAsNumber })}
                        />
                    </label>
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
        </div>
    );
}

function Resize({ area, select }: SelectionProps) {
    return (
        <div className="selection-size">
            {(['Width', 'Height'] as const).map((label, index) => {
                const field = area.turns % 2 === index ? 'scaledWidth' : 'scaledHeight';
                return (
                    <label key={label}>
                        {label}
                        <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={GRID_SIZE}
                            aria-label={label + ' in pixels'}
                            value={Number.isNaN(area[field]) ? '' : area[field]}
                            onChange={(event) => select({ ...area, [field]: event.currentTarget.valueAsNumber })}
                        />
                    </label>
                );
            })}
        </div>
    );
}
