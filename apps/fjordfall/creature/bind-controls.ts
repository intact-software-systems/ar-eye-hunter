import { bindKeys } from './bind-keys.ts';
import { button, element } from './elements.ts';
import { Gestures } from './gesture.ts';
import type { Studio } from './studio.ts';

const paints = [
    ['Coral', '#ef795d'],
    ['Honey', '#ffba3d'],
    ['Jade', '#32ae8e'],
    ['Ocean', '#3786cf'],
    ['Plum', '#9362cd'],
    ['Ink', '#30364d']
];

function palette(studio: Studio) {
    const buttons = paints.map(([name, value]) => {
        const paint = document.createElement('button');
        paint.style.setProperty('--paint', value);
        paint.title = name;
        paint.setAttribute('aria-label', name);
        paint.setAttribute('aria-pressed', String(studio.colour === value));
        paint.onclick = () => {
            studio.colour = value;
            for (const other of buttons) {
                other.setAttribute('aria-pressed', String(paint === other));
            }
        };
        return paint;
    });
    element('paints').replaceChildren(...buttons);
}

function bindPointers(canvas: HTMLCanvasElement, gestures: Gestures) {
    const paper = element('paper');
    const cursor = element('cursor');
    function cancel() {
        cursor.hidden = true;
        for (const id of gestures.contacts) {
            if (id >= 0 && paper.hasPointerCapture(id)) {
                paper.releasePointerCapture(id);
            }
        }
        gestures.cancel();
    }
    function local(event: PointerEvent) {
        const box = paper.getBoundingClientRect();
        return { x: event.clientX - box.left, y: event.clientY - box.top };
    }
    function outside(event: Event) {
        if (gestures.busy && (!paper.contains(event.target as Node) || button('life').contains(event.target as Node))) {
            cancel();
        }
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('click', outside, true);
    paper.oncontextmenu = (event) => event.preventDefault();
    paper.onpointerdown = (event) => {
        if (event.button !== 0 || event.target !== canvas && event.target !== button('grip')) {
            return;
        }
        if (gestures.has(-1)) {
            cancel();
        }
        cursor.hidden = true;
        paper.setPointerCapture(event.pointerId);
        gestures.down(event.pointerId, local(event), event.target !== canvas);
    };
    paper.onpointermove = (event) => gestures.move(event.pointerId, local(event));
    paper.onpointerup = (event) => gestures.up(event.pointerId, local(event));
    paper.onpointercancel = cancel;
    paper.onlostpointercapture = (event) => {
        if (gestures.has(event.pointerId)) {
            cancel();
        }
    };
    canvas.onblur = () => {
        if (gestures.has(-1)) {
            cancel();
        }
        cursor.hidden = true;
    };
    return cancel;
}

export function bindControls(studio: Studio, canvas: HTMLCanvasElement) {
    palette(studio);
    const paper = element('paper');
    const gestures = new Gestures(studio);
    bindKeys(studio, canvas, gestures);
    const cancel = bindPointers(canvas, gestures);
    document.addEventListener('visibilitychange', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('pagehide', (event) => {
        if (!event.persisted) {
            studio.stage.dispose();
        }
    });
    canvas.addEventListener('webglcontextlost', cancel);
    canvas.addEventListener('webglcontextrestored', () => studio.refresh());
    window.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            cancel();
        }
    });

    const resize = new ResizeObserver(() => {
        studio.stage.resize(paper.clientWidth, paper.clientHeight);
        cancel();
    });
    resize.observe(paper);
    studio.stage.resize(paper.clientWidth, paper.clientHeight);
    studio.refresh();
}
