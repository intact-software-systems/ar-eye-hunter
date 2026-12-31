import type { Edit } from './creation.ts';
import type { Journey } from './journey.ts';
import { resetTrace, sculpt, type Stroke } from './stroke.ts';
export function finishStroke(game: Journey, s: Stroke, result: Edit | undefined) {
    const view = game.view;
    const a = s.points[0];
    const p = s.points[s.points.length - 1];
    const tapped = s.points.every((q) => Math.hypot(q.x - a.x, q.y - a.y) < 8);
    const bridge = view.previewBridge;
    const stone = view.previewStones;

    if (view.mode === 'home') {
        game.show('draw');
    }
    else if (view.mode === 'draw') {
        if (!tapped) {
            game.draw(s.points.map((q) => ({ x: q.x, y: -q.y })));
        }
        else {
            game.say('Drag your finger around a loop.');
        }
    }
    else if (view.mode === 'shape' && s.anchor) {
        if (tapped) {
            game.apply([sculpt(view, s, p)]);
            resetTrace();
        }
        else if (result) {
            game.apply([result]);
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
        else if (tapped && s.onFriend) {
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
