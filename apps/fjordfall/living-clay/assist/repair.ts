import type { Point } from '../../creature/clay.ts';
import { action } from '../controls.ts';
import { Creation } from '../creation.ts';
import type { Journey } from '../journey.ts';

// Each half of the convex hull follows only outward turns.
function chain(points: Point[]) {
    const edge: Point[] = [];
    for (const p of points) {
        while (edge.length >= 2) {
            const a = edge[edge.length - 2], b = edge[edge.length - 1];
            if ((b.x - a.x) * (p.y - a.y) > (b.y - a.y) * (p.x - a.x)) {
                break;
            }
            edge.pop();
        }
        edge.push(p);
    }
    edge.pop();
    return edge;
}

export function outerShape(stroke: readonly Point[]) {
    if (stroke.length < 3 || stroke.length > 512) {
        return;
    }
    const sorted = [...stroke].sort((a, b) => a.x - b.x || a.y - b.y);
    const hull = [...chain(sorted), ...chain(sorted.reverse())];
    if (hull.length < 3) {
        return;
    }
    return Creation.draw([...hull, hull[0]]);
}

export function recover(game: Journey, stroke: Point[]) {
    const puff = Creation.draw(stroke, true);
    const repaired = puff ?? outerShape(stroke);
    game.actions.replaceChildren(action('Try again', () => game.show('draw')));
    if (!repaired) {
        game.say('Draw a wider loop, or start with a blob.');
        game.actions.append(action('Start with a blob', () => game.blob(), true));
        return;
    }
    game.say(puff ? 'Turn this line into a body?' : 'Try the outside edge of your drawing?');
    game.actions.append(action(puff ? 'Puff up' : 'Try outer shape', () => confirmShape(game, repaired, stroke), true));
}

export function confirmShape(game: Journey, next: Creation, sketch?: Point[]) {
    game.show('shape', next);
    game.say(game.friend ? 'Replace your friend with this one?' : 'Keep this shape?');
    game.actions.replaceChildren();
    game.help.hidden = true;
    game.choices.hidden = false;
    game.choices.replaceChildren();
    if (sketch) {
        game.choices.append(action('Back to sketch', () => {
            game.show('draw');
            document.querySelector('polyline')!.setAttribute(
                'points',
                sketch.map((p) => p.x + ',' + (-p.y)).join(' ')
            );
            recover(game, sketch);
        }));
    }
    if (game.friend) {
        game.choices.append(action('Keep original', () => game.show('shape'), true));
    }
    game.choices.append(action(game.friend ? 'Replace friend' : 'Keep shape', () => game.keep(next), !game.friend));
}
