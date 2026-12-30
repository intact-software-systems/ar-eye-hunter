import { beginOutline } from './begin-outline.ts';
import type { Point, Point3 } from './clay.ts';
import { addPart, drawingLimitMessage, near, reshape } from './drawing.ts';
import { button, element } from './elements.ts';
import { display, positionGrip, showProfile, trace } from './feedback.ts';
import { type CanvasActions, type Drag } from './gesture.ts';
import { Lesson } from './lesson.ts';
import { mirror } from './mirror.ts';
import { awake, isEye, wake } from './play/eyes.ts';
import { press } from './play/press.ts';
import { Sculpt } from './play/sculpt.ts';
import type { SaveStatus } from './save-status.ts';
import type { Creature, Limb, Sketchbook } from './sketchbook.ts';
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
    private cheer = 0;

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
        button('life').onclick = () => this.play();
        button('sparkle').onclick = () => this.suggest();
        button('keep').onclick = () => {
            if (this.ghost) {
                this.commit(addPart(this.book.current, { ...this.ghost, id: crypto.randomUUID() }));
            }
        };
        button('dismiss').onclick = () => this.cancel();
        this.selected = book.current.parts.at(-1);
        button('fresh').onclick = () => this.edit(() => book.newPaper());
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

    private playJump(motion: 'wake' | 'hop') {
        this.stage.frameForPlay();
        this.gripVisible = false;
        this.dot = undefined;
        this.selected = undefined;
        this.message = '';
        this.refresh();
        this.stage.puppet.start(motion);
        const cheer = element('cheer');
        cheer.hidden = false;
        this.cheer = window.setTimeout(() => cheer.hidden = true, 1100);
    }
    private play() {
        const body = this.book.current;
        if (awake(body)) {
            this.playJump('hop');
            return;
        }
        if (!this.stage.shell) {
            return;
        }
        const friend = wake(body, this.stage.shell);
        if (typeof friend === 'string') {
            this.message = friend;
            this.refresh();
            return;
        }
        this.stage.front();
        this.commit(friend);
        this.playJump('wake');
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
        if (next.outline.length && !awake(next)) {
            // Selection and grip updates may redraw the resting mesh before this gesture returns.
            queueMicrotask(() => this.stage.puppet.start('settle'));
        }
    }
    private positionGrip(body: Creature) {
        positionGrip({
            stage: this.stage,
            selected: body.parts.find((part) => part.id === this.selected?.id),
            visible: !this.ghost && !this.turning && !this.comparing && !!body.outline.length && this.gripVisible
        });
    }
    refresh() {
        clearTimeout(this.cheer);
        element('cheer').hidden = true;
        cancelAnimationFrame(this.rendering);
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
            return beginOutline(this, start);
        }
        if (grip) {
            return this.pull(start, current);
        }
        const hit = this.turning ? undefined : this.stage.contact(start);
        if (!hit) {
            let last = start;
            return {
                move: (point) => {
                    this.turn(point.x - last.x, point.y - last.y, 1);
                    last = point;
                },
                end: (_, moved) => {
                    if (!moved) {
                        this.selected = undefined;
                        this.dot = undefined;
                        this.gripVisible = false;
                    }
                    this.refresh();
                }
            };
        }
        if (isEye(hit.part)) {
            return {
                move: () => {},
                end: (_, moved) => {
                    if (!moved) {
                        this.playJump('hop');
                    }
                }
            };
        }
        const sculpt = new Sculpt(this);
        return hit.part
            ? sculpt.grab(hit.part, start, hit.at)
            : sculpt.draw(start, current, hit.at);
    }
    select(part?: Limb, dot?: Point3) {
        this.selected = part;
        this.gripVisible = true;
        this.dot = dot;
        this.refresh();
    }
    preview(body: Creature | (() => Creature), profile = false) {
        cancelAnimationFrame(this.rendering);
        this.rendering = requestAnimationFrame(() => {
            this.rendering = 0;
            const next = typeof body === 'function' ? body() : body;
            this.stage.show(next);
            if (profile) {
                showProfile(this.stage, next.fullness, next.colour);
            }
            if (!button('grip').hidden) {
                this.positionGrip(next);
            }
        });
    }

    private pull(start: Point, body: Creature): Drag {
        let preview = body;
        const part = this.selected;
        return {
            hold: part ? () => press(this, start, { part, at: part.points[part.points.length - 1] }) : undefined,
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
