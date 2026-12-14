import { Navigation } from '../play/exploration-map.ts';
import type { PlayInput } from '../play/solo-play.ts';
import type { SwimmerView } from '../play/swimmer-view.ts';
import { GameController } from './game-controller.ts';

export class PlayerInput {
    readonly controller = new GameController();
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
    // A tap or a view change can start and finish between two simulation samples.
    private manualControl = false;
    takeControl() {
        const manualControl = this.manualControl;
        this.manualControl = false;
        return manualControl;
    }
    private selectedView?: SwimmerView | 'Fly';
    get view() {
        return this.selectedView;
    }
    set view(view: SwimmerView | 'Fly' | undefined) {
        this.manualControl = true;
        this.selectedView = view;
    }
    private readonly keys = new Map<string, Set<number | 'keyboard'>>();
    private readonly edges = new Set<string>();
    private horizontal = 0;
    private vertical = 0;
    private stickX = 0;
    private stickY = 0;
    press(code: string, source: number | 'keyboard' = 'keyboard') {
        const held = this.keys.get(code) ?? new Set<number | 'keyboard'>();
        held.add(source);
        this.keys.set(code, held);
        this.activate(code);
    }
    activate(code: string) {
        this.edges.add(code);
    }
    release(code: string, source: number | 'keyboard' = 'keyboard') {
        const held = this.keys.get(code);
        held?.delete(source);
        if (!held?.size) {
            this.keys.delete(code);
        }
    }
    look(x: number, y: number) {
        this.manualControl ||= x !== 0 || y !== 0;
        this.horizontal += x * 0.004;
        this.vertical += y * 0.004;
    }
    stick(x: number, y: number) {
        this.manualControl ||= x !== 0 || y !== 0;
        this.stickX = x;
        this.stickY = y;
    }
    clear() {
        this.controller.clear();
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
        const axis = (positive: string, negative: string, analog: number) => {
            this.manualControl ||= this.edges.has(positive) || this.edges.has(negative);
            return Math.min(
                1,
                Math.max(-1, Number(this.keys.has(positive)) - Number(this.keys.has(negative)) + analog)
            );
        };
        const pad = this.controller;
        const actions = pad.take();
        const sideways = axis('KeyD', 'KeyA', this.stickX + pad.sideways);
        const input = {
            aspect,
            camera: this.edges.has('KeyC') || actions.camera,
            lift: axis('KeyR', 'KeyQ', pad.lift),
            move: axis('KeyW', 'KeyS', driving ? pad.pedals : this.stickY + pad.forward),
            turn: driving ? sideways : 0,
            strafe: driving ? 0 : sideways,
            lookX: this.horizontal + actions.lookX,
            lookY: this.vertical + actions.lookY,
            interact: this.edges.has('KeyE') || actions.interact,
            honk: this.edges.has('KeyH') || actions.honk,
            lights: this.edges.has('KeyF') || actions.lights
        };
        this.edges.clear();
        this.horizontal = this.vertical = 0;
        return input;
    }
    bind(canvas: HTMLCanvasElement) {
        this.manualControl = false;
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
