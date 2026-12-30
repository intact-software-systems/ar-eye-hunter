import {
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import {
    AREA,
    computeVolume,
    MAX_DEPTH
} from '../../drawing/extrusion.ts';
import { computeSpaceStroke, type Section } from '../../drawing/sculpt/space/grid-stroke.ts';
import type { SpaceGuide } from '../../drawing/sculpt/space/space-guide.ts';
import { ProjectionCanvas } from '../../layers/projection/projection-canvas.tsx';
import { focusTool } from '../../parts/selection-draft.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { ModelPreview } from '../tricks/trick-stage.tsx';
import { PlaneSize } from './profile-views.tsx';
import { useDrawingPlane } from './use-drawing-plane.ts';
import type { ShapeDialogProps } from './use-shape-preview.ts';

import './draw-in-space.css';

export function DrawInSpace({ studio, item }: RuleFocus) {
    const [base, open] = useState<WorldObject>();
    return (
        <>
            <button onClick={() => open(item)}>Draw on a grid</button>
            {base && <SpaceDialog studio={studio} item={base} close={() => open(undefined)} />}
        </>
    );
}

function SpaceDialog(props: ShapeDialogProps) {
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => ref.current?.showModal(), []);
    const { item, close } = props;
    const plane = useDrawingPlane(props);
    const { drawing, stroke, error, guide } = plane;
    return (
        <dialog className="space-dialog" aria-label="Draw on a grid" ref={ref} onCancel={close}>
            {guide ? <DrawPath {...props} plane={plane} guide={guide} /> : (
                <>
                    <strong>Draw on a grid</strong>
                    <div className="space-anchor">
                        <ProjectionCanvas
                            side="Anchor"
                            view={drawing}
                            palette={item.sketch.palette}
                            apply={stroke}
                        />
                    </div>
                    {error
                        ? <small role="alert">{error}</small>
                        : <small>Pick a block to start your stroke. Tap or use arrows and Enter.</small>}
                    <button onClick={close}>Cancel</button>
                </>
            )}
        </dialog>
    );
}

interface DrawPathProps extends ShapeDialogProps {
    readonly plane: ReturnType<typeof useDrawingPlane>;
    readonly guide: SpaceGuide;
}
function useTrace({ item, guide, plane }: DrawPathProps) {
    const { preview: released, error: notice, section } = plane;
    const [live, showLive] = useState<WorldObject | string>();
    const dragging = live !== undefined;
    const preview = typeof live === 'string' ? item : live ?? released;
    const error = typeof live === 'string' ? live : !dragging && notice;
    function trace(points: readonly number[] | undefined) {
        if (!points) {
            showLive(undefined);
            return;
        }
        showLive(points.length ? computeSpaceStroke(guide, points, section) : item);
    }
    const highlight = useMemo(() => {
        if (preview === item) {
            return;
        }
        const { cells } = computeVolume(preview.sketch);
        const blocks: number[] = [];
        cells.forEach((ink, block) => {
            if (ink && !guide.volume.cells[block]) {
                blocks.push(block);
            }
        });
        const inks = guide.inks.map((ink, i) =>
            ink <= 2 && cells[guide.blocks[i]] && !guide.volume.cells[guide.blocks[i]] ? 5 : ink
        );
        return { tool: { ...focusTool(item.id), blocks }, view: { ...guide, inks } };
    }, [preview, item, guide]);
    return { trace, preview, error, dragging, highlight };
}

