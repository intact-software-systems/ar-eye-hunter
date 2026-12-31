import type { Play } from '../play.ts';
const nav = document.querySelector('nav')!;
export function button(
    label: string,
    run: () => void,
    style: { primary?: boolean; icon?: string; compact?: boolean; } = {}
) {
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
    return node;
}

export function pageControls(play: Play) {
    const game = play.game;
    const book = game.sketchbook;
    const page = book.page;
    const turn = (forward: boolean) => {
        if (forward) {
            book.next();
        }
        else {
            book.previous();
        }
        play.view.paper.yaw = -.48;
        play.update(true);
    };
    document.getElementById('page')!.textContent = 'Page ' + book.number;
    const snap = button('Snap', () => {
        book.snap = !book.snap;
        play.update(true);
        play.say(book.snap ? 'Snap on. Try a line, square or circle.' : 'Freehand');
    }, { icon: 'magnet', primary: book.snap });
    snap.setAttribute('aria-pressed', String(book.snap));
    snap.append(book.snap ? ' on' : ' off');
    button('Undo', () => play.undo(), { icon: 'undo' }).disabled = !book.canUndo;
    button('Redo', () => play.redo(), { icon: 'redo' }).disabled = !book.canRedo;
    const eraser = button('Eraser', () => {
        if (play.erasing) {
            play.update();
            return;
        }
        play.erasing = true;
        eraser.setAttribute('aria-pressed', 'true');
        play.say('Tap one part to erase it. Tap the eraser again to cancel.');
    }, { icon: 'eraser' });
    eraser.setAttribute('aria-pressed', 'false');
    eraser.disabled = !page.parts.length;
    const turns = document.getElementById('turns')!;
    if (book.number > 1) {
        turns.append(button('Previous page', () => turn(false), { icon: 'previous', compact: true }));
    }
    if (book.canNext) {
        turns.append(button(book.number < book.record.pages.length ? 'Next page' : 'New page', () => turn(true), {
            icon: book.number < book.record.pages.length ? 'next' : 'new',
            compact: true
        }));
    }
    button('Done', () => play.toggleBook());
    if (!page.parts.length) {
        play.say('Draw one outline for each part.');
        if (game.friend) {
            button('Sculpt', () => {
                game.sheets = false;
                play.update();
            });
        }
        else {
            button('Try a sketch', () => {
                game.sheets = false;
                play.preview(sketch());
            });
        }
        return;
    }
    if (page.solid) {
        button(page.alive ? 'Rest' : 'Bring to life', () => {
            book.wake();
            play.update(true);
        });
        play.say('Drag up for depth. Pull a corner or turn from outside.');
    }
    else {
        play.say('Add another outline or try it in 3D.');
    }
    button(page.solid ? 'Edit lines' : 'Make 3D', () => {
        book.toggle3D();
        play.view.paper.yaw = -.48;
        play.update(true);
    }, { primary: true });
}
export function sketch() {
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
