import { action } from '../controls.ts';
import type { Journey } from '../journey.ts';
import { demonstrate, example } from './demonstration.ts';

export function guide(game: Journey) {
    if (game.view.mode === 'draw') {
        game.loopSample?.remove();
        game.choices.hidden = !game.choices.hidden;
        if (!game.choices.hidden && !document.querySelector('polyline')!.hasAttribute('points')) {
            game.say('Trace a loop, then lift your finger.');
        }
        game.choices.replaceChildren(action('Show a loop', () => demonstrate(game)));
        return;
    }
    if (!game.choices.hidden || game.suggestion.length) {
        game.show(game.view.mode);
        return;
    }
    game.choices.replaceChildren();
    game.choices.hidden = false;
    if (game.view.mode === 'play') {
        guideCrossing(game);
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
}

function guideCrossing(game: Journey) {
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
