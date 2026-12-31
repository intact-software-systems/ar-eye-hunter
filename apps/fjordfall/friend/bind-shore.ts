import * as THREE from 'three';
import type { Walk } from './walk.ts';

interface Interaction {
    walk: Walk;
    canvas: HTMLCanvasElement;
    hitsFriend: (event: MouseEvent) => boolean;
    edit: () => void;
    tap: (event: MouseEvent) => void;
}

export function bindShore({ canvas, hitsFriend, edit, tap, walk }: Interaction) {
    let hold = 0;
    let held = false;
    const start = new THREE.Vector2();
    const cancel = () => window.clearTimeout(hold);
    canvas.oncontextmenu = (event) => event.preventDefault();
    canvas.onpointerdown = (event) => {
        cancel();
        held = false;
        start.set(event.clientX, event.clientY);
        if (event.isPrimary && event.button === 0 && hitsFriend(event)) {
            hold = window.setTimeout(() => {
                held = true;
                edit();
            }, 450);
        }
    };
    canvas.onpointermove = (event) => {
        if (Math.hypot(start.x - event.clientX, start.y - event.clientY) > 10) {
            cancel();
            held = true;
        }
    };
    canvas.onpointerup = canvas.onpointercancel = canvas.onpointerleave = cancel;
    window.addEventListener('blur', cancel);
    canvas.onclick = (event) => {
        if (!held) {
            tap(event);
        }
    };
    canvas.onkeydown = (event) => {
        const offset = new Map([['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]], ['ArrowUp', [0, -1]], [
            'ArrowDown',
            [0, 1]
        ]]).get(event.key);
        if (offset) {
            event.preventDefault();
            const from = walk.destination;
            walk.go({ x: from.x + offset[0], z: from.z + offset[1] });
        }
        if (event.key === 'Enter') {
            edit();
        }
    };
    return cancel;
}
