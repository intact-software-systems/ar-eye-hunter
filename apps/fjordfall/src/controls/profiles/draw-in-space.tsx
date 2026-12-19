import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { AREA, computeVolume, MAX_DEPTH } from '../../drawing/extrusion.ts';
import { computeSpaceStroke, spaceGuide, type Section, type SpaceGuide } from '../../drawing/sculpt/space-stroke.ts';
import { projectBlocks, resolveDrawingSide } from '../../layers/block-projections.ts';
import { ProjectionCanvas } from '../../layers/projection-canvas.tsx';
import { focusTool } from '../../parts/selection-draft.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { ModelPreview } from '../trick-stage.tsx';
import { PlaneSize } from './profile-views.tsx';
import { useShapePreview, type ShapeDialogProps } from './use-shape-preview.ts';
import './draw-in-space.css';

export function DrawInSpace({ studio, item }: RuleFocus) {
    const [base, open] = useState<WorldObject>();
    return (
        <>
            <button onClick={() => open(item)}>Draw in space</button>
            {base && <SpaceDialog studio={studio} item={base} close={() => open(undefined)} />}
        </>
    );
}
function useDrawingPlane(props: ShapeDialogProps) {
    const { item } = props;
    const { source, notice: error, report, apply } = useShapePreview(props, 'Draw in space');
    const [guide, set] = useState<SpaceGuide>();
    const [section, change] = useState<Section>('Line');
    const [path, remember] = useState<readonly number[]>([]);
    const [preview, show] = useState(item);
    const drawing = useMemo(() => projectBlocks(item)[resolveDrawingSide(item.forward)], [item]);

    function clear() {
        remember([]);
        show(item);
        report('');
    }
    function select(block: number, axis: SpaceGuide['axis']) {
        if (guide?.axis === axis) {
            return;
        }
        const next = spaceGuide({ item, block, axis, source });
        if (typeof next === 'string') {
            report(next);
            return;
        }
        clear();
        set(next);
    }
    function stroke(points: number[]) {
        if (!guide) {
            if (points.length) {
                select(drawing.blocks[points.at(-1)!], 'Up');
            }
            return;
        }
        remember(points);
        update(guide, points, section);
    }
    function choose(next: Section) {
        change(next);
        if (guide && path.length) {
            update(guide, path, next);
        }
    }
    function update(plane: SpaceGuide, points: readonly number[], shape: Section) {
        const next = computeSpaceStroke(plane, points, shape);
        show(typeof next === 'string' ? item : next);
        report(typeof next === 'string' ? next : '');
    }
    const anchor = guide ? guide.anchor % MAX_DEPTH : 0;
    const maxDepth = path.reduce((max, p) => Math.max(max, p % MAX_DEPTH), anchor);
    function shiftDepth(step: number) {
        // Keep contact points and the open space inside a handle. Move the furthest contour only.
        const shifted = path.map((point) => point % MAX_DEPTH === maxDepth ? point + step : point);
        stroke(shifted);
    }
    const depthControls = maxDepth > anchor && preview !== item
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
    return { drawing, guide, set, preview, error, stroke, apply, clear, select, section, choose, depthControls };
}

function SpaceDialog(props: ShapeDialogProps) {
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => ref.current?.showModal(), []);
    const { item, close } = props;
    const plane = useDrawingPlane(props);
    const { drawing, stroke, error, guide } = plane;
    return (
        <dialog className="space-dialog" aria-label="Draw in space" ref={ref} onCancel={close}>
            {guide ? <DrawPath {...props} plane={plane} guide={guide} /> : (
                <>
                    <strong>Draw in space</strong>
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
                Change anchor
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
    const { preview: released, stroke, apply, clear, section, choose } = plane;
    const { trace, preview, error, dragging, highlight } = useTrace(props);
    const [angle, turn] = useState(0);
    return (
        <>
            <PlaneActions {...props} />
            <DepthPlane
                section={section}
                choose={choose}
                controls={plane.depthControls}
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
    readonly controls: ReturnType<typeof useDrawingPlane>['depthControls'];
    readonly section: Section;
    readonly choose: (section: Section) => void;
    readonly dragging: boolean;
    readonly guide: SpaceGuide;
    readonly stroke: (points: number[]) => void;
    readonly preview: (points: readonly number[] | undefined) => void;
}
function DepthPlane({ controls, guide, stroke, preview, section, choose, dragging }: PlaneProps) {
    const palette = ['#19344b', '#244662', '#7793a7', '#ffca56', '#62f8cf'].map((colour) => ({
        ...guide.item.sketch.palette[0],
        colour
    }));
    return (
        <div className="space-plane">
            <strong>
                {controls && !dragging ? controls : 'Back → Toward you '}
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
                    start={guide.anchor}
                    view={guide}
                    palette={palette}
                    apply={stroke}
                    preview={preview}
                />
            </div>
            <small>
                {guide.axis === 'Up' ? '↑ Up · Down ↓' : '↑ Left · Right ↓'} · Anchor {guide.anchor % MAX_DEPTH + 1}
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
                {depth}. Apply uses the anchor colour. Redraw to replace.
            </small>
        );
    }
    return (
        <small role="status">
            {remaining
                ? remaining + ' steps out. Drag right from gold or use Space, arrows and Enter.'
                : 'Full depth. Draw along an edge or reduce Depth first.'}
        </small>
    );
}
