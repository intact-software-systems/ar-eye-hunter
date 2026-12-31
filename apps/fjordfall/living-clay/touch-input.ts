import type { Edit } from './creation.ts';
import { finishStroke } from './finish-stroke.ts';
import type { Journey } from './journey.ts';
import { moveStroke } from './move-stroke.ts';
import {
    halo,
    resetTrace,
    ring,
    type Stroke
} from './stroke.ts';

export class TouchInput {
    private readonly game: Journey;
    private readonly view: Journey['view'];
    private readonly fingers = new Map<number, number>();
    private stroke?: Stroke;
    private timer = 0;
    private paintFrame = 0;
    private edit?: Edit;
    constructor(game: Journey) {
        this.game = game;
        this.view = game.view;
        const view = game.view;
        const canvas = view.canvas;
        canvas.addEventListener('pointerdown', this.down);
        canvas.addEventListener('pointermove', this.move);
        canvas.addEventListener('pointerup', this.release);
        canvas.addEventListener('pointercancel', this.interrupt);
        canvas.addEventListener('lostpointercapture', (e) => {
            if (this.fingers.has(e.pointerId)) {
                this.interrupt();
            }
        });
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
                game.show(view.mode);
            }
            else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
                event.preventDefault();
                this.interrupt();
                game.undo();
            }
        });
    }

    private readonly clear = () => {
        window.clearTimeout(this.timer);
        cancelAnimationFrame(this.paintFrame);
        this.paintFrame = 0;
        resetTrace();
        this.view.held = false;
        this.view.previewBridge = false;
        this.view.previewStones = 0;
        this.stroke = undefined;
        this.edit = undefined;
    };

    private readonly cancel = () => {
        const refresh = !!this.edit;
        this.clear();
        if (refresh) {
            this.game.refresh();
        }
    };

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
        const p = { x: event.clientX, y: event.clientY };
        const contact = this.view.hit(p);
        if (this.view.transitioning && !contact && (this.view.mode === 'play' || this.view.mode === 'shape')) {
            return;
        }
        const anchor = contact && this.game.friend?.volume.contact(contact);
        this.clear();
        this.view.held = true;
        this.stroke = {
            points: [p],
            anchor,
            ink: anchor && contact ? [{ x: contact.x, y: contact.y, z: contact.z }] : [],
            yaw: this.view.yaw,
            held: false,
            onFriend: !!contact,
            pull: false
        };
        if (this.view.mode === 'play' && contact && !this.game.trip.moving) {
            this.timer = window.setTimeout(() => {
                if (this.stroke) {
                    this.stroke.held = true;
                    this.game.say('Lift to shape your friend.');
                }
            }, 440);
        }
        if (this.view.mode === 'shape' && anchor) {
            ring(p);
            this.timer = window.setTimeout(() => {
                if (this.stroke) {
                    this.stroke.held = true;
                    halo.setAttribute('r', '30');
                    this.game.say('Bend now, or lift to press.');
                }
            }, 370);
        }
    };

    private readonly move = (event: PointerEvent) => {
        if (!this.fingers.has(event.pointerId)) {
            return;
        }
        const old = this.fingers.get(event.pointerId)!;
        this.fingers.set(event.pointerId, event.clientX);
        if (!this.stroke) {
            if (this.fingers.size >= 2 && this.view.mode === 'shape' && !this.game.blocked) {
                this.view.yaw += (event.clientX - old) * .013;
            }
            return;
        }
        if (this.view.mode === 'play' && (this.stroke.held || this.view.transitioning)) {
            if (
                Math.hypot(event.clientX - this.stroke.points[0].x, event.clientY - this.stroke.points[0].y) > 8 &&
                !this.stroke.held
            ) {
                this.cancel();
            }
            return;
        }
        const next = moveStroke(this.game, this.stroke, {
            point: { x: event.clientX, y: event.clientY },
            timer: this.timer
        });
        if (next) {
            this.edit = next;
            if (next.kind !== 'paint' && !this.paintFrame) {
                this.paintFrame = requestAnimationFrame(() => {
                    this.paintFrame = 0;
                    if (this.edit) {
                        this.game.preview(this.edit);
                    }
                });
            }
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
        finishStroke(this.game, this.stroke, this.edit);
        this.clear();
    };
    private readonly interrupt = () => {
        this.fingers.clear();
        this.cancel();
    };
}
