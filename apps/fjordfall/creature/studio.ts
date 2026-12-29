import type { Point, Point3 } from './clay.ts';
import { addPart, anchor, drawingLimitMessage, extend, inflate, near, reshape, startPath } from './drawing.ts';
import { button, element } from './elements.ts';
import { display, positionGrip, showProfile, trace } from './feedback.ts';
import { type CanvasActions, type Drag } from './gesture.ts';
import { Lesson } from './lesson.ts';
import type { SaveStatus } from './save.ts';
import { drawingLimits } from './sketchbook.ts';
import type { Creature, Limb, Sketchbook } from './sketchbook.ts';
import { mirror } from './sparkle.ts';
import type { Stage } from './stage.ts';

export class Studio implements CanvasActions {
    readonly book: Sketchbook;
    readonly stage: Stage;
    private readonly saves: SaveStatus;
    colour: string;
    selected?: Limb;
    private dot?: Point3;
    private turning = false;
    private comparing = false;
    private message = '';
    private gripVisible = true;
    private readonly lesson: Lesson;
    private ghost?: Limb;
    private rendering = 0;

    constructor(book: Sketchbook, stage: Stage, saves: SaveStatus) {
        this.book = book;
        this.stage = stage;
        this.saves = saves;
        this.colour = book.current.colour;
        this.lesson = new Lesson(element('paper'), element('lesson'), () => this.refresh());
        button('help').onclick = () => {
            this.turning = false;
            this.stage.front();
            this.lesson.open();
        };
        button('sparkle').onclick = () => this.suggest();
        button('keep').onclick = () => {
            if (this.ghost) {
                this.commit(addPart(this.book.current, { ...this.ghost, id: crypto.randomUUID() }));
            }
        };
        button('dismiss').onclick = () => this.cancel();
        this.selected = book.current.parts.at(-1);
        button('undo').onclick = () => this.edit(() => book.undo());
        button('redo').onclick = () => this.edit(() => book.redo());
        button('use').onclick = () => this.edit(() => book.restoreOriginal());
        button('restore').onclick = () => this.edit(() => book.restoreFinish());
        button('original').onclick = () => this.compare(true);
        button('back').onclick = () => this.compare(false);
        button('turn').onclick = () => {
            this.turning = !this.turning;
            this.refresh();
        };
        button('fit').onclick = () => {
            stage.front();
            this.turning = false;
            this.gripVisible = true;
            this.refresh();
        };
        button('dot').onclick = () => {
            if (!this.dot) {
                return;
            }
            const dot = { id: crypto.randomUUID(), colour: this.colour, points: [this.dot], radius: .115 };
            this.commit(addPart(book.current, dot));
        };
    }

    private suggest() {
        if (!this.selected || !this.stage.shell) {
            return;
        }
        const proposal = mirror(this.book.current, this.selected, this.stage.shell);
        if (typeof proposal === 'string') {
            this.message = proposal;
        }
        else {
            this.message = '';
            this.ghost = proposal;
        }
        this.refresh();
    }

    private compare(value: boolean) {
        this.comparing = value;
        this.refresh();
    }
    private edit(action: () => void) {
        this.ghost = undefined;
        action();
        this.dot = undefined;
        this.selected = this.book.current.parts.at(-1);
        this.turning = false;
        this.comparing = false;
        this.gripVisible = true;
        this.message = '';
        void this.saves.request();
        this.refresh();
    }
    commit(next: Creature) {
        const limit = drawingLimitMessage(next);
        if (limit) {
            this.message = limit;
            this.refresh();
            return;
        }
        this.edit(() => this.book.commit(next));
    }
    private get tolerance() {
        return Math.max(.24, 18 / this.stage.unit);
    }
    private positionGrip(body: Creature) {
        positionGrip({
            stage: this.stage,
            selected: body.parts.find((part) => part.id === this.selected?.id),
            visible: !this.ghost && !this.turning && !this.comparing && !!body.outline.length && this.gripVisible
        });
    }
    refresh() {
        if (this.rendering) {
            cancelAnimationFrame(this.rendering);
        }
        this.rendering = 0;
        element('profile').hidden = true;
        const current = this.book.current;
        const body = current.outline.length > 0;
        const compare = this.comparing;

        this.stage.show(current, this.ghost);
        if (compare) {
            this.stage.front();
        }
        trace(this.stage, body && !compare ? [] : current.raw, current.colour);
        display({
            current,
            guided: this.lesson.active,
            suggesting: !!this.ghost,
            compare,
            book: this.book,
            dot: this.dot,
            turning: this.turning,
            gripVisible: this.gripVisible,
            selected: this.selected,
            message: this.message
        });
        this.positionGrip(current);
        this.lesson.update(current, this.stage, this.selected);
    }
    nudge(step: Point) {
        const part = this.selected;
        const body = this.book.current;
        const next = reshape({
            body,
            part,
            delta: this.stage.offset(step.x * 12, step.y * 12),
            vertical: -step.y * .1
        });
        if (!part && next.fullness === body.fullness) {
            return;
        }
        this.commit(next);
        this.selected = part && next.parts.find((p) => p.id === part.id);
        if (!part) {
            this.message = 'Fullness ' + Math.round(next.fullness * 100) + '%';
        }
        this.refresh();
    }
    turn(dx: number, dy: number, zoom: number) {
        if (!this.book.current.outline.length || this.comparing) {
            return;
        }
        this.dot = undefined;
        this.gripVisible = false;
        this.stage.turn(dx * 3 / this.stage.unit, dy * 3 / this.stage.unit);
        this.stage.setZoom(this.stage.magnification * zoom);
        this.refresh();
    }
    cancel() {
        this.ghost = undefined;
        this.refresh();
    }

