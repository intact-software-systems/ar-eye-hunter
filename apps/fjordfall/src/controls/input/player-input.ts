import { Navigation } from '../../play/exploration-map.ts';
import type { PlayInput } from '../../play/solo-play.ts';
import type { SwimmerView } from '../../play/swimming/swimmer-view.ts';
import { GameController } from './game-controller.ts';

const binding = {
    forward: 'KeyW',
    backward: 'KeyS',
    left: 'KeyA',
    right: 'KeyD',
    rise: 'KeyR',
    descend: 'KeyQ',
    camera: 'KeyC',
    interact: 'KeyE',
    honk: 'KeyH',
    lights: 'KeyF',
    travel: 'KeyT'
};
const gameplayKeys = new Set(Object.values(binding));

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
    winged = false;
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
        this.winged = false;
        this.selectedView = view;
    }
    private readonly keys = new Map<string, Set<number | 'keyboard'>>();
    private readonly edges = new Set<string>();
    private readonly drags = new Map<number, () => void>();
    private horizontal = 0;
    private vertical = 0;
    private stickX = 0;
    private stickY = 0;
    // A brief steering gesture can finish between home indicator updates.
    steeringSamples = 0;
    get steering() {
        const pad = this.controller;
        return !!(this.stickX || this.stickY || pad.forward || pad.sideways || pad.lift || pad.lookX || pad.lookY ||
            this.keys.has(binding.forward) || this.keys.has(binding.backward) || this.keys.has(binding.left) ||
            this.keys.has(binding.right) || this.keys.has(binding.rise) || this.keys.has(binding.descend));
    }
    press(code: string, source: number | 'keyboard' = 'keyboard') {
        const held = this.keys.get(code) ?? new Set<number | 'keyboard'>();
        held.add(source);
        this.keys.set(code, held);
        this.activate(code);
    }
    activate(code: string) {
        this.manualControl ||= gameplayKeys.has(code);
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
    captureDrag(target: HTMLElement, pointerId: number, onEnd?: () => void) {
        target.setPointerCapture(pointerId);
        this.drags.set(pointerId, () => {
            this.drags.delete(pointerId);
            if (target.hasPointerCapture(pointerId)) {
                target.releasePointerCapture(pointerId);
            }
            onEnd?.();
        });
    }
    clear(scope: 'all' | 'held' = 'all') {
        for (const endDrag of this.drags.values()) {
            endDrag();
        }
        this.controller.clear();
        if (scope === 'held') {
            // A completed tap may still be waiting for the first frame after rotation.
            for (const code of this.keys.keys()) {
                this.edges.delete(code);
            }
        }
        else {
            this.edges.clear();
        }
        this.keys.clear();
        this.horizontal = 0;
        this.vertical = 0;
        this.stickX = 0;
        this.stickY = 0;
    }
    takeTravel() {
        return this.edges.delete(binding.travel);
    }
    private driveThrottle() {
        const pedals = this.controller.pedals;
        if (pedals !== undefined) {
            return pedals;
        }
        if (this.keys.has(binding.forward) || this.keys.has(binding.backward)) {
            return 0;
        }
        // Leave room for horizontal steering without accelerating. Reverse stays on Brake.
        return this.stickY > .5 ? this.stickY : 0;
    }
    sample(driving: boolean, aspect: number): PlayInput {
        const axis = (positive: string, negative: string, analog: number) => {
            return Math.min(
                1,
                Math.max(-1, Number(this.keys.has(positive)) - Number(this.keys.has(negative)) + analog)
            );
        };
        const pad = this.controller;
        const actions = pad.take();
        const sideways = axis(binding.right, binding.left, this.stickX + pad.sideways);
        const input = {
            aspect,
            camera: this.edges.has(binding.camera) || actions.camera,
            lift: axis(binding.rise, binding.descend, pad.lift),
            move: axis(binding.forward, binding.backward, driving ? this.driveThrottle() : this.stickY + pad.forward),
            turn: driving ? sideways : 0,
            strafe: driving ? 0 : sideways,
            lookX: this.horizontal + actions.lookX,
            lookY: this.vertical + actions.lookY,
            interact: this.edges.has(binding.interact) || actions.interact,
            honk: this.edges.has(binding.honk) || actions.honk,
            lights: this.edges.has(binding.lights) || actions.lights
        };
        if (input.move || input.turn || input.strafe || input.lift) {
            this.steeringSamples++;
        }
        this.edges.clear();
        this.horizontal = 0;
        this.vertical = 0;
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
        window.matchMedia('(orientation: landscape)').addEventListener('change', () => this.clear('held'), options);
        document.addEventListener('visibilitychange', () => this.clear(), options);
        document.addEventListener('lostpointercapture', (event) => this.drags.get(event.pointerId)?.(), options);
        canvas.addEventListener('pointerdown', (event) => this.captureDrag(canvas, event.pointerId), options);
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
