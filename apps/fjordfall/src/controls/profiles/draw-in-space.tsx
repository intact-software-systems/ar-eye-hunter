import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { AREA, computeVolume, MAX_DEPTH } from '../../drawing/extrusion.ts';
import { computeSpaceStroke, spaceGuide, type SpaceGuide } from '../../drawing/sculpt/space-stroke.ts';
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
    const [preview, show] = useState(item);
    const drawing = useMemo(() => projectBlocks(item)[resolveDrawingSide(item.forward)], [item]);

    function clear() {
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
        const next = computeSpaceStroke(guide, points);
        show(typeof next === 'string' ? item : next);
        report(typeof next === 'string' ? next : '');
    }
    return { drawing, guide, set, preview, error, stroke, apply, clear, select };
}

function SpaceDialog(props: ShapeDialogProps) {
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => ref.current?.showModal(), []);
    const { item, studio, close } = props;
    const { drawing, guide, set, preview: released, error: notice, stroke, apply, clear, select } = useDrawingPlane(
        props
    );
    const [live, showLive] = useState<WorldObject | string>();
    const dragging = live !== undefined;
    const preview = typeof live === 'string' ? item : live ?? released;
    const error = typeof live === 'string' ? live : !dragging && notice;
    function trace(points: readonly number[] | undefined) {
        if (!points || !guide) {
            showLive(undefined);
            return;
        }
        showLive(points.length ? computeSpaceStroke(guide, points) : item);
    }
    const [angle, turn] = useState(0);
    const highlight = useMemo(() => {
        if (!guide || preview === item) {
            return;
        }
        const { cells } = computeVolume(preview.sketch);
        const blocks = guide.blocks.filter((block) => cells[block] && !guide.volume.cells[block]);
        const inks = guide.inks.map((ink, i) => ink <= 2 && cells[guide.blocks[i]] ? 5 : ink);
        return { tool: { ...focusTool(item.id), blocks }, view: { ...guide, inks } };
    }, [preview, item, guide]);
    return (
        <dialog className="space-dialog" aria-label="Draw in space" ref={ref} onCancel={close}>
            {guide
                ? (
                    <>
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
                        <DepthPlane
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
                )
                : (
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

interface PlaneProps {
    readonly guide: SpaceGuide;
    readonly stroke: (points: number[]) => void;
    readonly preview: (points: readonly number[] | undefined) => void;
}
function DepthPlane({ guide, stroke, preview }: PlaneProps) {
    const palette = ['#19344b', '#244662', '#7793a7', '#ffca56', '#62f8cf'].map((colour) => ({
        ...guide.item.sketch.palette[0],
        colour
    }));
    return (
        <div className="space-plane">
            <strong>1 · Back → Toward you · {MAX_DEPTH}</strong>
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
