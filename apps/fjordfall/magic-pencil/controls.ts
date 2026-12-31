import { idea } from '../living-clay/assist/inspiration.ts';
import type { Play } from './play.ts';

const nav = document.querySelector('nav')!;
function button(label: string, run: () => void, style: { primary?: boolean; icon?: string; compact?: boolean; } = {}) {
    const node = document.createElement('button');
    node.ariaLabel = label;
    node.title = label;
    if (style.icon) {
        const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const use = document.createElementNS(icon.namespaceURI, 'use');
        use.setAttribute('href', '#' + style.icon);
        icon.append(use);
        icon.setAttribute('aria-hidden', 'true');
        node.append(icon);
    }
    if (style.compact) {
        node.classList.add('tool');
    }
    else {
        node.append(label);
    }
    if (style.primary) {
        node.classList.add('primary');
    }
    node.onclick = run;
    nav.append(node);
}
export function controls(play: Play) {
    nav.replaceChildren();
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
function sketch() {
    return [
        [-91, -91],
        [-58, -66],
        [-35, -44],
        [0, -49],
        [35, -44],
        [58, -66],
        [91, -91],
        [82, -39],
        [72, -22],
        [89, 4],
        [70, 6],
        [76, 22],
        [47, 30],
        [23, 59],
        [0, 71],
        [-23, 59],
        [-47, 30],
        [-76, 22],
        [-70, 6],
        [-89, 4],
        [-72, -22],
        [-82, -39],
        [-91, -91]
    ].map(([x, y]) => ({ x, y }));
}
