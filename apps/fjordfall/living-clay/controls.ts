import type { Journey } from './journey.ts';
export function action(label: string, run: () => void, primary = false, icon?: string) {
    const node = document.createElement('button');
    node.textContent = icon ?? label;
    node.ariaLabel = label;
    node.title = label;
    node.onclick = run;
    if (primary) {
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
    game.say('Pull out an ear. Hold to bend it.');
    const label = game.awake ? 'Back together' : 'Wake up';
    game.actions.append(
        action('Undo', () => game.undo(), false, '↶'),
        action(
            'Turn',
            () => {
                game.view.yaw += Math.PI / 4;
                game.say('Drag beside your friend to turn.');
            },
            false,
            '⟳'
        ),
        action('Suggest wings', () => game.suggest(), false, '✦'),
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
            : 'Can you reach the flower?'
    );
    if (game.trip.bridge || game.trip.stones) {
        game.actions.append(action(
            'Undo',
            () => {
                game.trip.undo();
                controls(game);
                game.save();
            },
            false,
            '↶'
        ));
    }
    game.actions.append(action('Shape friend', () => game.show('shape')));
    if (route || fly || game.trip.away) {
        game.actions.append(
            action(game.trip.away ? 'Return home' : route ? 'Walk across' : 'Fly across', () => game.cross(), true)
        );
    }
}
