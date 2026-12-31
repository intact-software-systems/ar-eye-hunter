import type { Point } from '../creature/clay.ts';
import { near, pullOutline, startPath } from '../creature/drawing.ts';
import { button, element } from '../creature/elements.ts';
import type { Drag } from '../creature/gesture.ts';
import type { Creature } from '../creature/sketchbook.ts';
import { Studio } from '../creature/studio.ts';
import { noodle } from './noodle.ts';
import { fitStripes, isStripe, skinStroke } from './skin-stroke.ts';
import { softOutline } from './soft-outline.ts';

export class IslandStudio extends Studio {
    override refresh() {
        if (!element('workshop').hidden) {
            super.refresh();
            if (!this.selected && button('dot').hidden) {
                button('grip').hidden = true;
            }
            this.offerShape();
        }
    }

    private offerShape() {
        const puff = button('puff');
        const body = this.book.current;
        const outline = body.outline.length || this.book.original ? undefined : noodle(body.raw);
        puff.hidden = !outline;
        puff.onclick = null;
        if (outline) {
            element('hint').textContent = 'Keep drawing or puff up your line';
            puff.onclick = () => this.commit({ ...body, raw: [...outline, outline[0]], outline });
        }
        if (
            this.selected && isStripe(this.selected) && !element('actions').hidden &&
            button('turn').getAttribute('aria-pressed') !== 'true'
        ) {
            element('hint').textContent = 'Draw across to paint · Draw out to grow';
            button('grip').hidden = true;
            button('sparkle').hidden = true;
        }
    }

    override begin(start: Point, grip: boolean): Drag {
        const drag = super.begin(start, grip);
        const body = this.book.current;
        if (body.outline.length) {
            return drag;
        }
        const from = this.stage.paper(start);
        const tolerance = Math.max(.24, 18 / this.stage.unit);
        if (this.book.original) {
            if (!body.raw.some((p) => near(p, from, tolerance))) {
                return drag;
            }
            return {
                move: drag.move,
                end: (point, moved) => {
                    if (!moved || near(point, start, 1)) {
                        this.refresh();
                        return;
                    }
                    const raw = pullOutline(body.raw, from, this.stage.paper(point));
                    const outline = softOutline(raw, tolerance);
                    if (outline) {
                        this.commit({ ...body, raw, outline });
                    }
                    else {
                        this.refresh();
                        element('hint').textContent = 'Try a smaller pull';
                    }
                }
            };
        }
        const raw = startPath(body.raw, from, tolerance);
        if (!raw) {
            return drag;
        }
        const origin = this.stage.screen({ ...raw[0], z: 0 });
        const join = element('join');
        return {
            move: (point) => {
                drag.move(point);
                raw.push(this.stage.paper(point));
                if (raw.length > 256) {
                    return;
                }
                if (!softOutline(raw, tolerance)) {
                    join.removeAttribute('stroke');
                    return;
                }
                join.setAttribute('stroke', this.colour);
                join.setAttribute('x1', String(origin.x));
                join.setAttribute('y1', String(origin.y));
                join.setAttribute('x2', String(point.x));
                join.setAttribute('y2', String(point.y));
            },
            end: drag.end
        };
    }

    private decorate(body: Creature): Creature {
        const shell = this.stage.shell;
        const current = this.book.current;
        if (body.fullness !== current.fullness) {
            return fitStripes(body, current.fullness);
        }
        const part = body.parts.at(-1);
        if (!shell || !part || body.parts.length !== current.parts.length + 1 || this.stage.depth(1).z < .999) {
            return body;
        }
        const stripe = skinStroke(current, shell, part);
        return stripe === part ? body : { ...body, parts: [...current.parts, stripe] };
    }

    override preview(body: Creature | (() => Creature), profile = false) {
        if (typeof body === 'function') {
            super.preview(body, profile);
        }
        else {
            super.preview(() => this.decorate(body), profile);
        }
    }

    override commit(next: Creature) {
        if (!this.book.current.outline.length && !this.book.original) {
            const outline = softOutline(next.raw, Math.max(.24, 18 / this.stage.unit)) ?? [];
            next = { ...next, outline };
        }
        super.commit(this.decorate(next));
    }
}
