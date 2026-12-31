import { idea } from '../living-clay/assist/inspiration.ts';
import type { Play } from './play.ts';
import { button, pageControls, sketch } from './sketch/page-controls.ts';

const nav = document.querySelector('nav')!;
export function controls(play: Play) {
    nav.replaceChildren();
    document.getElementById('turns')!.replaceChildren();
    const game = play.game;
    const guide = document.querySelector('ellipse')!;
    guide.style.visibility = 'hidden';
    if (game.moving) {
        play.say('Crossing the jetty…');
        return;
    }
    if (play.pending) {
        const label = play.suggestion
            ? 'Keep ' + play.suggestion.name
            : game.islandPreview
            ? 'Raise island'
            : 'Keep shape';
        play.say(game.islandPreview ? 'Pull up or tap Raise island.' : 'Keep this shape or cancel to redraw.');
        button('Cancel', () => play.cancel());
        button(label, () => play.accept(), { primary: true });
        return;
    }
    if (game.sheets) {
        pageControls(play);
        return;
    }
    if (game.canUndo) {
        button('Undo', () => play.undo(), { icon: 'undo', compact: true });
    }
    if (game.book || game.pencil) {
        creating(play);
    }
    else {
        exploring(play);
    }
}
function exploring(play: Play) {
    const { game } = play;
    const crossing = game.shore && !game.onIsland;
    const compact = !!game.shore || !!game.friend;
    if (!crossing) {
        button('Pencil', () => play.togglePencil(), { icon: 'pencil', primary: true });
    }
    if (game.shore) {
        button(crossing ? 'Walk across' : 'Walk home', () => play.walk(), { primary: crossing });
    }
    button('Sketchbook', () => play.toggleBook(), { icon: 'book', compact });
    if (crossing) {
        play.say('Tap your island to walk across.');
    }
    else if (game.awake) {
        play.say(game.shore ? 'Tap the grass to explore together.' : 'Draw a shoreline on the water.');
    }
    else if (game.friend) {
        play.say('Open the sketchbook to continue shaping.');
    }
    else {
        play.say(game.shore ? 'Use the pencil to draw on the island.' : 'Use the pencil to draw an island.');
    }
}
function creating(play: Play) {
    const { game } = play;
    if (game.book) {
        button('Done', () => play.toggleBook());
        button('Pages', () => {
            game.sheets = true;
            play.update();
        }, { icon: 'book' });
    }
    else {
        button('Put away', () => play.togglePencil());
    }
    if (!game.book) {
        button('Sketchbook', () => play.toggleBook(), { icon: 'book', compact: true });
    }
    if (game.friend && (game.book || game.shore)) {
        const proposal = idea(game.friend);
        if (proposal.edits.length) {
            button('Suggest ' + proposal.name, () => play.suggest(), { icon: 'sparkle', compact: true });
        }
        if (!game.awake) {
            button('Bring to life', () => play.wake(), { primary: true });
        }

        play.say(
            game.book
                ? 'Pull an edge. Stroke to paint. Drag beside to turn.'
                : 'Pull an edge. Drag beside it to turn.'
        );
        return;
    }
    const island = game.intent(false) === 'island';
    if (!island) {
        button('Try a sketch', () => play.preview(sketch()));
    }
    play.say(island ? 'Draw a loop on the water.' : 'Draw an outline or a single stroke.');
    const guide = document.querySelector('ellipse')!;
    guide.style.visibility = 'visible';
    guide.setAttribute('cx', '50%');
    guide.setAttribute('cy', '50%');
    guide.setAttribute('rx', island ? '21vmin' : '16vmin');
    guide.setAttribute('ry', island ? '14vmin' : '17vmin');
}
