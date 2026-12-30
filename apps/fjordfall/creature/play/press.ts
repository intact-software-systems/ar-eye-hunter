import type { Point } from '../clay.ts';
import { near } from '../drawing.ts';
import { button, element } from '../elements.ts';
import type { Drag } from '../gesture.ts';
import type { TouchPoint } from '../stage.ts';
import type { Studio } from '../studio.ts';
import { knead } from './knead.ts';

export function press(studio: Studio, start: Point, hit: TouchPoint): Drag {
    const body = studio.book.current;
    button('grip').hidden = true;
    const ring = element('rootMark');
    ring.setAttribute('visibility', 'visible');
    ring.setAttribute('cx', String(start.x));
    ring.setAttribute('cy', String(start.y));
    ring.classList.add('holding');
    element('hint').textContent = 'Pull or push the body';
    function shape(point: Point) {
        const delta = studio.stage.offset(point.x - start.x, point.y - start.y);
        return knead(body, hit.at, delta);
    }
    return {
        move(point) {
            ring.setAttribute('cx', String(point.x));
            ring.setAttribute('cy', String(point.y));
            studio.preview(() => shape(point));
        },
        end(point, moved) {
            const next = moved && !near(point, start, 2) ? shape(point) : body;
            if (next !== body) {
                studio.commit(next);
            }
            else {
                studio.refresh();
                if (moved && !near(point, start, 2)) {
                    element('hint').textContent = 'Try a smaller pull';
                }
            }
        }
    };
}
