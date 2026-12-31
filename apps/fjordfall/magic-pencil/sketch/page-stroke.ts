import type { Point } from '../../creature/clay.ts';
import type { Play } from '../play.ts';
import type { Contact } from './paper-model.ts';
import { profile } from './profile.ts';
import type { Part } from './sketchbook.ts';

export class PageStroke {
    private contact?: Contact;
    private readonly play: Play;
    private readonly yaw: number;
    private readonly start: Point;
    private readonly line = document.querySelector('polyline')!;
    private change?: Part;
    private moved = false;

    constructor(play: Play, p: Point) {
        this.play = play;
        this.start = p;
        this.yaw = play.view.paper.yaw;
        if (play.game.sketchbook.page.solid) {
            this.contact = play.view.pickPart(p);
        }
    }
    cancel() {
        this.play.view.paper.yaw = this.yaw;
    }
    sample(points: Point[], p: Point) {
        const { game, view } = this.play;
        const book = game.sketchbook;
        const dx = p.x - this.start.x, dy = p.y - this.start.y;
        if (Math.hypot(dx, dy) < 5 && !this.moved) {
            return;
        }
        this.moved = true;
        if (!book.page.solid) {
            this.line.setAttribute('points', points.map((q) => q.x + ',' + q.y).join(' '));
            return;
        }
        if (!this.contact) {
            view.paper.yaw = this.yaw + dx * .013;
            return;
        }
        const { index, corner } = this.contact;
        const unit = view.sheetUnit;
        if (corner) {
            const direction = Math.cos(this.yaw);
            const change = book.reshape(index, corner, {
                x: dx / unit / (Math.abs(direction) < .4 ? 1 : direction),
                y: -dy / unit
            });
            this.change = book.fits(change) ? change : undefined;
            this.play.say(this.change ? 'Reshaping' : 'Keep the outline inside the page.');
        }
        else {
            const part = book.page.parts[index];
            const delta = Math.abs(dy) >= Math.abs(dx) ? -dy : dx;
            this.change = book.pull(index, part.depth + delta / unit);
            this.play.say('Depth ' + this.change.depth.toFixed(2));
        }
        view.paper.preview(index, this.change ?? book.page.parts[index]);
    }
    finish(points: Point[]) {
        const play = this.play;
        const book = play.game.sketchbook;
        if (!book.page.solid) {
            const shape = profile(points.map((p) => play.view.onPaper(p)));
            if (!shape || !book.add(shape)) {
                play.say(
                    book.page.parts.length >= 32 ? 'Page full. Start another page.' : 'Draw a larger outline or a line.'
                );
                return;
            }
            play.update(true);
            return;
        }
        if (this.contact && this.change) {
            book.replace(this.contact.index, this.change);
            play.update(true);
        }
        else if (this.moved) {
            play.update();
        }
        else {
            play.say('Drag up on a face for depth. Drag beside it to rotate.');
        }
    }
}
