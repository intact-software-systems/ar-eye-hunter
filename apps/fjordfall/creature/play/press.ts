import type { Point } from '../clay.ts';
import { near } from '../drawing.ts';
import { button, element } from '../elements.ts';
import type { Drag } from '../gesture.ts';
import { drawingLimits } from '../sketchbook.ts';
import type { TouchPoint } from '../stage.ts';
import type { Studio } from '../studio.ts';
import { knead } from './knead.ts';
import { widthProfile } from './pulls.ts';

export function press(studio: Studio, start: Point, hit: TouchPoint): Drag {
    const body = studio.book.current;
    button('grip').hidden = true;
    const ring = element('rootMark');
    ring.setAttribute('visibility', 'visible');
    ring.setAttribute('cx', String(start.x));
    ring.setAttribute('cy', String(start.y));
    ring.classList.add('holding');
    const { part } = hit;
    const distance = (p: Point) => Math.hypot(p.x - hit.at.x, p.y - hit.at.y);
    const rim = body.outline.reduce((a, b) => distance(a) < distance(b) ? a : b);
    element('hint').textContent = part ? '← Thinner · Thicker →' : '↑ Pull out · ↓ Push in';
    const facing = studio.stage.depth(1);
    let vertical: boolean | undefined;
    function shape(point: Point) {
        if (part) {
            const dx = point.x - start.x;
            if (Math.abs(dx) < 3) {
                return body;
            }
            const widths = widthProfile(part, hit.at, dx / 145);
            if (widths.every((value, i) => value === (part.widths?.[i] ?? part.radius))) {
                return body;
            }
            return { ...body, parts: body.parts.map((p) => p === part ? { ...part, widths } : p) };
        }
        const dx = point.x - start.x;
        const dy = point.y - start.y;
        vertical ??= Math.abs(dy) > Math.abs(dx);
        if (vertical) {
            const motion = studio.stage.depth(-dy * 1.3 / studio.stage.unit);
            return Math.abs(dy) < 3 ? body : studio.stage.shape(body, { at: hit.at, motion, cut: dy > 0 });
        }
        const delta = studio.stage.offset(dx, dy);
        if (body.strokes?.length || facing.z < .95) {
            return studio.stage.shape(body, { at: hit.at, motion: delta, cut: false });
        }
        return knead(body, { ...rim, z: 0 }, delta);
    }
    return {
        move(point) {
            ring.setAttribute('cx', String(part ? start.x : point.x));
            ring.setAttribute('cy', String(part ? start.y : point.y));
            studio.preview(() => shape(point), !part);
        },
        end(point, moved) {
            const next = moved && !near(point, start, 2) ? shape(point) : body;
            if (next !== body) {
                studio.commit(next);
                if (part) {
                    studio.select(next.parts.find((p) => p.id === part.id));
                }
            }
            else {
                studio.refresh();
                if (!part && moved && !near(point, start, 2)) {
                    element('hint').textContent = body.strokes?.length === drawingLimits.strokes
                        ? 'Clay full · Undo to reshape'
                        : 'Try a smaller pull';
                }
            }
        }
    };
}
