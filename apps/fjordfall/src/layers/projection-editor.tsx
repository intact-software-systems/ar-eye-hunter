import { Redo2, Undo2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { Swatches } from '../drawing/drawing-tools.tsx';
import { FaceFinish } from '../materials/surface-editor.tsx';
import { brushTexture, directions, textures, type TextureBrush } from '../materials/texture-brush.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { editProjection, projectBlocks, resolveDrawingSide, sides, type ProjectionEdit } from './block-projections.ts';
import { ProjectionCanvas, type FaceSelection, type ProjectionSample } from './projection-canvas.tsx';
import { texturePreview } from './texture-preview.ts';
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

type ViewTool = ProjectionEdit['action'] | 'Finish' | 'Texture';

const strokeHint = 'Tap or drag on a view. Use arrows and Enter for one block.';
const toolHints: Record<ViewTool, string> = {
    Finish: 'Pick one face. Tap a block or use arrows and Enter.',
    Face: 'Paint only the side you see.',
    'Clear face': 'Tap a painted side to reveal the block underneath.',
    Paint: strokeHint,
    Texture: 'Drag to set the grain, or tap to use the chosen direction.',
    Raise: strokeHint,
    Pull: 'Tap or drag to round out the side you see.',
    Taper: 'Brush the near side thinner. The far side stays put.',
    Remove: strokeHint
};

function Views({ studio, item }: Props) {
    const [action, choose] = useState<ViewTool>('Paint');
    const [brush, setBrush] = useState<TextureBrush>({ style: 'Fur', direction: 'Down' });
    const [selection, select] = useState<FaceSelection>();
    const erase = action === 'Clear face';
    const [issue, notify] = useState('');
    const views = useMemo(() => projectBlocks(item), [item]);
    const { ink } = studio.snapshot();
    function texture(side: typeof sides[number], points: readonly number[]) {
        return brushTexture(item, views[side], { ...brush, points, source: studio.snapshot().draftSource });
    }
    function sample(side: typeof sides[number], points: readonly number[]) {
        const point = points[points.length - 1];
        if (action === 'Finish') {
            return { cursor: views[side].blocks[point] >= 0 ? point : -1 };
        }
        const result = texture(side, points);
        return typeof result === 'string'
            ? { cursor: point }
            : { cursor: -1, texture: texturePreview(result, views[side]) };
    }
    function apply(side: typeof sides[number], points: number[]) {
        if (studio.selection !== item) {
            return;
        }
        if (action === 'Finish') {
            const view = views[side];
            const point = points[points.length - 1];
            const block = view.blocks[point];
            const locked = item.parts?.find((part) => (part.locked || part.hidden) && part.blocks.includes(block));
            if (block < 0 || locked) {
                notify(locked ? 'Unlock or show ' + locked.name + ' first.' : 'Choose a visible block.');
                return;
            }
            notify('');
            select({ side, view, point });
            return;
        }
        const result = action === 'Texture'
            ? texture(side, points)
            : editProjection(item, views[side], { points, action, ink, source: studio.snapshot().draftSource });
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
        const { revision, notice } = studio.snapshot();
        notify(changed || revision?.before === item ? '' : notice || 'Cannot change these blocks.');
    }
    return (
        <>
            <ProjectionHistory studio={studio} count={views.Front.volume.count} notify={notify} />
            <ProjectionTools
                studio={studio}
                action={erase ? 'Face' : action}
                erase={erase}
                choose={choose}
                notify={notify}
            />
            {action === 'Texture' && (
                <TextureControls
                    brush={brush}
                    change={(next) => {
                        setBrush(next);
                        notify('');
                    }}
                />
            )}
            <small role="status">
                {issue || toolHints[action]}
            </small>
            <ProjectionGrid
                item={item}
                views={views}
                apply={apply}
                sample={action === 'Texture' || action === 'Finish' ? sample : undefined}
            />
            {selection && <FaceFinish {...selection} item={item} studio={studio} dismiss={() => select(undefined)} />}
        </>
    );
}

interface TextureProps {
    readonly brush: TextureBrush;
    readonly change: (brush: TextureBrush) => void;
}

function TextureControls({ brush, change }: TextureProps) {
    return (
        <div className="texture-controls">
            <select
                aria-label="Brush texture"
                value={brush.style}
                onChange={(e) => change({ ...brush, style: textures[e.target.selectedIndex] })}
            >
                {textures.map((style) => <option key={style}>{style}</option>)}
            </select>
            <select
                aria-label="Tap direction"
                value={brush.direction}
                onChange={(e) => change({ ...brush, direction: directions[e.target.selectedIndex] })}
            >
                {directions.map((direction) => <option key={direction}>{direction}</option>)}
            </select>
        </div>
    );
}

interface ProjectionHistoryProps {
    readonly studio: Studio;
    readonly count: number;
    readonly notify: (issue: string) => void;
}
function ProjectionHistory({ studio, count, notify }: ProjectionHistoryProps) {
    function history(redo: boolean) {
        studio.history(redo);
        notify('');
    }
    return (
        <div className="row view-history">
            <strong>{count} blocks</strong>
            <button aria-label="Undo edit" disabled={!studio.canUndo} onClick={() => history(false)}>
                <Undo2 />
            </button>
            <button aria-label="Redo edit" disabled={!studio.canRedo} onClick={() => history(true)}>
                <Redo2 />
            </button>
            <button className="primary" onClick={(e) => e.currentTarget.closest('dialog')?.close()}>Done</button>
        </div>
    );
}

interface ProjectionToolsProps {
    readonly studio: Studio;
    readonly action: ViewTool;
    readonly erase: boolean;
    readonly choose: (action: ViewTool) => void;
    readonly notify: (issue: string) => void;
}

function ProjectionTools({ studio, action, erase, choose, notify }: ProjectionToolsProps) {
    return (
        <>
            <div className="projection-tools">
                {(['Paint', 'Face', 'Finish', 'Texture', 'Pull', 'Taper', 'Raise', 'Remove'] as const).map((tool) => (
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
    readonly sample?: (side: typeof sides[number], points: readonly number[]) => ProjectionSample;
    readonly item: WorldObject;
    readonly views: ReturnType<typeof projectBlocks>;
    readonly apply: (side: typeof sides[number], points: number[]) => void;
}

function ProjectionGrid({ item, views, apply, sample }: ProjectionGridProps) {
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
                            texture={texturePreview(item, views[side])}
                            sample={sample && ((points) => sample(side, points))}
                            apply={(points) => apply(side, points)}
                        />
                    </div>
                </section>
            ))}
        </div>
    );
}
