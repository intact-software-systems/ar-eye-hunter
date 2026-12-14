import { Redo2, Undo2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { Swatches } from '../drawing/drawing-tools.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { editProjection, projectBlocks, resolveDrawingSide, sides, type ProjectionEdit } from './block-projections.ts';
import { ProjectionCanvas } from './projection-canvas.tsx';
import './projections.css';

interface Props {
    readonly studio: Studio;
    readonly item: WorldObject;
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

function Views({ studio, item }: Props) {
    const [action, choose] = useState<ProjectionEdit['action']>('Paint');
    const erase = action === 'Clear face';
    const [issue, notify] = useState('');
    const views = useMemo(() => projectBlocks(item), [item]);
    const { ink } = studio.snapshot();
    function apply(side: typeof sides[number], points: number[]) {
        if (studio.selection !== item) {
            return;
        }
        const result = editProjection(item, views[side], { points, action, ink });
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
            <ProjectionTools
                studio={studio}
                action={erase ? 'Face' : action}
                erase={erase}
                choose={choose}
                notify={notify}
            />
            <small role="status">
                {issue || (action === 'Face' || erase
                    ? erase ? 'Tap a painted side to reveal the block underneath.' : 'Paint only the side you see.'
                    : 'Tap or drag on a view. Use arrows and Enter for one block.')}
            </small>
            <ProjectionGrid item={item} views={views} apply={apply} />
        </>
    );
}

interface ProjectionToolsProps {
    readonly studio: Studio;
    readonly action: ProjectionEdit['action'];
    readonly erase: boolean;
    readonly choose: (action: ProjectionEdit['action']) => void;
    readonly notify: (issue: string) => void;
}

function ProjectionTools({ studio, action, erase, choose, notify }: ProjectionToolsProps) {
    return (
        <>
            <div className="projection-tools">
                {(['Paint', 'Face', 'Raise', 'Remove'] as const).map((tool) => (
                    <button
                        key={tool}
                        aria-pressed={tool === action}
                        onClick={() => {
                            choose(tool);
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
                            choose(event.target.checked ? 'Clear face' : 'Face');
                            notify('');
                        }}
                    />
                </label>
            )}
        </>
    );
}

interface ProjectionGridProps {
    readonly item: WorldObject;
    readonly views: ReturnType<typeof projectBlocks>;
    readonly apply: (side: typeof sides[number], points: number[]) => void;
}

function ProjectionGrid({ item, views, apply }: ProjectionGridProps) {
    const [single, expand] = useState('');
    const drawingSide = resolveDrawingSide(item.forward);
    return (
        <div className="projection-grid" data-single={!!single}>
            {sides.filter((side) => !single || side === single).map((side) => (
                <section key={side}>
                    <button
                        aria-description={side === drawingSide ? side + ' · Drawing side' : undefined}
                        aria-label={single ? 'All views' : 'Expand ' + side}
                        onClick={() => expand(single ? '' : side)}
                    >
                        <span>{side} {single ? '· All views' : '↗'}</span>
                        {side === drawingSide && <span className="drawing-side">Drawing side</span>}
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
    );
}
