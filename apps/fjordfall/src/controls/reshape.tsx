import {
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { AREA, GRID_SIZE } from '../drawing/extrusion.ts';
import {
    computeSilhouette,
    silhouetteTools,
    type SilhouetteEdit
} from '../drawing/sculpt/silhouette.ts';
import {
    projectBlocks,
    resolveDrawingSide,
    type BlockGrid
} from '../layers/block-projections.ts';
import { ProjectionCanvas } from '../layers/projection-canvas.tsx';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { ModelPreview } from './trick-stage.tsx';
import './reshape.css';

const views = ['Drawing', 'Both', '3D'] as const;
const hints = {
    Pinch: 'Tap a waist or drag along its middle to make it narrower.',
    Stretch: 'Start on a block and drag out to make it longer.',
    Bend: 'Drag a tip to curl it. A larger size bends more of the tail.',
    Cut: 'Draw a line to slice all the way through.',
    Punch: 'Tap a block to make a round hole all the way through.',
    Join: 'Draw from one block to another. Curve out and back for a handle.'
};

export function Reshape({ studio, item }: RuleFocus) {
    const [base, open] = useState<WorldObject>();
    return (
        <>
            <button onClick={() => open(item)}>Reshape</button>
            {base && <ReshapeDialog studio={studio} item={base} close={() => open(undefined)} />}
        </>
    );
}

// Include blank space around the projected model so a stroke can extend past its bounds.
function drawingGrid(item: WorldObject): BlockGrid {
    const side = projectBlocks(item)[resolveDrawingSide(item.forward)];
    const blocks = Array<number>(AREA).fill(-1);
    const inks = Array<number>(AREA).fill(0);
    side.blocks.forEach((block, index) => {
        if (block >= 0) {
            blocks[block % AREA] = block;
            inks[block % AREA] = side.inks[index];
        }
    });
    return { width: GRID_SIZE, height: GRID_SIZE, blocks, inks };
}

interface ReshapeProps extends RuleFocus {
    readonly close: () => void;
}

function useReshape({ studio, item, close }: ReshapeProps) {
    const [edit, change] = useState<SilhouetteEdit>({ tool: 'Pinch', size: 5, points: [] });
    const [error, report] = useState('');
    const result = useMemo(() => edit.points.length ? computeSilhouette(item, edit) : item, [item, edit]);
    const drawing = typeof result === 'string' ? item : result;
    const issue = error ||
        (typeof result === 'string'
            ? result
            : edit.points.length && result === item
            ? 'No change. Try another stroke.'
            : '');
    function stage(next: SilhouetteEdit) {
        report('');
        change(next);
    }
    function apply() {
        const view = studio.snapshot();
        if (
            studio.room || view.mode !== 'Create' || view.draft !== item || view.pending || view.busy ||
            view.revision || view.outline || view.testing
        ) {
            report('Drawing changed. Reopen Reshape.');
            return;
        }
        if (issue || drawing === item) {
            return;
        }
        if (studio.reshape(drawing) || studio.snapshot().revision) {
            close();
        }
        else {
            report(studio.snapshot().notice || 'Could not reshape this drawing.');
        }
    }
    function stroke(points: number[]) {
        stage({ ...edit, points });
        if (!points.length) {
            report('Stay inside the drawing board. Try another stroke.');
        }
    }
    return { edit, stage, drawing, issue, apply, stroke };
}

function ReshapeDialog(props: ReshapeProps) {
    const { item, studio, close } = props;
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => ref.current?.showModal(), []);
    const [view, show] = useState<typeof views[number]>('Both');
    const [yaw, turn] = useState(0);
    const { edit, stage, drawing, issue, apply, stroke } = useReshape(props);
    const grid = useMemo(() => drawingGrid(drawing), [drawing]);
    return (
        <dialog className="reshape" aria-label="Reshape" ref={ref} onCancel={close}>
            <ReshapeTools edit={edit} stage={stage} view={view} show={show} />
            <div className="reshape-views" data-view={view}>
                <div className="reshape-input" hidden={view === '3D'}>
                    <ProjectionCanvas
                        key={edit.tool}
                        side="Silhouette"
                        trace
                        view={grid}
                        palette={item.sketch.palette}
                        apply={stroke}
                    />
                </div>
                <div className="reshape-result" hidden={view === 'Drawing'}>
                    <ModelPreview
                        drawing={drawing}
                        level={studio.graphics.level}
                        label="Reshape preview"
                        paused
                        yaw={yaw}
                    />
                    <button onClick={() => turn(yaw + Math.PI / 4)}>Turn view</button>
                </div>
            </div>
            <small role="status">
                {issue || (drawing === item
                    ? 'Arrows move. Space starts a path. Enter previews.'
                    : 'Preview. Apply to keep it. A new stroke replaces it.')}
            </small>
            <div className="reshape-actions">
                <button onClick={close}>Cancel</button>
                <button className="primary" onClick={apply} disabled={!!issue || drawing === item}>Apply</button>
            </div>
        </dialog>
    );
}

interface ReshapeToolsProps {
    readonly edit: SilhouetteEdit;
    readonly stage: (edit: SilhouetteEdit) => void;
    readonly view: typeof views[number];
    readonly show: (view: typeof views[number]) => void;
}
function ReshapeTools({ edit, stage, view, show }: ReshapeToolsProps) {
    return (
        <>
            <div className="reshape-title">
                {views.map((value) => (
                    <button key={value} aria-pressed={view === value} onClick={() => show(value)}>{value}</button>
                ))}
                <label>
                    <span>Size</span>
                    <select
                        aria-label="Reshape size"
                        value={edit.size}
                        onChange={(event) => stage({ ...edit, size: Number(event.target.value) })}
                    >
                        {[1, 3, 5, 9, 15].map((size) => <option key={size}>{size}</option>)}
                    </select>
                </label>
            </div>
            <div className="reshape-tools">
                {silhouetteTools.map((tool) => (
                    <button
                        key={tool}
                        aria-pressed={edit.tool === tool}
                        onClick={() => {
                            stage({ ...edit, tool, points: [] });
                            if (view === '3D') {
                                show('Both');
                            }
                        }}
                    >
                        {tool}
                    </button>
                ))}
            </div>
            <small>{hints[edit.tool]}</small>
        </>
    );
}
