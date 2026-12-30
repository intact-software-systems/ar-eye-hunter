import { button, element } from './elements.ts';
import type { Gestures } from './gesture.ts';
import type { Studio } from './studio.ts';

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

export function bindKeys(studio: Studio, canvas: HTMLCanvasElement, gestures: Gestures) {
    const cursor = element('cursor');
    const paper = element('paper');
    let at = { x: 0, y: 0 };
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
            if (gestures.has(-1)) {
                gestures.move(-1, at);
            }
        }
        else if (!event.repeat) {
            if (gestures.has(-1)) {
                gestures.up(-1, at);
            }
            else {
                gestures.down(-1, at, false);
                if (event.shiftKey && event.key === 'Enter') {
                    gestures.hold();
                }
            }
        }
        cursor.hidden = false;
        cursor.style.left = at.x + 'px';
        cursor.style.top = at.y + 'px';
        cursor.classList.toggle('marking', gestures.has(-1));
    };

    button('grip').onkeydown = (event) => {
        const step = direction(event.key);
        if (step) {
            event.preventDefault();
            if (!gestures.busy) {
                studio.nudge(step);
            }
        }
    };
}
