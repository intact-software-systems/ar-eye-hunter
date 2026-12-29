import type { Point } from './clay.ts';
import { inflate, near, pullOutline, startPath } from './drawing.ts';
import { element } from './elements.ts';
import { trace } from './feedback.ts';
import type { Drag } from './gesture.ts';
import { drawingLimits } from './sketchbook.ts';
import type { Studio } from './studio.ts';

export function beginOutline(studio: Studio, contact: Point): Drag {
    const { book, stage } = studio;
    const drawing = book.current;
    const start = stage.paper(contact);
    const tolerance = Math.max(.24, 18 / stage.unit);
    const editing = book.original;
    const path = editing ? drawing.raw.slice() : startPath(drawing.raw, start, tolerance);
    if (!path || (editing && !path.some((p) => near(p, start, tolerance)))) {
        const message = editing ? 'Start on the outline' : 'Continue from either end or undo';
        element('hint').textContent = message;
        return {
            move: () => {},
            end: () => {
                element('hint').textContent = message;
            }
        };
    }
    const colour = editing ? drawing.colour : studio.colour;
    element('welcome').hidden = true;
    element('hint').textContent = '';
    let preview = path;
    return {
        move(point) {
            const end = stage.paper(point);
            if (editing) {
                preview = pullOutline(path, start, end);
            }
            else if (path.length <= drawingLimits.raw) {
                path.push(end);
            }
            trace(stage, preview, colour);
        },
        end(point, moved) {
            if (!moved || (editing && near(point, contact, 1))) {
                studio.refresh();
                return;
            }
            if (preview.length > drawingLimits.raw) {
                studio.refresh();
                element('hint').textContent = 'Try a shorter stroke.';
                return;
            }
            const next = inflate(preview, colour, tolerance);
            if (editing && !next.outline.length) {
                studio.refresh();
                element('hint').textContent = 'Try a smaller pull';
                return;
            }
            studio.commit(next);
        }
    };
}
