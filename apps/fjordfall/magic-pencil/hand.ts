import type { Point } from '../creature/clay.ts';
import type { Edit } from '../living-clay/creation.ts';
import { Grab } from './grab.ts';
import type { Outing } from './outing.ts';
import type { Play } from './play.ts';
import { shortcuts } from './shortcuts.ts';
import { PageStroke } from './sketch/page-stroke.ts';

interface Stroke {
    id: number;
    points: Point[];
    intent: ReturnType<Outing['intent']> | 'lift';
    page?: PageStroke;
    grab?: Grab;
    yaw: number;
}

export class Hand {
    private readonly play: Play;
    private readonly nib = document.getElementById('nib')!;
    private readonly line = document.querySelector('polyline')!;
    private readonly halo = document.querySelector('circle')!;
    private stroke?: Stroke;
    private readonly fingers = new Set<number>();
    private timer = 0;
    private frame = 0;
    constructor(play: Play) {
        this.play = play;
        const canvas = play.view.canvas;
        canvas.addEventListener('pointerdown', this.down);
        canvas.addEventListener('pointermove', this.move);
        canvas.addEventListener('pointerup', this.up);
        canvas.addEventListener('pointercancel', this.lost);
        canvas.addEventListener('lostpointercapture', this.lost);
        document.addEventListener('pointerdown', (event) => {
            if (event.target !== canvas) {
                this.interrupt();
            }
        }, true);
        window.addEventListener('blur', this.interrupt);
        document.addEventListener('visibilitychange', this.interrupt);
        window.addEventListener('resize', () => {
            this.interrupt();
            play.view.resize();
        });
        shortcuts(play, this.interrupt);
    }
    private readonly lost = (event: PointerEvent) => {
        if (this.fingers.delete(event.pointerId) && this.stroke?.id === event.pointerId) {
            this.cancel();
        }
    };
    private clear() {
        window.clearTimeout(this.timer);
        cancelAnimationFrame(this.frame);
        this.frame = 0;
        this.line.removeAttribute('points');
        this.halo.removeAttribute('r');
        this.nib.classList.remove('active');
        this.stroke = undefined;
        this.play.view.held = false;
    }
    private cancel() {
        if (!this.stroke) {
            return;
        }
        this.stroke.page?.cancel();
        this.play.view.yaw = this.stroke.yaw;
        this.clear();
        this.play.update();
    }
    private readonly interrupt = () => {
        this.fingers.clear();
        this.cancel();
    };
    private readonly down = (e: PointerEvent) => {
        const { game, view } = this.play;
        if (e.button !== 0 || game.moving || this.play.pending && !game.islandPreview) {
            return;
        }
        view.canvas.setPointerCapture(e.pointerId);
        this.fingers.add(e.pointerId);
        if (this.fingers.size > 1) {
            this.cancel();
            return;
        }
        const p = { x: e.clientX, y: e.clientY };
        const hit = view.hit(p);
        const intent = game.islandPreview ? 'lift' : game.intent(!!hit);
        const stroke: Stroke = { id: e.pointerId, points: [p], intent, yaw: view.yaw };
        view.held = true;
        this.stroke = stroke;
        if (game.sheets) {
            stroke.page = new PageStroke(this.play, p);
            return;
        }
        if (intent === 'shape' && hit) {
            const contact = game.friend!.volume.contact(hit);
            if (!contact) {
                this.cancel();
                return;
            }
            const grab = new Grab(p, contact);
            stroke.grab = grab;
            this.timer = window.setTimeout(() => {
                grab.held = true;
                this.sculpt(grab, p);
            }, 400);
        }
    };
    private point(p: Point) {
        this.nib.classList.add('active');
        this.nib.style.left = p.x + 'px';
        this.nib.style.top = p.y + 'px';
    }
    private sculpt(grab: Grab, p: Point) {
        this.point(p);
        const edit = grab.move(p, this.play.view);
        this.halo.setAttribute('cx', String(p.x));
        this.halo.setAttribute('cy', String(p.y));
        this.halo.setAttribute('r', grab.held ? '24' : '15');
        const hints = {
            paint: 'Painting',
            pull: 'Pulling',
            bend: 'Bending',
            press: 'Hold and drag to bend, or lift to press.'
        };
        this.play.say(hints[edit.kind]);
        if (edit.kind !== 'paint') {
            this.line.removeAttribute('points');
            this.play.showEdits([edit]);
        }
        return edit;
    }
    private sample(s: Stroke, e: PointerEvent) {
        const p = { x: e.clientX, y: e.clientY };
        const last = s.points.at(-1)!;
        const first = s.points[0];
        if (Math.hypot(p.x - last.x, p.y - last.y) >= 2) {
            if (s.points.length >= 512) {
                s.points = s.points.filter((_, i) => i % 2 === 0);
            }
            s.points.push(p);
        }
        if (s.page) {
            s.page.sample(s.points, p);
            return;
        }
        const dx = p.x - first.x, dy = p.y - first.y;

        if (s.intent === 'turn') {
            this.play.view.yaw = s.yaw + dx * .014;
        }
        if (s.intent === 'lift') {
            this.play.view.island.lift(Math.max(0, Math.min(1, -dy / 85)));
        }
        if (s.intent === 'island' || s.intent === 'draw' || s.intent === 'shape') {
            this.point(p);
            this.line.setAttribute('points', s.points.map((q) => q.x + ',' + q.y).join(' '));
        }
        if (s.grab) {
            return this.sculpt(s.grab, p);
        }
    }
    private readonly move = (e: PointerEvent) => {
        const stroke = this.stroke;
        if (!stroke || stroke.id !== e.pointerId) {
            return;
        }
        if (!stroke.grab) {
            this.sample(stroke, e);
            return;
        }
        const first = stroke.points[0];
        if (Math.hypot(e.clientX - first.x, e.clientY - first.y) >= 8) {
            window.clearTimeout(this.timer);
        }
        cancelAnimationFrame(this.frame);
        this.frame = requestAnimationFrame(() => this.sample(stroke, e));
    };
    private readonly up = (e: PointerEvent) => {
        this.fingers.delete(e.pointerId);
        const s = this.stroke;
        if (!s || s.id !== e.pointerId) {
            return;
        }
        const edit = this.sample(s, e);
        this.clear();
        if (s.page) {
            s.page.finish(s.points);
            return;
        }
        this.finish(s, edit);
    };
    private finish(s: Stroke, edit: Edit | undefined) {
        const play = this.play;
        const a = s.points[0], p = s.points.at(-1)!;
        const tap = s.points.every((q) => Math.hypot(q.x - a.x, q.y - a.y) < 9);
        if (s.intent === 'lift') {
            if (a.y - p.y > 28) {
                play.accept();
            }
            return;
        }
        if (tap && edit?.kind === 'paint') {
            play.say('Stroke to paint or pull an edge out.');
            return;
        }
        if (edit) {
            play.apply([edit]);
            return;
        }
        if (s.intent === 'draw' || s.intent === 'island') {
            if (tap) {
                play.say('Keep touching and draw a loop.');
            }
            else {
                play.preview(s.points);
            }
        }
        if (tap && s.intent === 'walk') {
            play.walk(play.view.land(p));
        }
        if (tap && s.intent === 'greet') {
            play.greet();
        }
    }
}
