import {
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import {
    computeSilhouette,
    drawingGrid,
    silhouetteTools,
    type SilhouetteEdit
} from '../drawing/sculpt/silhouette.ts';
import { ProjectionCanvas } from '../layers/projection-canvas.tsx';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { useShapePreview, type ShapeDialogProps } from './profiles/use-shape-preview.ts';
import { ModelPreview } from './trick-stage.tsx';
import './reshape.css';

const views = ['Drawing', 'Both', '3D'] as const;
const hints = {
    'Raise patch': 'Tap one patch of colour to make it stand out. Size sets the height.',
    Pinch: 'Tap a waist or drag along its middle to make it narrower.',
    Stretch: 'Start on a block and drag out to make it longer.',
    Bend: 'Drag a tip to curl it. A larger size bends more of the tail.',
    Squash: 'Drag an outside edge inward. The other edge stays still.',
    Curl: 'Drag a tip into a curve. Increase size for a longer tail.',
    Cut: 'Draw a line to slice all the way through.',
    Punch: 'Tap a block to make a round hole all the way through.',
    Join: 'Draw from one block to another. Curve out and back for a handle.'
};

interface ReshapeStart {
    readonly start?: 'Stretch' | 'Bend';
}
export function Reshape({ studio, item, start }: RuleFocus & ReshapeStart) {
    const [base, open] = useState<WorldObject>();
    return (
        <>
            <button onClick={() => open(item)}>{start ?? 'Reshape'}</button>
            {base && <ReshapeDialog start={start} studio={studio} item={base} close={() => open(undefined)} />}
        </>
    );
}

function useReshape(props: ShapeDialogProps & ReshapeStart) {
    const { item } = props;
    const { source, notice: error, report, apply, keepBoth, saving } = useShapePreview(props, 'Reshape');
    const [edit, change] = useState<SilhouetteEdit>({ tool: props.start ?? 'Raise patch', size: 5, points: [] });
    const result = useMemo(() => computeSilhouette(item, edit, source), [item, edit, source]);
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
    function stroke(points: number[]) {
        stage({ ...edit, points });
        if (!points.length) {
            report('Stay inside the drawing board. Try another stroke.');
        }
    }
    return {
        edit,
        stage,
        drawing,
        issue,
        apply,
        stroke,
        saving,
        keepBoth: edit.tool === 'Raise patch' ? keepBoth : undefined
    };
}

function ReshapeDialog(props: ShapeDialogProps & ReshapeStart) {
    const { item, studio, close } = props;
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => ref.current?.showModal(), []);
    const [view, show] = useState<typeof views[number]>('Both');
    const [yaw, turn] = useState(0);
    const { edit, stage, drawing, issue, apply, stroke, saving, keepBoth } = useReshape(props);
    const grid = useMemo(() => drawingGrid(drawing), [drawing]);
    return (
        <dialog
            className="reshape"
            aria-label="Reshape"
            ref={ref}
            inert={saving}
            onCancel={(event) => saving ? event.preventDefault() : close()}
        >
            <ReshapeTools edit={edit} stage={stage} view={view} show={show} />
            <div className="reshape-views" data-view={view}>
                <div className="reshape-input" hidden={view === '3D'}>
                    <ProjectionCanvas
                        key={edit.tool}
                        side="Silhouette"
                        trace={edit.tool !== 'Raise patch'}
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
                        light={edit.tool === 'Raise patch' ? 'Day' : undefined}
                        yaw={edit.tool === 'Raise patch' ? yaw - Math.PI / 3 : yaw}
                    />
                    <button onClick={() => turn(yaw + Math.PI / 4)}>Turn view</button>
                </div>
            </div>
            <small role="status">
                {issue || (drawing === item
                    ? edit.tool === 'Raise patch'
                        ? 'Arrows move. Enter previews the patch.'
                        : 'Arrows move. Space starts a path. Enter previews.'
                    : keepBoth
                    ? 'Apply to change it, or keep both in My library.'
                    : 'Preview. Apply to keep it. A new stroke replaces it.')}
            </small>
            <div className="reshape-actions">
                <button onClick={close}>Cancel</button>
                {keepBoth && (
                    <button onClick={() => keepBoth(drawing, 'Raised')} disabled={saving || drawing === item}>
                        Keep both
                    </button>
                )}
                <button className="primary" onClick={() => apply(drawing)} disabled={saving || drawing === item}>
                    Apply
                </button>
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