function PlaneActions({ guide, plane }: DrawPathProps) {
    const { clear, set, select } = plane;
    return (
        <div className="space-actions">
            <button
                onClick={() => {
                    clear();
                    set(undefined);
                }}
            >
                Move start point
            </button>
            {(['Up', 'Across'] as const).map((axis) => (
                <button
                    key={axis}
                    aria-pressed={guide.axis === axis}
                    onClick={() => select(guide.blocks[guide.anchor], axis)}
                >
                    {axis}
                </button>
            ))}
            <PlaneSize />
        </div>
    );
}
function DrawPath(props: DrawPathProps) {
    const { item, studio, close, guide, plane } = props;
    const { anchor, maxDepth, shiftDepth } = plane;
    const depthControls = maxDepth > anchor && plane.preview !== item
        ? (
            <>
                <button aria-label="Closer in" disabled={maxDepth <= anchor + 1} onClick={() => shiftDepth(-1)}>
                    In −
                </button>
                <button aria-label="Further out" disabled={maxDepth >= MAX_DEPTH - 1} onClick={() => shiftDepth(1)}>
                    Out +
                </button>
            </>
        )
        : undefined;

    const { preview: released, stroke, apply, clear, section, choose } = plane;
    const { trace, preview, error, dragging, highlight } = useTrace(props);
    const [angle, turn] = useState(0);
    return (
        <>
            <PlaneActions {...props} />
            <DepthPlane
                section={section}
                choose={choose}
                controls={depthControls}
                dragging={dragging}
                guide={highlight?.view ?? guide}
                stroke={stroke}
                preview={trace}
            />
            <div className="space-model">
                <ModelPreview
                    tool={highlight?.tool}
                    label="Space preview"
                    drawing={preview}
                    level={studio.graphics.level}
                    light="Day"
                    paused
                    yaw={angle - Math.PI / 3}
                />
            </div>
            {error
                ? <small role="alert">{error}</small>
                : <SpaceHint guide={guide} blocks={highlight?.tool.blocks} />}
            <div className="space-actions">
                <button onClick={() => turn(angle + Math.PI / 4)}>Turn view</button>
                <button onClick={clear} disabled={dragging || (!error && preview === item)}>Clear</button>
                <button onClick={close}>Cancel</button>
                <button
                    className="primary"
                    disabled={dragging || released === item}
                    onClick={() => apply(released)}
                >
                    Apply
                </button>
            </div>
        </>
    );
}
interface PlaneProps {
    readonly controls: React.ReactNode;
    readonly section: Section;
    readonly choose: (section: Section) => void;
    readonly dragging: boolean;
    readonly guide: SpaceGuide;
    readonly stroke: (points: number[]) => void;
    readonly preview: (points: readonly number[] | undefined) => void;
}
function useAcrossGrid({ axis, width, height, blocks, anchor }: SpaceGuide) {
    // The canvas binds a gesture to these blocks. Only the inks change during a stroke.
    return useMemo(() => {
        if (axis !== 'Across') {
            return;
        }
        // Display left to right while storing the path in depth-first order.
        const toPath = (cell: number) => cell % height * width + Math.floor(cell / height);
        return {
            toPath,
            start: anchor % width * height + Math.floor(anchor / width),
            blocks: blocks.map((_, i) => blocks[toPath(i)])
        };
    }, [axis, width, height, blocks, anchor]);
}

function DepthPlane({ controls, guide, stroke, preview, section, choose, dragging }: PlaneProps) {
    const across = useAcrossGrid(guide);
    const view = across
        ? {
            width: guide.height,
            height: guide.width,
            blocks: across.blocks,
            inks: guide.inks.map((_, i) => guide.inks[across.toPath(i)])
        }
        : guide;
    const palette = ['#19344b', '#244662', '#7793a7', '#ffca56', '#62f8cf'].map((colour) => ({
        ...guide.item.sketch.palette[0],
        colour
    }));
    return (
        <div className="space-plane">
            <strong>
                {controls && !dragging ? controls : across ? 'Back ↓ Front' : 'Back → Front'}
                <select
                    aria-label="Stroke shape"
                    value={section}
                    disabled={dragging}
                    onChange={(event) => choose(event.target.value as Section)}
                >
                    <option>Line</option>
                    <option>Ribbon</option>
                    <option>Taper</option>
                </select>
            </strong>
            <div>
                <ProjectionCanvas
                    key={guide.axis}
                    side="Depth"
                    trace
                    start={across?.start ?? guide.anchor}
                    view={view}
                    palette={palette}
                    apply={across ? (points) => stroke(points.map(across.toPath)) : stroke}
                    preview={across ? (points) => preview(points?.map(across.toPath)) : preview}
                />
            </div>
            <small>
                {across ? 'Left → Right' : '↑ Up · Down ↓'}
            </small>
        </div>
    );
}

function SpaceHint({ guide, blocks }: { guide: SpaceGuide; blocks?: readonly number[]; }) {
    const remaining = MAX_DEPTH - 1 - guide.anchor % MAX_DEPTH;
    if (blocks?.length) {
        const depth = Math.floor(Math.max(...blocks) / AREA) + 1;
        return (
            <small role="status">
                {blocks.length} new {blocks.length === 1 ? 'block' : 'blocks'} · Out to{' '}
                {depth}. Uses the starting colour. Redraw to replace.
            </small>
        );
    }
    return (
        <small role="status">
            {remaining
                ? remaining + ' steps out. Drag ' + (guide.axis === 'Up' ? 'right' : 'down') +
                    ' from gold or use Space, arrows and Enter.'
                : 'Full depth. Draw along an edge or reduce thickness first.'}
        </small>
    );
}
