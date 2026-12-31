import type { Point } from '../creature/clay.ts';
import { button, element } from '../creature/elements.ts';
import { ClayVolume } from './clay-volume.ts';
import { Creation, type Edit } from './creation.ts';
import { Lagoon, type Mode } from './lagoon.ts';
import type { Voyage } from './voyage.ts';

import { action, controls } from './controls.ts';
import { pigment } from './features.ts';
import { guide } from './guide.ts';
import type { Idea } from './inspiration.ts';
import { outerShape } from './repair.ts';
interface Start {
    trip: Voyage;
    friend?: Creation;
    awake: boolean;
}

export class Journey {
    readonly view: Lagoon;
    readonly trip: Voyage;
    private readonly write: (data: Journey['record']) => void;
    friend?: Creation;
    awake = false;
    suggestion: Edit[] = [];
    readonly actions = element('actions');
    readonly choices = element('choices');
    readonly hint = element('cue');
    readonly help = button('help');
    readonly home = new ClayVolume();
    following = false;
    private previous = 0;
    private cheer = 0;

    constructor({ trip, friend, awake }: Start, write: (data: Journey['record']) => void) {
        this.trip = trip;
        this.write = write;
        this.friend = friend;
        this.awake = awake;
        this.view = new Lagoon(document.querySelector('canvas')!, trip);
        this.help.onclick = () => guide(this);
        this.show(friend ? awake ? 'play' : 'shape' : 'home');
        requestAnimationFrame(this.tick);
    }

    save() {
        this.write(this.record);
    }
    get record() {
        return { version: 1, friend: this.friend?.record ?? null, awake: this.awake, trip: this.trip.record };
    }

    get blocked() {
        return this.suggestion.length > 0 || !this.choices.hidden;
    }
    say(text: string) {
        this.hint.textContent = text;
    }

    readonly tick = (now: number) => {
        requestAnimationFrame(this.tick);
        const dt = (now - this.previous) / 1000;
        if (dt < (this.view.transitioning || this.view.held || this.trip.moving || this.following ? .014 : .085)) {
            return;
        }
        this.previous = now;
        const moving = this.trip.moving;
        if (this.view.mode === 'play') {
            this.trip.step(dt);
        }
        if (moving && !this.trip.moving) {
            controls(this);
            if (this.following && this.trip.away) {
                this.say('Flower found!');
                this.celebrate();
            }
            this.following = false;
            this.save();
        }
        this.view.render(now / 1000, Math.min(.1, dt));
    };

    show(mode: Mode, preview?: Creation) {
        if (mode === 'shape' && !preview && !this.friend) {
            mode = 'draw';
        }
        document.querySelector('polyline')!.removeAttribute('points');
        this.previous = performance.now();
        this.view.mode = mode;
        document.querySelector('circle')!.style.visibility = 'hidden';
        this.suggestion = [];
        this.view.yaw = 0;
        this.view.resize();
        document.querySelector('main')!.dataset.mode = mode;
        document.querySelector('h1')!.hidden = mode !== 'home';
        this.help.hidden = mode === 'home';
        if (preview) {
            this.view.pet.show(preview.volume, [], false);
        }
        else {
            this.refresh();
            controls(this);
        }
        this.view.render(performance.now() / 1000, 0);
    }

    preview(edit: Edit) {
        const candidate = this.friend?.preview([edit]);
        if (candidate && this.friend) {
            this.view.pet.show(candidate, pigment([...this.friend.record.edits, [edit]]), false);
        }
        else {
            this.refresh();
        }
    }
    refresh() {
        this.view.pet.show(this.friend?.volume ?? this.home, this.friend?.ink ?? [], this.view.mode === 'play');
    }

    blob() {
        const points = Array.from({ length: 49 }, (_, i) => {
            const angle = i * Math.PI / 24;
            return { x: Math.cos(angle), y: .85 * Math.sin(angle) };
        });
        this.draw(points);
    }

    draw(stroke: Point[]) {
        const next = Creation.draw(stroke);
        if (!next) {
            this.recover(stroke);
        }
        else if (this.friend) {
            this.confirm(next);
        }
        else {
            this.keep(next);
        }
    }

