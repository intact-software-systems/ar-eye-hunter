import type { PointerEvent } from 'react';

import { usePatch } from './use-patch.ts';
import type { ShapeDialogProps } from './use-shape-preview.ts';

export function useDrag(props: ShapeDialogProps, minimum: number, directional: boolean) {
    const editor = usePatch(props, minimum, directional);
    const { patch, select, drag, angle, rotate, pick } = editor;
    function interrupt() {
        if (drag.current) {
            if (editor.view) {
                editor.turn({ yaw: drag.current.angle, pitch: drag.current.pitch });
            }
            else {
                rotate(drag.current.angle);
            }
            select(drag.current.previous);
            drag.current = undefined;
        }
    }
    function down(e: PointerEvent<HTMLCanvasElement>) {
        if (drag.current || !e.isPrimary) {
            interrupt();
            return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left, y = e.clientY - rect.top;
        editor.aim(undefined);
        const next = editor.view ? undefined : pick(x, y, rect);
        drag.current = {
            pointer: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            angle: editor.view ? editor.orientation.yaw : angle.current,
            pitch: editor.orientation.pitch,
            patch: next,
            previous: patch
        };
        if (!editor.view) {
            select(next);
        }
    }
    function move(e: PointerEvent<HTMLCanvasElement>) {
        const start = drag.current;
        if (!start || start.pointer !== e.pointerId) {
            return;
        }
        if (editor.view) {
            editor.turn({
                yaw: start.angle + (e.clientX - start.x) / 90,
                pitch: start.pitch + (e.clientY - start.y) / 90
            });
            return;
        }
        if (!start.patch) {
            if (!directional) {
                rotate(start.angle + (e.clientX - start.x) / 90);
            }
            return;
        }
        select({
            ...start.patch,
            sideways: directional ? Math.max(-6, Math.min(6, Math.round((e.clientX - start.x) / 16))) : 0,
            amount: Math.max(minimum, Math.min(4, Math.round((start.y - e.clientY) / 16)))
        });
    }
    function release(e: PointerEvent<HTMLCanvasElement>) {
        if (drag.current?.pointer === e.pointerId) {
            move(e);
            drag.current = undefined;
        }
    }
    return { ...editor, down, move, release, interrupt };
}
