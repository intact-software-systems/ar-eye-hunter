import { Navigation } from '../play/exploration-map.ts';
import type { PlayInput } from '../play/solo-play.ts';
import type { SwimmerView } from '../play/swimmer-view.ts';

export class PlayerInput {
    private speed = 1;
    changeSpeed(speed: 0 | .25 | 1) {
        if (speed === 0 || this.speed === 0) {
            this.clear();
        }
        this.speed = speed;
    }
    soloElapsed(seconds: number) {
        return seconds * this.speed;
    }
    readonly navigation = new Navigation();
    previewing = false;
    view?: SwimmerView | 'Fly';
    private readonly keys = new Set<string>();
    private readonly edges = new Set<string>();
    private horizontal = 0;
    private vertical = 0;
    private stickX = 0;
    private stickY = 0;
    press(code: string) {
        this.keys.add(code);
        this.edges.add(code);
    }
    release(code: string) {
        this.keys.delete(code);
    }
    look(x: number, y: number) {
        this.horizontal += x * 0.004;
        this.vertical += y * 0.004;
    }
    stick(x: number, y: number) {
        this.stickX = x;
        this.stickY = y;
    }
    clear() {
        this.keys.clear();
        this.edges.clear();
        this.horizontal =
            this.vertical =
            this.stickX =
            this.stickY =
                0;
    }
    takeTravel() {
        return this.edges.delete('KeyT');
    }
    sample(driving: boolean, aspect: number): PlayInput {
        const axis = (positive: string, negative: string, analog: number) =>
            Math.min(1, Math.max(-1, Number(this.keys.has(positive)) - Number(this.keys.has(negative)) + analog));
        const sideways = axis('KeyD', 'KeyA', this.stickX);
        const input = {
            aspect,
            camera: this.edges.has('KeyC'),
            lift: axis('KeyR', 'KeyQ', 0),
            move: axis('KeyW', 'KeyS', driving ? 0 : this.stickY),
            turn: driving ? sideways : 0,
            strafe: driving ? 0 : sideways,
            lookX: this.horizontal,
            lookY: this.vertical,
            interact: this.edges.has('KeyE'),
            honk: this.edges.has('KeyH'),
            lights: this.edges.has('KeyF')
        };
        this.edges.clear();
        this.horizontal = this.vertical = 0;
        return input;
    }
    bind(canvas: HTMLCanvasElement) {
        const controller = new AbortController();
        const options = { signal: controller.signal };
        window.addEventListener('keydown', (event) => {
            if (event.code === 'Escape') {
                document.exitPointerLock?.();
            }
            if (!event.repeat && !event.metaKey && !event.ctrlKey) {
                this.press(event.code);
            }
        }, options);
        window.addEventListener('keyup', (event) => this.release(event.code), options);
        window.addEventListener('blur', () => this.clear(), options);
        document.addEventListener('visibilitychange', () => this.clear(), options);
        canvas.addEventListener('pointerdown', (event) => canvas.setPointerCapture(event.pointerId), options);
        canvas.addEventListener('pointermove', (event) => {
            if (document.pointerLockElement === canvas || canvas.hasPointerCapture(event.pointerId)) {
                this.look(event.movementX, event.movementY);
            }
        }, options);
        canvas.addEventListener('dblclick', () => {
            if (canvas.requestPointerLock) {
                void canvas.requestPointerLock()?.catch(() => this.clear());
            }
        }, options);
        return () => {
            controller.abort();
            if (document.pointerLockElement === canvas) {
                document.exitPointerLock();
            }
            this.clear();
        };
    }
}