    private recover(stroke: Point[]) {
        const puff = Creation.draw(stroke, true);
        const repaired = puff ?? outerShape(stroke);
        this.actions.replaceChildren(action('Try again', () => this.show('draw')));
        if (!repaired) {
            this.say('Draw a wider loop, or start with a blob.');
            this.actions.append(action('Start with a blob', () => this.blob(), true));
            return;
        }
        this.say(puff ? 'Turn this line into a body?' : 'Try the outside edge of your drawing?');
        this.actions.append(action(puff ? 'Puff up' : 'Try outer shape', () => this.confirm(repaired, stroke), true));
    }

    private confirm(next: Creation, sketch?: Point[]) {
        this.show('shape', next);
        this.say(this.friend ? 'Replace your friend with this one?' : 'Keep this shape?');
        this.actions.replaceChildren();
        this.help.hidden = true;
        this.choices.hidden = false;
        this.choices.replaceChildren();
        if (sketch) {
            this.choices.append(action('Back to sketch', () => {
                this.show('draw');
                document.querySelector('polyline')!.setAttribute(
                    'points',
                    sketch.map((p) => p.x + ',' + (-p.y)).join(' ')
                );
                this.recover(sketch);
            }));
        }
        if (this.friend) {
            this.choices.append(action('Keep original', () => this.show('shape'), true));
        }
        this.choices.append(action(this.friend ? 'Replace friend' : 'Keep shape', () => this.keep(next), !this.friend));
    }
    private keep(next: Creation) {
        this.friend = next;
        this.trip.reconcile(false);
        this.show('shape');
        this.save();
    }

    undo() {
        if (this.view.mode === 'play') {
            if (!this.trip.moving && this.trip.undo()) {
                controls(this);
                this.save();
            }
            return;
        }
        if (this.suggestion.length || !this.choices.hidden) {
            this.show(this.view.mode);
        }
        else if (this.view.mode === 'shape') {
            if (this.friend?.undo()) {
                this.refresh();
                controls(this);
                this.save();
            }
            else {
                this.show('draw');
            }
        }
    }

    apply(edits: Edit[]) {
        document.querySelector('circle')!.style.visibility = 'hidden';
        const changed = this.friend?.commit(edits);
        this.suggestion = [];
        this.refresh();
        controls(this);
        if (changed) {
            this.save();
            this.say(
                edits[0].kind === 'paint'
                    ? 'A new marking!'
                    : this.friend?.canFly
                    ? 'Those wings can fly!'
                    : 'Stroke the surface to paint.'
            );
        }
        else {
            this.say('Try a shorter pull on the clay.');
        }
    }

    suggest({ name, edits }: Idea, hint?: string) {
        const body = this.friend!;
        const preview = body.preview(edits);
        if (!preview) {
            controls(this);
            this.say('Try pulling from a wider part of the clay.');
            return;
        }
        this.choices.hidden = true;
        this.view.yaw = 0;
        this.suggestion = edits;
        this.view.pet.show(preview, pigment([...body.record.edits, edits]), false);
        this.say(hint ?? 'How does that look?');
        this.actions.replaceChildren(
            action('Go back', () => this.show('shape')),
            action('Keep ' + name, () => this.apply(edits), true)
        );
    }

    build(route: 'stone' | 'bridge') {
        if (this.trip.build(route)) {
            this.save();
        }
        controls(this);
        if (route === 'stone' && this.trip.stones < 3) {
            this.say('Lift ' + (3 - this.trip.stones) + ' more from the water.');
        }
    }

    cross() {
        if (this.trip.cross(!!this.friend?.canFly)) {
            this.following = true;
            controls(this);
        }
        else {
            this.say('Draw from shore to shore, or pull the water up.');
        }
    }

    celebrate() {
        element('heart').hidden = false;
        clearTimeout(this.cheer);
        this.view.joy = performance.now() / 1000 + .88;
        this.cheer = window.setTimeout(() => element('heart').hidden = true, 950);
    }
}
