import type { Point } from './clay.ts';
import type { Creature, Limb } from './sketchbook.ts';
import type { Stage } from './stage.ts';
import './lesson.css';

type Step = 'loop' | 'ear' | 'pull';
type Projection = Pick<Stage, 'screen' | 'hit' | 'grip'>;
interface LessonDrawing {
    readonly body: Creature;
    readonly stage: Projection;
    readonly selected: Limb | undefined;
}

const instructions = {
    loop: '1/3 Draw a loop',
    ear: '2/3 Draw an ear from the body',
    pull: '3/3 Pull the tip'
};
const paths = {
    loop: 'M0 0 C-92 -10 -102 126 1 119 C102 121 89 -8 0 0Z',
    ear: 'M0 0 Q35 -45 19 -84',
    pull: 'M0 0 Q4 -33 39 -52 M21 -52 L39 -52 L34 -34'
};
const bunnyPicture = `<svg viewBox="0 0 62 56" aria-hidden="true">
    <path fill="#fa9472" d="M15 26Q2 4 12 3T25 21L35 20Q42 -1 51 6T45 26C63 63 -2 62 15 26Z"/>
    <path stroke="#fff5d9" stroke-width="4" d="M19 21L13 10M42 20L47 11"/>
    <path stroke-width="5" d="M23 34v1M38 34v1"/>
    <path d="M27 41q4 5 8 0"/>
</svg>`;

export class Lesson {
    private readonly paper: HTMLElement;
    private readonly controls: HTMLElement;
    private readonly changed: () => void;
    private readonly overlay = document.createElement('div');
    private readonly instruction = document.createElement('span');
    private readonly trace = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    private step?: Step;
    private drawing?: LessonDrawing;

    constructor(paper: HTMLElement, controls: HTMLElement, changed: () => void) {
        this.paper = paper;
        this.controls = controls;
        this.changed = changed;
        controls.hidden = true;
        controls.classList.add('lesson-controls');
        this.overlay.className = 'lesson-trace';
        this.instruction.setAttribute('role', 'status');
        this.trace.setAttribute('role', 'img');
        this.overlay.append(this.trace, this.instruction);
    }

    get active() {
        return !this.controls.hidden;
    }

    open() {
        this.controls.hidden = false;
        this.step = undefined;
        this.overlay.remove();
        const bunny = createButton('Bunny', () => this.show('loop'));
        bunny.insertAdjacentHTML('afterbegin', bunnyPicture);
        this.controls.replaceChildren(bunny, createButton('Exit guide', () => this.close()));
        this.changed();
        bunny.focus();
    }

    close() {
        this.overlay.remove();
        this.controls.hidden = true;
        this.controls.replaceChildren();
        this.step = undefined;
        this.drawing = undefined;
        this.changed();
    }

    update(body: Creature, stage: Projection, selected?: Limb) {
        if (!this.active) {
            return;
        }
        this.drawing = { body, stage, selected };
        if (this.step) {
            this.draw(this.step, this.drawing);
        }
    }

    private show(step: Step) {
        this.step = step;
        this.paper.append(this.overlay);
        const advance = () => {
            if (step === 'pull') {
                this.close();
            }
            else {
                this.show(step === 'loop' ? 'ear' : 'pull');
            }
        };
        const next = createButton(step === 'pull' ? 'Done' : 'Next', advance);
        this.controls.replaceChildren(
            createButton('Exit guide', () => this.close()),
            createButton('Replay', () => this.show('loop')),
            createButton('Skip', advance),
            next
        );
        if (this.drawing) {
            this.draw(step, this.drawing);
        }
        next.focus();
    }

    private draw(step: Step, drawing: LessonDrawing) {
        const scale = Math.min(this.paper.clientWidth, this.paper.clientHeight) / 330;
        const start = this.resolveStart(step, drawing, scale);
        const instruction = typeof start === 'string' ? start : instructions[step];
        if (this.instruction.textContent !== instruction) {
            this.instruction.textContent = instruction;
            this.trace.setAttribute('aria-label', instruction);
        }
        if (typeof start === 'string') {
            this.trace.replaceChildren();
            return;
        }
        const flipX = step !== 'loop' && start.x + 45 * scale > this.paper.clientWidth ? -1 : 1;
        const flipY = step !== 'loop' && start.y < 35 + 90 * scale ? -1 : 1;
        this.trace.innerHTML = `<g transform="translate(${start.x} ${start.y}) scale(${scale * flipX} ${
            scale * flipY
        })">
            <path d="${paths[step]}"/>
            ${step === 'pull' ? '' : '<circle r="6"/>'}
        </g>`;
    }

    private resolveStart(step: Step, drawing: LessonDrawing, scale: number): Point | string {
        const { stage, body, selected } = drawing;
        const centre = stage.grip();
        if (step === 'loop') {
            return { x: centre.x, y: centre.y - 42 * scale };
        }
        const grip = this.paper.querySelector<HTMLElement>('#grip:not([hidden])');
        const occupied = grip
            ? { x: grip.offsetLeft + grip.offsetWidth / 2, y: grip.offsetTop + grip.offsetHeight / 2 }
            : undefined;
        if (step === 'pull') {
            if (occupied && selected && selected.points.length > 1 && body.parts.includes(selected)) {
                return occupied;
            }
            return body.parts.some((part) => part.points.length > 1)
                ? '3/3 Tap an ear to select it'
                : '3/3 Draw an ear, then pull the tip';
        }
        if (!body.outline.length) {
            return { x: centre.x + 33 * scale, y: centre.y - 26 * scale };
        }
        return computeEarStart(drawing, this.paper, occupied) ?? '2/3 Turn or zoom to find room for an ear';
    }
}

function createButton(label: string, click: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = click;
    return button;
}

function computeEarStart(
    { body, stage }: LessonDrawing,
    paper: HTMLElement,
    occupied: Point | undefined
): Point | undefined {
    const outline = body.outline.map((point) => stage.screen({ ...point, z: 0 }));
    const xs = outline.map((p) => p.x);
    const ys = outline.map((p) => p.y);
    const left = Math.max(8, Math.min(...xs));
    const right = Math.min(paper.clientWidth - 8, Math.max(...xs));
    const top = Math.max(35, Math.min(...ys));
    const bottom = Math.min(paper.clientHeight - 8, Math.max(...ys));
    if (left > right || top > bottom) {
        return;
    }
    for (const row of [.23, .36, .12, .5, .66, .8]) {
        const y = top + row * (bottom - top);
        for (const column of [.74, .6, .86, .4, .26, .14, .5]) {
            const x = left + column * (right - left);
            if (occupied && Math.hypot(x - occupied.x, y - occupied.y) < 34) {
                continue;
            }
            const hit = stage.hit({ x, y });
            if (hit && !hit.part) {
                return { x, y };
            }
        }
    }
}
