import type { Point } from '../creature/clay.ts';
import type { Journey } from './journey.ts';
import {
    computeStrokePoints,
    ring,
    sculpt,
    trace,
    type Stroke
} from './stroke.ts';

interface Motion {
    point: Point;
    timer: number;
}
export function moveStroke(game: Journey, stroke: Stroke, input: Motion) {
    const view = game.view;
    const p = input.point;
    const points = stroke.points;
    const a = points[0];
    const last = points[points.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) < 2) {
        return;
    }
    stroke.points = computeStrokePoints(points, p, 512);
    if (Math.hypot(p.x - a.x, p.y - a.y) > 8) {
        clearTimeout(input.timer);
    }
    if (view.mode === 'draw') {
        trace(stroke.points);
    }
    if (view.mode === 'shape') {
        if (!stroke.anchor) {
            view.yaw = stroke.yaw + (p.x - a.x) * .014;
            return;
        }
        ring(p);
        return sculpt(view, stroke, p);
    }
    if (view.mode === 'play') {
        const start = view.land(a);
        const end = view.land(p);
        view.previewBridge = Math.abs(start.x) > 1.25 && Math.abs(end.x) > 1.25 && start.x * end.x < 0;
        if (Math.abs(start.x) < 1.5 && a.y - p.y > 16) {
            view.previewStones = game.trip.stones + 1;
        }
        else {
            view.previewStones = 0;
        }
        trace(stroke.points);
    }
}
