import { Redo2, Undo2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Swatches } from '../drawing/drawing-tools.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { editProjection, projectBlocks, sides, type ProjectionEdit } from './block-projections.ts';
import { ProjectionCanvas } from './projection-canvas.tsx';
import './projections.css';

interface Props {
    readonly studio: Studio;
    readonly item: WorldObject;
}
function Views({ studio, item }: Props) {
    const [action, choose] = useState<ProjectionEdit['action']>('Paint');
    const [erase, clear] = useState(false);
    const [single, expand] = useState('');
    const [issue, notify] = useState('');
    const views = useMemo(() => projectBlocks(item), [item]);
    const { ink } = studio.snapshot();
    function apply(side: typeof sides[number], points: number[]) {
        if (studio.selection !== item) {
            return;
        }
        const result = editProjection(item, views[side], {
            points,
            action: action === 'Face' && erase ? 'Clear face' : action,
            ink
        });
        if (typeof result === 'string') {
            notify(result);
            return;
        }
        if (result === item) {
            notify('Choose a visible block to change.');
            return;
        }
        const changed = result.sketch.depth === item.sketch.depth
            ? studio.paint(result.sketch)
            : studio.reshape(result);
        notify(changed ? '' : studio.snapshot().notice || 'Cannot change these blocks.');
    }
    function history(redo: boolean) {
        studio.history(redo);
        notify('');
    }
    return (
        <>
            <div className="row view-history">
                <strong>{views.Front.volume.count} blocks</strong>
                <button aria-label="Undo edit" disabled={!studio.canUndo} onClick={() => history(false)}>
                    <Undo2 />
                </button>
                <button aria-label="Redo edit" disabled={!studio.canRedo} onClick={() => history(true)}>
                    <Redo2 />
                </button>
                <button className="primary" onClick={(e) => e.currentTarget.closest('dialog')?.close()}>Done</button>
            </div>
            <div className="projection-tools">
                {(['Paint', 'Face', 'Raise', 'Remove'] as const).map((tool) => (
                    <button
                        key={tool}
                        aria-pressed={tool === action}
                        onClick={() => {
                            choose(tool);
                            clear(false);
                            notify('');
                        }}
                    >
                        {tool}
                    </button>
                ))}
            </div>
            {(action === 'Paint' || action === 'Face') && <Swatches studio={studio} />}
            {action === 'Face' && (
                <label>
                    Clear face paint<input
                        type="checkbox"
                        checked={erase}
                        onChange={(event) => {
                            clear(event.target.checked);
                            notify('');
                        }}
                    />
                </label>
            )}
            <small role="status">
                {issue || (action === 'Face'
                    ? erase ? 'Tap a painted side to reveal the block underneath.' : 'Paint only the side you see.'
                    : 'Tap or drag on a view. Use arrows and Enter for one block.')}
            </small>
            <div className="projection-grid" data-single={!!single}>
                {sides.filter((side) => !single || side === single).map((side) => (
                    <section key={side}>
                        <button
                            aria-label={single ? 'All views' : 'Expand ' + side}
                            onClick={() => expand(single ? '' : side)}
                        >
                            {side} {single ? '· All views' : '↗'}
                        </button>
                        <div>
                            <ProjectionCanvas
                                side={side}
                                view={views[side]}
                                palette={item.sketch.palette}
                                apply={(points) => apply(side, points)}
                            />
                        </div>
                    </section>
                ))}
            </div>
        </>
    );
}
export function ProjectionEditor({ studio, item }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [open, setOpen] = useState(false);
    return (
        <>
            <button
                aria-haspopup="dialog"
                onClick={() => {
                    setOpen(true);
                    dialog.current?.showModal();
                }}
            >
                Edit six views
            </button>
            <dialog className="projections" aria-label="Edit six views" ref={dialog} onClose={() => setOpen(false)}>
                {open && <Views studio={studio} item={item} />}
            </dialog>
        </>
    );
}
