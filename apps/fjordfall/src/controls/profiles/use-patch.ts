import {
    useEffect,
    useRef,
    useState
} from 'react';
import { Raycaster, Vector2 } from 'three';

import type { SceneHit } from '../../drawing/extrusion.ts';
import { pickSurface } from '../../scene/editing/scene-picking.ts';
import { useStage } from '../tricks/trick-stage.tsx';
import type { ShapeDialogProps } from './use-shape-preview.ts';

export interface Patch {
    readonly hit: SceneHit;
    readonly left: number;
    readonly top: number;
    readonly x: number;
    readonly y: number;
    readonly amount: number;
    readonly sideways: number;
}
interface Drag {
    readonly pointer: number;
    readonly x: number;
    readonly y: number;
    readonly angle: number;
    readonly pitch: number;
    readonly patch: Patch | undefined;
    readonly previous: Patch | undefined;
}
export function usePatch({ studio, item }: ShapeDialogProps, minimum: number, directional: boolean) {
    const { canvas, stage, failed } = useStage(item, studio.graphics.level);
    const [patch, select] = useState<Patch>();
    const drag = useRef<Drag | undefined>(undefined);
    const angle = useRef(0);
    const [view, inspect] = useState(false);
    const [orientation, turn] = useState({ yaw: 0, pitch: .15 });
    const [cursor, aim] = useState<{ x: number; y: number; }>();
    function rotate(yaw: number) {
        angle.current = yaw;
        stage.current?.draw({ lift: .32, yaw, roll: 0 }, 'Day');
    }
    useEffect(() => {
        rotate(directional ? -.24 : 0);
        aim(undefined);
    }, [directional]);
    function keyboard(e: React.KeyboardEvent<HTMLCanvasElement>) {
        const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
        const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
        if ((!dx && !dy) || drag.current) {
            return;
        }
        e.preventDefault();
        if (view) {
            turn({ yaw: orientation.yaw + dx * .25, pitch: orientation.pitch - dy * .25 });
            return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        if (directional && e.shiftKey) {
            const step = Math.min(rect.width, rect.height) / 36;
            const from = cursor ?? patch ?? { x: rect.width / 2, y: rect.height / 2 };
            const x = Math.min(rect.width, Math.max(0, from.x + dx * step));
            const y = Math.min(rect.height, Math.max(0, from.y + dy * step));
            aim({ x, y });
            select(pick(x, y, rect));
            return;
        }
        if (dx && !directional) {
            rotate(angle.current + dx * .25);
            select(undefined);
            return;
        }
        const target = patch ?? (cursor ? pick(cursor.x, cursor.y, rect) : firstSurface(rect));
        if (target && dx) {
            select({ ...target, sideways: Math.max(-6, Math.min(6, target.sideways + dx)) });
        }
        else if (target) {
            select({
                ...target,
                amount: Math.max(minimum, Math.min(4, target.amount - dy))
            });
        }
    }
    function firstSurface(rect: DOMRect) {
        // An arch or a pair of legs can leave the centre ray empty. Only auto-aim the first keyboard edit.
        const x = rect.width / 2;
        const y = rect.height / 2;
        const centre = pick(x, y, rect);
        if (centre) {
            return centre;
        }
        for (const fraction of [.05, .12, .22, .32]) {
            const offset = fraction * Math.min(rect.width, rect.height);
            const nearby = pick(x, y - offset, rect) ?? pick(x - offset, y, rect) ?? pick(x + offset, y, rect) ??
                pick(x, y + offset, rect);
            if (nearby) {
                return nearby;
            }
        }
    }
    function pick(x: number, y: number, rect: DOMRect): Patch | undefined {
        const life = stage.current?.life;
        if (!life) {
            return;
        }
        const ray = new Raycaster();
        ray.setFromCamera(new Vector2(2 * x / rect.width - 1, 1 - 2 * y / rect.height), life.camera);
        const hit = pickSurface(ray, [[item.id, life.model]]);
        return hit
            ? { hit, x, y, left: 100 * x / rect.width, top: 100 * y / rect.height, amount: 0, sideways: 0 }
            : undefined;
    }

    return {
        view,
        inspect,
        orientation,
        turn,
        canvas,
        failed,
        cursor,
        aim,
        directional,
        patch,
        select,
        drag,
        keyboard,
        angle,
        rotate,
        pick
    };
}