    begin(start: Point, grip: boolean): Drag {
        if (this.ghost) {
            this.cancel();
        }
        const current = this.book.current;
        this.message = '';
        if (!current.outline.length) {
            return this.drawBody(start, current);
        }
        if (grip) {
            return this.pull(start, current);
        }
        const hit = this.stage.hit(start);
        if (!hit || this.turning) {
            let last = start;
            return {
                move: (point) => {
                    this.turn(point.x - last.x, point.y - last.y, 1);
                    last = point;
                },
                end: () => this.refresh()
            };
        }
        if (hit.part) {
            const part = hit.part;
            return {
                move: () => {
                    element('hint').textContent = 'Start a new line on the body';
                },
                end: (_, moved) => {
                    this.selected = part;
                    this.dot = undefined;
                    this.gripVisible = true;
                    if (moved) {
                        this.message = 'Start a new line on the body';
                    }
                    this.refresh();
                }
            };
        }
        return this.drawPart(start, current, hit.at);
    }

    private drawPart(start: Point, current: Creature, at: Point3): Drag {
        const root = anchor(at, current.fullness);
        const limb: Limb = { id: crypto.randomUUID(), colour: this.colour, points: [root], radius: .14 };
        const points = [root];
        const mark = element('rootMark');
        mark.setAttribute('cx', String(start.x));
        mark.setAttribute('cy', String(start.y));
        mark.setAttribute('visibility', 'visible');
        button('grip').hidden = true;
        return {
            move: (point) => {
                points.push(extend({ stage: this.stage, root, start, point, fullness: current.fullness }));
                const visible = points.length > 256
                    ? Array.from({ length: 256 }, (_, i) => points[Math.round(i * (points.length - 1) / 255)])
                    : points;
                this.preview(addPart(current, { ...limb, points: visible }));
            },
            end: (_, moved) => {
                if (moved) {
                    this.commit(addPart(current, { ...limb, points }));
                }
                else {
                    this.selected = undefined;
                    this.gripVisible = true;
                    this.dot = root;
                    this.refresh();
                }
            }
        };
    }

    private drawBody(start: Point, current: Creature): Drag {
        const path = startPath(current.raw, this.stage.paper(start), this.tolerance);
        element('welcome').hidden = true;
        element('hint').textContent = '';
        return {
            move: (point) => {
                path.push(this.stage.paper(point));
                trace(this.stage, path, this.colour);
            },
            end: (_, moved) => {
                if (path.length > drawingLimits.raw) {
                    this.message = 'Try a shorter stroke.';
                    this.refresh();
                    return;
                }
                if (moved) {
                    this.commit(inflate(path, this.colour, this.tolerance));
                }
                else {
                    this.refresh();
                }
            }
        };
    }
    private preview(body: Creature) {
        cancelAnimationFrame(this.rendering);
        this.rendering = requestAnimationFrame(() => {
            this.rendering = 0;
            this.stage.show(body);
            if (!button('grip').hidden) {
                this.positionGrip(body);
            }
        });
    }

    private pull(start: Point, body: Creature): Drag {
        let preview = body;
        const part = this.selected;
        return {
            move: (point) => {
                const dx = point.x - start.x;
                const dy = point.y - start.y;
                preview = reshape({ body, part, delta: this.stage.offset(dx, dy), vertical: -dy / this.stage.unit });
                this.preview(preview);
                if (!part) {
                    showProfile(this.stage, preview.fullness, body.colour);
                    element('hint').textContent = 'Fullness ' + Math.round(preview.fullness * 100) + '%';
                }
            },
            end: (point, moved) => {
                if (moved && !near(point, start, 1) && (part || preview.fullness !== body.fullness)) {
                    this.commit(preview);
                    this.selected = part && preview.parts.find((p) => p.id === part.id);
                }
                this.refresh();
            }
        };
    }
}
