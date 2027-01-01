import { useMemo, useState } from 'react';

import {
    computeShapePatch,
    directionalGesture,
    type ShapeSettings
} from '../../drawing/sculpt/shape-patch.ts';
import { shapeHint } from './patch-options.tsx';
import { useDrag } from './use-drag.ts';
import { useShapePreview, type ShapeDialogProps } from './use-shape-preview.ts';

export function useTouchShape(props: ShapeDialogProps) {
    const { item, close } = props;
    const preview = useShapePreview(props, 'Shape by touch');
    const { apply, notice } = preview;
    const [settings, change] = useState<ShapeSettings>({
        gesture: 'Pull / push',
        scarfInk: 4,
        mirror: false,
        protect: false
    });
    const recess = settings.gesture === 'Recess';
    const minimum = recess || settings.gesture === 'Square off' || settings.gesture === 'Scarf' ? 0 : -4;
    const directional = directionalGesture(settings.gesture);
    const editor = useDrag(props, minimum, directional);
    const { failed, patch, select } = editor;
    const amount = patch?.amount ?? 0;
    const { result, inward } = usePatchResult(preview.source, editor, { item, settings });
    const next = typeof result === 'string' ? item : result;
    const base = next.sketch;
    function setOptions(next: ShapeSettings) {
        if (next.gesture !== settings.gesture) {
            select(undefined);
        }
        change(next);
    }
    function right() {
        // The shared stage starts with a 0.24 radian three-quarter turn.
        editor.rotate(-Math.PI / 2 - .24);
        select(undefined);
    }
    const label = shapeHint(settings.gesture, amount, patch?.sideways ?? 0);
    const message = failed
        ? 'Preview unavailable'
        : notice ||
            (typeof result === 'string'
                ? inward ? 'Pull blocked. Try inward or touch another spot.' : result
                : directional
                ? label + ' · Shift + arrows to aim'
                : label);
    return {
        close,
        item,
        apply,
        editor,
        settings,
        next,
        base,
        message,
        setOptions,
        right,
        minimum,
        amount,
        recess,
        inward
    };
}

interface PatchSelection {
    readonly item: ShapeDialogProps['item'];
    readonly settings: ShapeSettings;
}

function usePatchResult(
    source: ReturnType<typeof useShapePreview>['source'],
    { patch }: ReturnType<typeof useDrag>,
    { item, settings }: PatchSelection
) {
    const result = useMemo(() => patch ? computeShapePatch(item, source, { ...settings, ...patch }) : item, [
        patch,
        source,
        item,
        settings
    ]);
    const inward = useMemo(() => {
        if (!patch || patch.amount <= 0 || settings.gesture !== 'Pull / push' || typeof result !== 'string') {
            return false;
        }
        const trial = computeShapePatch(item, source, { ...settings, ...patch, amount: -1 });
        return typeof trial !== 'string' && trial !== item;
    }, [item, source, patch, settings, result]);
    return { result, inward };
}
