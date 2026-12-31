import { idea } from './assist/inspiration.ts';
import type { Journey } from './journey.ts';
export function action(label: string, run: () => void, style: boolean | string = false) {
    const node = document.createElement('button');
    node.textContent = typeof style === 'string' ? style : label;
    node.ariaLabel = label;
    node.title = label;
    node.onclick = run;
    if (style === true) {
        node.className = 'primary';
    }
    return node;
}

export function controls(game: Journey) {
    const mode = game.view.mode;
    game.actions.replaceChildren();
    game.choices.hidden = true;
    game.help.hidden = mode === 'home' || game.following && game.trip.moving;
    if (mode === 'home') {
        game.say('');
        game.actions.append(action('Draw a friend', () => game.show('draw'), true));
    }
    else if (mode === 'draw') {
        game.say('Draw a loop. Any shape!');
        game.actions.append(
            action(game.friend ? 'Go back' : 'Island', () => game.show(game.friend ? 'shape' : 'home')),
            action('Start with a blob', () => game.blob())
        );
    }
    else if (mode === 'shape') {
        shapeControls(game);
    }
    else {
        playControls(game);
    }
}

export function shapeControls(game: Journey) {
    game.say('Pull an edge. Hold to bend.');
    const suggestion = idea(game.friend!);
    const label = game.awake ? 'Back together' : 'Wake up';
    game.actions.append(
        action('Undo', () => game.undo(), '↶'),
        action(
            'Turn',
            () => {
                game.view.yaw += Math.PI / 4;
                game.say('Drag beside your friend to turn.');
            },
            '⟳'
        ),
        ...suggestion.edits.length ? [action('Suggest ' + suggestion.name, () => game.suggest(suggestion), '✦')] : [],
        action(label, () => {
            game.awake = true;
            game.trip.reconcile(!!game.friend?.canFly);
            game.show('play');
            game.celebrate();
            game.save();
        }, true)
    );
}

export function playControls(game: Journey) {
    if (game.trip.moving && game.following) {
        game.say(game.trip.away ? 'Heading home…' : 'Off we go!');
        return;
    }
    const route = game.trip.bridge || game.trip.stones === 3;
    const fly = game.friend?.canFly;
    game.say(
        game.trip.away
            ? 'Tap the meadow to explore.'
            : route || fly
            ? 'Tap the flower across the water.'
            : 'Draw across the water to make a bridge.'
    );
    if (game.trip.bridge || game.trip.stones) {
        game.actions.append(action('Undo', () => game.undo(), '↶'));
    }
    game.actions.append(action('Shape friend', () => game.show('shape')));
    if (route || fly || game.trip.away) {
        game.actions.append(
            action(game.trip.away ? 'Return home' : route ? 'Walk across' : 'Fly across', () => game.cross(), true)
        );
    }
}
