import type { Point, Point3 } from '../clay.ts';
import { addPart, anchor, extend } from '../drawing.ts';
import { button, element } from '../elements.ts';
import type { Drag } from '../gesture.ts';
import type { Creature, Limb } from '../sketchbook.ts';
import type { Studio } from '../studio.ts';
import { steadyStroke } from './assist.ts';
import { press } from './press.ts';
import { pullAt } from './pulls.ts';

export class Sculpt {
    private readonly studio: Studio;
    constructor(studio: Studio) {
        this.studio = studio;
    }
    draw(pointer: Point, current: Creature, at: Point3): Drag {
        const start = this.studio.stage.screen(at);
        const root = anchor(at, current.fullness);
        const limb: Limb = { id: crypto.randomUUID(), colour: this.studio.colour, points: [root], radius: .09 };
        const points = [root];
        let radius = limb.radius;
        const mark = element('rootMark');
        mark.setAttribute('cx', String(start.x));
        mark.setAttribute('cy', String(start.y));
        mark.setAttribute('visibility', 'visible');
        button('grip').hidden = true;
        return {
            hold: () => press(this.studio, pointer, { at }),
            move: (point) => {
                points.push(extend({ stage: this.studio.stage, root, start, point }));
                const reach = Math.hypot(point.x - start.x, point.y - start.y) / this.studio.stage.unit;
                radius = Math.max(radius, Math.min(.32, .09 + (reach - .45) * .29));
                const visible = points.length > 256
                    ? Array.from({ length: 256 }, (_, i) => points[Math.round(i * (points.length - 1) / 255)])
                    : points;
                this.studio.preview(addPart(current, { ...limb, radius, points: steadyStroke(visible) }));
            },
            end: (_, moved) => {
                if (moved) {
                    this.studio.commit(addPart(current, { ...limb, radius, points: steadyStroke(points) }));
                }
                else {
                    this.studio.select(undefined, root);
                }
            }
        };
    }

    grab(part: Limb, start: Point, at: Point3): Drag {
        const studio = this.studio;
        const body = studio.book.current;
        const contact = { x: at.x, y: at.y, z: at.z - part.points[0].z * (body.fullness - 1) };
        let next = part;
        const replace = () => ({ ...body, parts: body.parts.map((p) => p === part ? next : p) });
        return {
            hold: part.points.length > 1 ? () => press(studio, start, { part, at: contact }) : undefined,
            move: (point) => {
                if (part.points.length === 1) {
                    return;
                }
                button('grip').hidden = true;
                const delta = studio.stage.offset(point.x - start.x, point.y - start.y);
                next = { ...part, points: pullAt(part.points, contact, delta) };
                studio.preview(replace());
            },
            end: (_, moved) => {
                if (moved && next !== part) {
                    studio.commit(replace());
                }
                studio.select(next);
            }
        };
    }
}
