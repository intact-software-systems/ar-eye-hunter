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

function direction(key: string) {
    switch (key) {
        case 'ArrowLeft':
            return { x: -1, y: 0 };
        case 'ArrowRight':
            return { x: 1, y: 0 };
        case 'ArrowUp':
            return { x: 0, y: -1 };
        case 'ArrowDown':
            return { x: 0, y: 1 };
    }
}

export function bindControls(studio: Studio, canvas: HTMLCanvasElement) {
    palette(studio);
    const gestures = new Gestures(studio);
    const paper = element('paper');
    const grip = button('grip');
    const cursor = element('cursor');
    let drawing = false;
    let at = { x: 0, y: 0 };
    function cancel() {
        drawing = false;
        cursor.hidden = true;
        gestures.cancel();
    }
    function local(event: PointerEvent) {
        const box = paper.getBoundingClientRect();
        return { x: event.clientX - box.left, y: event.clientY - box.top };
    }
    paper.onpointerdown = (event) => {
        if (event.button !== 0 || event.target !== canvas && event.target !== grip) {
            return;
        }
        if (drawing) {
            cancel();
        }
        cursor.hidden = true;
        paper.setPointerCapture(event.pointerId);
        gestures.down(event.pointerId, local(event), event.target === grip);
    };
    paper.onpointermove = (event) => gestures.move(event.pointerId, local(event));
    paper.onpointerup = (event) => gestures.up(event.pointerId, local(event));
    paper.onpointercancel = cancel;
    paper.onlostpointercapture = (event) => gestures.lost(event.pointerId);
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
    canvas.onblur = () => {
        if (drawing) {
            cancel();
        }
        cursor.hidden = true;
    };
    canvas.onkeydown = (event) => {
        const step = direction(event.key);
        if (!step && event.key !== ' ' && event.key !== 'Enter') {
            return;
        }
        event.preventDefault();
        if (cursor.hidden) {
            at = { x: paper.clientWidth / 2, y: paper.clientHeight / 2 };
        }
        if (step) {
            if (button('turn').getAttribute('aria-pressed') === 'true') {
                studio.turn(step.x * 24, step.y * 24, 1);
                return;
            }
            const distance = event.shiftKey ? 2 : 12;
            at = {
                x: Math.max(0, Math.min(paper.clientWidth, at.x + step.x * distance)),
                y: Math.max(0, Math.min(paper.clientHeight, at.y + step.y * distance))
            };
            if (drawing) {
                gestures.move(-1, at);
            }
        }
        else if (!event.repeat) {
            if (drawing) {
                gestures.up(-1, at);
            }
            else {
                gestures.down(-1, at, false);
            }
            drawing = !drawing;
        }
        cursor.hidden = false;
        cursor.style.left = at.x + 'px';
        cursor.style.top = at.y + 'px';
        cursor.classList.toggle('marking', drawing);
    };
    grip.onkeydown = (event) => {
        const step = direction(event.key);
        if (!step) {
            return;
        }
        event.preventDefault();
        studio.nudge(step);
    };
    const resize = new ResizeObserver(() => {
        studio.stage.resize(paper.clientWidth, paper.clientHeight);
        cancel();
    });
    resize.observe(paper);
    studio.stage.resize(paper.clientWidth, paper.clientHeight);
    studio.refresh();
}
