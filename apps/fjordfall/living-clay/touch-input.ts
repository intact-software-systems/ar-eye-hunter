import { dismissHelp } from './assist/guide.ts';
import { controls } from './controls.ts';
import { finishStroke } from './finish-stroke.ts';
import type { Journey } from './journey.ts';
import { moveStroke } from './move-stroke.ts';
import {
    createStroke,
    resetTrace,
    ring,
    trace,
    type Stroke
} from './stroke.ts';

export class TouchInput {
    private readonly game: Journey;
    private readonly view: Journey['view'];
    private readonly fingers = new Map<number, number>();
    private stroke?: Stroke;
    private timer = 0;
    private paintFrame = 0;
    constructor(game: Journey) {
        this.game = game;
        this.view = game.view;
        const view = game.view;
        const canvas = view.canvas;
        canvas.addEventListener('pointerdown', this.down);
        canvas.addEventListener('pointermove', this.move);
        canvas.addEventListener('pointerup', this.release);
        canvas.addEventListener('pointercancel', this.cancelPointer);
        canvas.addEventListener('lostpointercapture', this.cancelPointer);
        document.addEventListener('pointerdown', (event) => {
            if (event.target !== canvas) {
                this.interrupt();
            }
        }, true);
        window.addEventListener('blur', this.interrupt);
        window.addEventListener('resize', () => {
            this.interrupt();
            view.resize();
        });
        document.addEventListener('visibilitychange', this.interrupt);
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                this.interrupt();
                dismissHelp(game);
            }
            else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
                event.preventDefault();
                this.interrupt();
                game.undo();
            }
        });
    }

    private clear() {
        window.clearTimeout(this.timer);
        cancelAnimationFrame(this.paintFrame);
        this.paintFrame = 0;
        resetTrace();
        this.view.held = false;
        this.view.previewBridge = false;
        this.view.previewStones = 0;
        this.stroke = undefined;
    }

    private cancel() {
        const stroke = this.stroke;
        if (!stroke) {
            return;
        }
        this.clear();
        if (stroke.edit && stroke.edit.kind !== 'paint') {
            this.game.refresh();
        }
        if (stroke.edit || stroke.held) {
            this.game.say(stroke.hint);
        }
    }

    private readonly down = (event: PointerEvent) => {
        if (event.button !== 0) {
            return;
        }
        this.view.canvas.setPointerCapture(event.pointerId);
        this.fingers.set(event.pointerId, event.clientX);
        if (this.fingers.size > 1 || this.game.blocked) {
            this.cancel();
            return;
        }
        const point = { x: event.clientX, y: event.clientY };
        this.clear();
        if (this.view.mode === 'draw') {
            controls(this.game);
        }
        this.stroke = createStroke(this.game, point);
        if (!this.stroke) {
            return;
        }
        this.view.held = true;
        if (this.view.mode === 'play' && this.stroke.onFriend && !this.game.trip.moving) {
            this.timer = window.setTimeout(this.hold, 440);
        }
        if (this.stroke.anchor) {
            ring(point, 17);
            this.game.say('Tap for a spot. Hold to press.');
            this.timer = window.setTimeout(this.hold, 370);
        }
    };

    private readonly hold = () => {
        if (!this.stroke) {
            return;
        }
        this.stroke.held = true;
        if (this.view.mode === 'play') {
            this.game.say('Lift to shape your friend.');
        }
        else {
            this.stroke = moveStroke(this.game, this.stroke, this.stroke.points.at(-1)!);
            this.preview();
        }
    };

    private readonly preview = () => {
        this.paintFrame = 0;
        const edit = this.stroke?.edit;
        if (edit && edit.kind !== 'paint') {
            this.game.preview(edit);
        }
    };

    private readonly move = (event: PointerEvent) => {
        const old = this.fingers.get(event.pointerId);
        if (old === undefined) {
            return;
        }
        this.fingers.set(event.pointerId, event.clientX);
        if (!this.stroke) {
            if (this.fingers.size >= 2 && this.view.mode === 'shape' && !this.game.blocked) {
                this.view.yaw += (event.clientX - old) * .013;
            }
            return;
        }
        const start = this.stroke.points[0];
        const dragged = Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 8;
        if (this.view.mode === 'play' && (this.stroke.held || this.view.transitioning)) {
            if (dragged && !this.stroke.held) {
                this.cancel();
            }
            return;
        }
        const last = this.stroke.points.at(-1)!;
        const distance = Math.hypot(event.clientX - last.x, event.clientY - last.y);
        if (!distance || (event.type !== 'pointerup' && distance < 2 && !dragged)) {
            return;
        }
        if (dragged) {
            window.clearTimeout(this.timer);
        }
        this.stroke = moveStroke(this.game, this.stroke, { x: event.clientX, y: event.clientY });
        if (this.stroke.edit && this.stroke.edit.kind !== 'paint' && !this.paintFrame) {
            this.paintFrame = requestAnimationFrame(this.preview);
        }
    };

    private readonly release = (event: PointerEvent) => {
        if (!this.fingers.has(event.pointerId)) {
            return;
        }
        this.move(event);
        this.fingers.delete(event.pointerId);
        if (!this.stroke) {
            return;
        }
        if (this.view.mode === 'play' && this.stroke.held) {
            this.clear();
            this.game.show('shape');
            return;
        }
        const stroke = this.stroke;
        const drawing = this.view.mode === 'draw';
        finishStroke(this.game, stroke);
        this.clear();
        if (drawing && this.view.mode === 'draw') {
            trace(stroke.points, false);
        }
    };

    private readonly cancelPointer = (event: PointerEvent) => {
        if (this.fingers.has(event.pointerId)) {
            this.interrupt();
        }
    };

    private readonly interrupt = () => {
        this.fingers.clear();
        this.cancel();
    };
}
