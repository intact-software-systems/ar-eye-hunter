import { useMemo, useState } from 'react';

import { MAX_DEPTH } from '../../drawing/extrusion.ts';
import { spaceGuide, type SpaceGuide } from '../../drawing/sculpt/space/space-guide.ts';
import { computeSpaceStroke, type Section } from '../../drawing/sculpt/space/grid-stroke.ts';
import { projectBlocks, resolveDrawingSide } from '../../layers/projection/block-projections.ts';
import { useShapePreview, type ShapeDialogProps } from './use-shape-preview.ts';

export function useDrawingPlane(props: ShapeDialogProps) {
    const { item } = props;
    const { source, notice: error, report, apply } = useShapePreview(props, 'Draw on a grid');
    const [guide, set] = useState<SpaceGuide>();
    const [section, change] = useState<Section>('Line');
    const { path, remember, preview, clear, update } = useStrokePreview(item, report);
    const drawing = useMemo(() => projectBlocks(item)[resolveDrawingSide(item.forward)], [item]);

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
    const depth = createStrokeDepth(guide, path, stroke);
    return {
        drawing,
        guide,
        set,
        preview,
        error,
        stroke,
        apply,
        clear,
        select,
        section,
        choose,
        ...depth
    };
}

interface StrokeDepth {
    readonly anchor: number;
    readonly maxDepth: number;
    readonly shiftDepth: (step: number) => void;
}

function createStrokeDepth(
    guide: SpaceGuide | undefined,
    path: readonly number[],
    stroke: (points: number[]) => void
): StrokeDepth {
    const anchor = guide ? guide.anchor % MAX_DEPTH : 0;
    const maxDepth = path.reduce((max, p) => Math.max(max, p % MAX_DEPTH), anchor);
    function shiftDepth(step: number) {
        // Keep contact points and the open space inside a handle. Move the furthest contour only.
        const shifted = path.map((point) => point % MAX_DEPTH === maxDepth ? point + step : point);
        stroke(shifted);
    }
    return { anchor, maxDepth, shiftDepth };
}

function useStrokePreview(item: ShapeDialogProps['item'], report: (issue: string) => void) {
    const [path, remember] = useState<readonly number[]>([]);
    const [preview, show] = useState(item);
    function clear() {
        remember([]);
        show(item);
        report('');
    }
    function update(plane: SpaceGuide, points: readonly number[], shape: Section) {
        const next = computeSpaceStroke(plane, points, shape);
        show(typeof next === 'string' ? item : next);
        report(typeof next === 'string' ? next : '');
    }
    return { path, remember, preview, clear, update };
}
