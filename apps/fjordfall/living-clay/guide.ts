import { action, controls } from './controls.ts';
import type { Edit } from './creation.ts';
import type { Journey } from './journey.ts';
export function guide(game: Journey) {
    if (!game.choices.hidden || game.suggestion.length) {
        game.show(game.view.mode);
        return;
    }
    game.choices.replaceChildren();
    game.choices.hidden = false;
    if (game.view.mode === 'play') {
        const route = game.trip.bridge || game.trip.stones === 3;
        if (game.trip.away || route || game.friend?.canFly) {
            game.choices.hidden = true;
            const crossing = route ? 'Walk across' : 'Fly across';
            game.say(
                game.trip.away
                    ? 'Tap the grass to explore, or choose Return home.'
                    : 'Tap the flower, or choose ' + crossing + '.'
            );
            return;
        }
        game.say('Draw a bridge, lift stones or give your friend wings.');
        game.choices.append(
            action('Build a bridge', () => game.build('bridge')),
            action('Lift a stone', () => game.build('stone')),
            action('Add wings', () => {
                game.show('shape');
                game.suggest({ name: 'wings', edits: game.friend!.wings() });
            })
        );
    }
    else if (game.view.mode === 'shape') {
        game.say('Hold and drag to bend. Hold still to press.');
        game.choices.append(
            action('Grow an ear', () => example(game, 'pull')),
            action('Bend', () => example(game, 'bend')),
            action('Press', () => example(game, 'press')),
            action('Paint a spot', () => example(game, 'paint')),
            action('Draw again', () => game.show('draw'))
        );
    }
    else {
        game.say('Trace a loop, then lift your finger.');
        game.choices.append(action('Show a loop', () => demonstrate(game)));
    }
}

function demonstrate(game: Journey) {
    game.choices.hidden = true;
    const line = document.querySelector('polyline')!;
    const start = performance.now();
    const trace = (now: number) => {
        if (game.view.held || game.view.mode !== 'draw') {
            return;
        }
        const count = game.view.reduced.matches ? 48 : Math.min(48, Math.round((now - start) / 28));
        const r = Math.min(innerWidth, innerHeight) * .21;
        line.setAttribute(
            'points',
            Array.from(
                { length: count },
                (_, i) =>
                    [
                        innerWidth / 2 + r * Math.cos(i * Math.PI / 24),
                        innerHeight / 2 + r * Math.sin(i * Math.PI / 24)
                    ]
                        .join(',')
            ).join(' ')
        );
        if (count < 48) {
            requestAnimationFrame(trace);
        }
    };
    requestAnimationFrame(trace);
}

function example(game: Journey, kind: Edit['kind']) {
    const frame = game.friend!;
    for (let i = 15; i >= -15; i--) {
        const from = frame.front(.21, kind === 'pull' ? i / 16 : .1);
        if (!from) {
            continue;
        }
        const to = { ...from };
        if (kind === 'pull') {
            Object.assign(to, { y: 1.53, x: .55 });
        }
        if (kind === 'bend') {
            to.x += .28;
        }
        if (kind === 'press') {
            to.z -= .16;
        }
        const edit: Edit = kind === 'paint' ? { kind, points: [from] } : { kind, from, to };
        const hints = {
            pull: 'Drag out from the edge.',
            bend: 'Hold, then drag sideways.',
            press: 'Hold still, then lift.',
            paint: 'Tap to paint a spot.'
        };
        const edits = [edit];
        game.view.settle();
        game.suggest({ name: kind === 'pull' ? 'ear' : kind === 'paint' ? 'spot' : kind, edits }, hints[kind]);
        if (game.suggestion === edits && !game.view.reduced.matches) {
            animateExample(game, edits);
        }
        return;
    }
    controls(game);
    game.say('Touch the clay where you want to start.');
}

function animateExample(game: Journey, edits: Edit[]) {
    const halo = document.querySelector('circle')!;
    const edit = edits[0];
    const from = edit.kind === 'paint' ? edit.points[0] : edit.from;
    const to = edit.kind === 'paint' ? from : edit.to;
    const start = performance.now();
    game.refresh();
    let step = -1;
    function show(now: number) {
        if (game.suggestion !== edits) {
            return;
        }
        const elapsed = now - start;
        const hold = edit.kind === 'bend' || edit.kind === 'press' ? 420 : 140;
        const amount = Math.min(1, Math.max(0, (elapsed - hold) / 600));
        const p = {
            x: from.x + (to.x - from.x) * amount,
            y: from.y + (to.y - from.y) * amount,
            z: from.z + (to.z - from.z) * amount
        };
        halo.style.visibility = 'visible';
        halo.setAttribute('cx', String(innerWidth / 2 + p.x * game.view.scale));
        halo.setAttribute('cy', String(innerHeight / 2 - p.y * game.view.scale));
        halo.setAttribute('r', String(14 + 10 * Math.min(1, elapsed / hold)));
        if (amount > 0 && Math.floor(amount * 10) !== step) {
            step = Math.floor(amount * 10);
            game.preview(edit.kind === 'paint' ? edit : { ...edit, to: p });
        }
        if (amount < 1) {
            requestAnimationFrame(show);
        }
        else {
            halo.style.visibility = 'hidden';
        }
    }
    requestAnimationFrame(show);
}
