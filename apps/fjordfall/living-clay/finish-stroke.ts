import type { Journey } from './journey.ts';
import type { Stroke } from './stroke.ts';

export function finishStroke(game: Journey, stroke: Stroke) {
    const view = game.view;
    const a = stroke.points[0];
    const p = stroke.points[stroke.points.length - 1];
    const tapped = stroke.points.every((q) => Math.hypot(q.x - a.x, q.y - a.y) < 8);
    const bridge = view.previewBridge;
    const stone = view.previewStones;

    if (view.mode === 'home') {
        game.show('draw');
    }
    else if (view.mode === 'draw') {
        if (!tapped) {
            game.draw(stroke.points.map((q) => ({ x: q.x, y: -q.y })));
        }
        else {
            game.say('Drag your finger around a loop.');
        }
    }
    else if (view.mode === 'shape' && stroke.edit) {
        const edit = stroke.edit;
        if (tapped && edit.kind === 'paint') {
            game.apply([{ kind: 'paint', points: [edit.points[0]] }]);
        }
        else {
            game.apply([edit]);
        }
    }
    else if (view.mode === 'play' && !game.trip.moving) {
        const spot = view.land(p);
        if (bridge) {
            game.build('bridge');
        }
        else if (stone) {
            game.build('stone');
        }
        else if (tapped && stroke.onFriend) {
            game.celebrate();
        }
        else if (tapped && (game.trip.away ? spot.x < -1.25 : spot.x > 1.25)) {
            game.cross();
        }
        else if (tapped) {
            game.trip.walk(spot.x, spot.z);
        }
    }
}
