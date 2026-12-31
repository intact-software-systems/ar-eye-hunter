import type { Point } from '../../creature/clay.ts';
import type { Play } from '../play.ts';
import type { Contact } from './paper-model.ts';
import { profile } from './profile.ts';
import type { Part } from './sketchbook.ts';
import { cubeSide, guidedProfile, guideName } from './snap.ts';

export class PageStroke {
    private contact?: Contact;
    private readonly play: Play;
    private readonly yaw: number;
    private readonly start: Point;
    private readonly line = document.querySelector('polyline')!;
    private change?: Part;
    private moved = false;
    private outline?: Point[];
    private trace(points: Point[]) {
        const { view, game } = this.play;
        const book = game.sketchbook;
        let preview = points;
        if (book.snap) {
            const path = points.map((p) => view.onPaper(p));
            this.outline = guidedProfile(path, book.page.parts, view.sheetUnit);
            if (this.outline) {
                const { clientWidth, clientHeight } = view.canvas;
                preview = [...this.outline, this.outline[0]].map((p) => ({
                    x: clientWidth / 2 + p.x * view.sheetUnit,
                    y: clientHeight / 2 - p.y * view.sheetUnit
                }));
            }
            this.play.say(this.outline ? guideName(this.outline) : 'Snap on');
        }
        this.line.setAttribute('points', preview.map((q) => q.x + ',' + q.y).join(' '));
    }

    constructor(play: Play, p: Point) {
        this.play = play;
        this.start = p;
        this.yaw = play.view.paper.yaw;
        if (play.erasing || play.game.sketchbook.page.solid) {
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
        if (this.play.erasing) {
            this.moved ||= Math.hypot(dx, dy) > 12;
            return;
        }
        this.moved = true;
        if (!book.page.solid) {
            this.trace(points);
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
            const depth = part.depth + delta / unit;
            const cube = book.snap ? cubeSide(part.points, depth) : undefined;
            this.change = book.pull(index, cube ?? depth);
            this.play.say('Depth ' + this.change.depth.toFixed(2) + (cube ? ' · Cube' : ''));
        }
        view.paper.preview(index, this.change ?? book.page.parts[index]);
    }
    finish(points: Point[]) {
        const play = this.play;
        const book = play.game.sketchbook;
        if (play.erasing) {
            const erased = !this.moved && this.contact !== undefined && book.erase(this.contact.index);
            play.update(erased);
            play.say(erased ? 'Part erased. Tap Undo to bring it back.' : 'Nothing erased.');
            return;
        }
        if (!book.page.solid) {
            const shape = book.snap ? this.outline : profile(points.map((p) => play.view.onPaper(p)), false);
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
