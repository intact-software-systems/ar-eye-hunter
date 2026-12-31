import type { Point } from '../creature/clay.ts';
import type { Journey } from './journey.ts';
import {
    computeStrokePoints,
    resetTrace,
    ring,
    sculpt,
    trace,
    type Stroke
} from './stroke.ts';

export function moveStroke(game: Journey, stroke: Stroke, point: Point): Stroke {
    const view = game.view;
    const start = stroke.points[0];
    const last = stroke.points.at(-1)!;
    const next = last.x === point.x && last.y === point.y
        ? stroke
        : { ...stroke, points: computeStrokePoints(stroke.points, point, 512) };
    if (view.mode === 'shape') {
        if (!stroke.anchor) {
            view.yaw = stroke.yaw + (point.x - start.x) * .014;
            return next;
        }
        const candidate = sculpt(view, next, stroke.anchor);
        const kind = candidate.edit?.kind;
        if (kind === 'paint') {
            trace(candidate.points, false);
            ring(point, 17);
            game.say('Painting. Pull past the edge to stretch.');
        }
        else {
            resetTrace();
            ring(point, kind === 'press' ? 30 : 23);
            game.say(
                kind === 'press' ? 'Bend now, or lift to press.' : kind === 'bend' ? 'Lift to bend.' : 'Lift to pull.'
            );
        }
        return candidate;
    }
    if (view.mode === 'play') {
        const shore = view.land(start);
        const end = view.land(point);
        view.previewBridge = Math.abs(shore.x) > 1.25 && Math.abs(end.x) > 1.25 && shore.x * end.x < 0;
        view.previewStones = Math.abs(shore.x) < 1.5 && start.y - point.y > 16 ? game.trip.stones + 1 : 0;
    }
    if (view.mode === 'draw' || view.mode === 'play') {
        trace(next.points, view.mode === 'draw');
    }
    return next;
}
