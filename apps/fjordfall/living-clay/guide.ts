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
        game.say('Draw a bridge, lift stones or give your friend wings.');
        game.choices.append(
            action('Build a bridge', () => game.build('bridge')),
            action('Lift a stone', () => game.build('stone')),
            action('Add wings', () => {
                game.show('shape');
                game.suggest();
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
        game.apply([kind === 'paint' ? { kind, points: [from] } : { kind, from, to }]);
        return;
    }
    controls(game);
    game.say('Touch the clay where you want to start.');
}
