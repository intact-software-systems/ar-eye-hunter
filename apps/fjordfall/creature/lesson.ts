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
        this.instruction.textContent = instructions[step];
        this.trace.setAttribute('aria-label', instructions[step]);
        if (this.drawing) {
            this.draw(step, this.drawing);
        }
        next.focus();
    }

    private draw(step: Step, { body, stage, selected }: LessonDrawing) {
        const scale = Math.min(this.paper.clientWidth, this.paper.clientHeight) / 330;
        const centre = stage.grip();
        let start = { x: centre.x, y: centre.y - 42 * scale };
        if (step === 'ear') {
            start = body.outline.length
                ? computeEarStart(body, stage)
                : { x: centre.x + 33 * scale, y: centre.y - 26 * scale };
        }
        if (step === 'pull') {
            const ear = selected && selected.points.length > 1
                ? selected
                : body.parts.findLast((part) => part.points.length > 1);
            const instruction = ear ? instructions.pull : '3/3 Draw an ear, then pull the tip';
            if (this.instruction.textContent !== instruction) {
                this.instruction.textContent = instruction;
                this.trace.setAttribute('aria-label', instruction);
            }
            start = ear ? stage.grip(ear) : { x: centre.x + 52 * scale, y: centre.y - 110 * scale };
        }
        const flipX = step !== 'loop' && start.x + 45 * scale > this.paper.clientWidth ? -1 : 1;
        const flipY = step !== 'loop' && start.y < 35 + 90 * scale ? -1 : 1;
        this.trace.innerHTML = `<g transform="translate(${start.x} ${start.y}) scale(${scale * flipX} ${
            scale * flipY
        })">
            <path d="${paths[step]}"/>
            <circle r="6"/>
        </g>`;
    }
}

function createButton(label: string, click: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = click;
    return button;
}

function computeEarStart(body: Creature, stage: Projection): Point {
    const outline = body.outline.map((point) => stage.screen({ ...point, z: 0 }));
    const xs = outline.map((p) => p.x);
    const ys = outline.map((p) => p.y);
    const x = Math.max(...xs) * .74 + Math.min(...xs) * .26;
    const y = Math.min(...ys) * .77 + Math.max(...ys) * .23;
    if (stage.hit({ x, y })) {
        return { x, y };
    }
    return outline.reduce((nearest, p) =>
        Math.hypot(p.x - x, p.y - y) < Math.hypot(nearest.x - x, nearest.y - y) ? p : nearest
    );
}
