import type { Point } from '../creature/clay.ts';
import { element } from '../creature/elements.ts';
import { idea, type Idea } from '../living-clay/assist/inspiration.ts';
import type { Edit } from '../living-clay/creation.ts';
import { pigment } from '../living-clay/features.ts';
import { controls } from './controls.ts';
import type { Outing } from './outing.ts';
import { View } from './view.ts';
import { jetty } from './walk.ts';

export class Play {
    readonly game: Outing;
    readonly view: View;
    private readonly save: () => void;
    erasing = false;
    suggestion?: Idea;
    private previous = 0;
    constructor(game: Outing, save: () => void) {
        this.game = game;
        this.save = save;
        this.view = new View(game);
        this.update();
        requestAnimationFrame(this.tick);
    }
    get pending() {
        return !!(this.game.islandPreview || this.game.clayPreview || this.suggestion);
    }
    say(message: string) {
        element('cue').textContent = message;
    }
    update(write = false) {
        this.erasing = false;
        const main = document.querySelector('main')!;
        main.toggleAttribute('data-sheet', this.game.sheets);
        main.toggleAttribute('data-flat', this.game.sheets && !this.game.sketchbook.page.solid);
        main.toggleAttribute('data-book', this.game.book);
        main.toggleAttribute('data-pencil', this.game.pencil || this.game.book);
        this.view.refresh();
        controls(this);
        if (write) {
            this.save();
        }
    }
    private readonly tick = (now: number) => {
        requestAnimationFrame(this.tick);
        const game = this.game;
        const dt = (now - this.previous) / 1000;
        if (dt < (game.moving || this.view.animated || this.view.held ? .014 : .068)) {
            return;
        }
        this.previous = now;
        if (game.moving) {
            game.step(Math.min(.1, dt));
            if (!game.moving) {
                this.update(true);
            }
        }
        this.view.render(now / 1000, Math.min(dt, .1));
    };
    toggleBook() {
        this.game.book = !this.game.book;
        this.game.sheets = this.game.book && (!this.game.friend || !!this.game.sketchbook.page.parts.length);
        this.view.yaw = 0;
        this.update();
    }
    togglePencil() {
        this.game.pencil = !this.game.pencil;
        this.view.yaw = 0;
        this.update();
    }
    walk(target = this.game.onIsland ? jetty : this.game.shore?.center) {
        if (target && this.game.travel(target)) {
            controls(this);
        }
        else {
            this.say(this.game.shore ? 'Tap the grass or the jetty.' : 'Pick up the pencil to draw an island.');
        }
    }
    preview(points: Point[]) {
        if (this.game.intent(false) === 'island') {
            const shore = points.map((p) => {
                const { x, z } = this.view.land(p);
                return { x, z };
            });
            if (!this.game.outline(shore)) {
                this.say('Try one wide loop in the water.');
                return;
            }
        }
        else if (!this.game.preview(points.map((p) => ({ x: p.x, y: -p.y })))) {
            this.say('Try a wider loop or a wavy line.');
            return;
        }
        this.update();
    }
    showEdits(edits: Edit[]) {
        const body = this.game.friend!;
        const next = body.preview(edits);
        if (!next) {
            this.view.refresh();
            return false;
        }
        this.view.pet.show(next, pigment([...body.record.edits, edits]), {
            awake: this.game.awake,
            held: this.view.held
        });
        return true;
    }
    suggest() {
        const proposal = idea(this.game.friend!);
        if (!this.showEdits(proposal.edits)) {
            this.say('Try pulling an edge to make an ear.');
            return;
        }
        this.suggestion = proposal;
        this.view.yaw = 0;
        controls(this);
    }
    accept() {
        if (this.suggestion) {
            const { edits } = this.suggestion;
            this.suggestion = undefined;
            this.apply(edits);
            return;
        }
        this.game.keep();
        this.update(true);
    }
    apply(edits: Edit[]) {
        const changed = this.game.friend!.commit(edits);
        this.update(changed);
        if (!changed) {
            this.say(
                this.game.friend!.record.edits.length >= 256
                    ? 'This page is full. Undo an edit to keep shaping.'
                    : 'Try a shorter pull.'
            );
        }
    }
    cancel() {
        this.suggestion = undefined;
        this.game.cancel();
        this.update();
    }
    undo() {
        if (this.pending) {
            this.cancel();
            return;
        }
        if (this.game.sheets) {
            this.game.sketchbook.undo();
        }
        else {
            this.game.undo();
        }
        this.update(true);
    }
    redo() {
        if (this.game.sheets && this.game.sketchbook.canRedo) {
            this.game.sketchbook.redo();
            this.update(true);
        }
    }
    greet() {
        if (!this.game.awake) {
            this.toggleBook();
            return;
        }
        this.view.celebrate();
        this.say('Tap the ground to walk together.');
    }
    wake() {
        this.game.wake();
        this.view.yaw = 0;
        this.view.celebrate();
        this.update(true);
    }
}
