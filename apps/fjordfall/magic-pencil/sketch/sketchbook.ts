import { crosses, type Point } from '../../creature/clay.ts';

export interface Part {
    readonly points: Point[];
    readonly depth: number;
    readonly colorIndex?: number;
}

export interface Pages {
    snap?: boolean;
    pages: Page[];
    index: number;
    history?: PageHistory[];
}

interface Page {
    parts: Part[];
    solid: boolean;
    alive: boolean;
}

interface PageHistory {
    readonly undo: Page[];
    readonly redo: Page[];
}

const savedSteps = 5;
const paletteSize = 6;

function blank(): Page {
    return { parts: [], solid: false, alive: false };
}

function upright(points: Point[]) {
    let area = 0;
    for (const [i, a] of points.entries()) {
        const b = points[(i + 1) % points.length];
        if (Math.hypot(b.x - a.x, b.y - a.y) < .0001) {
            return false;
        }
        area += a.x * b.y - a.y * b.x;
    }

    return area >= .006 && !crosses(points);
}

// Structured-clone saves can contain sparse arrays. Array.from makes every missing entry visible to validation.
function validPart(part: Part) {
    return part && Number.isFinite(part.depth) && part.depth >= .05 && part.depth <= 3 &&
        (part.colorIndex === undefined || Number.isInteger(part.colorIndex) && part.colorIndex >= 0 &&
                part.colorIndex < paletteSize) &&
        Array.isArray(part.points) && part.points.length >= 3 && part.points.length <= 96 &&
        Array.from(part.points).every((p) =>
            p && Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) <= 2 && Math.abs(p.y) <= 2
        ) && upright(part.points);
}

function validPage(page: Page) {
    return page && typeof page.solid === 'boolean' && typeof page.alive === 'boolean' &&
        Array.isArray(page.parts) && page.parts.length <= 32 && Array.from(page.parts).every(validPart);
}

function validStack(stack: Page[]) {
    return Array.isArray(stack) && stack.length <= savedSteps && Array.from(stack).every(validPage);
}

function validHistory(history: PageHistory[], count: number) {
    return Array.isArray(history) && history.length === count &&
        Array.from(history).every((entry) => entry && validStack(entry.undo) && validStack(entry.redo));
}

export class Sketchbook {
    snap = false;
    private pages: Page[] = [blank()];
    private index = 0;
    private history: PageHistory[] = [{ undo: [], redo: [] }];
    get page() {
        return this.pages[this.index];
    }

    get number() {
        return this.index + 1;
    }

    get record(): Pages {
        const history = this.history.map(({ undo, redo }) => ({
            undo: undo.slice(-savedSteps),
            redo: redo.slice(-savedSteps)
        }));
        return { pages: this.pages.slice(), index: this.index, snap: this.snap, history };
    }

    restore(saved: Pages | undefined) {
        if (saved === undefined) {
            return true;
        }
        if (
            !saved || !Array.isArray(saved.pages) || saved.pages.length > 8 ||
            !Array.from(saved.pages).every(validPage) ||
            !Number.isInteger(saved.index) || !saved.pages[saved.index] ||
            saved.history !== undefined && !validHistory(saved.history, saved.pages.length)
        ) {
            return false;
        }
        this.pages = saved.pages.slice();
        this.index = saved.index;
        this.snap = saved.snap === true;
        this.history = saved.history
            ? saved.history.map(({ undo, redo }) => ({ undo: undo.slice(), redo: redo.slice() }))
            : this.pages.map(() => ({ undo: [], redo: [] }));
        return true;
    }

    get canNext() {
        return this.number < this.pages.length || this.page.parts.length > 0 && this.number < 8;
    }

    next() {
        if (!this.canNext) {
            return;
        }
        if (this.number === this.pages.length) {
            this.pages.push(blank());
            this.history.push({ undo: [], redo: [] });
        }
        this.index++;
    }

    previous() {
        this.index = Math.max(0, this.index - 1);
    }

    private change(page: Page) {
        const { undo, redo } = this.history[this.index];
        redo.length = 0;
        undo.push(this.page);
        if (undo.length > 64) {
            undo.shift();
        }
        this.pages[this.index] = page;
    }

    get canUndo() {
        return this.history[this.index].undo.length > 0;
    }

    get canRedo() {
        return this.history[this.index].redo.length > 0;
    }

    undo() {
        const { undo, redo } = this.history[this.index];
        const previous = undo.pop();
        if (previous) {
            redo.push(this.page);
            this.pages[this.index] = previous;
        }
    }

    redo() {
        const { undo, redo } = this.history[this.index];
        const next = redo.pop();
        if (next) {
            undo.push(this.page);
            this.pages[this.index] = next;
        }
    }

    erase(index: number) {
        if (!Number.isInteger(index) || !this.page.parts[index]) {
            return false;
        }
        // Older pages derive colours from array order. Capture them before the indices shift.
        const parts = this.page.parts.map((part, i) => ({ ...part, colorIndex: part.colorIndex ?? i % paletteSize }));
        parts.splice(index, 1);
        this.change(parts.length ? { ...this.page, parts } : blank());
        return true;
    }

    add(points: Point[]) {
        if (this.page.parts.length >= 32) {
            return false;
        }
        const width = Math.max(...points.map((p) => p.x)) - Math.min(...points.map((p) => p.x));
        const parts = this.page.parts;
        const lastColor = parts.at(-1)?.colorIndex ?? parts.length - 1;
        const part = {
            points,
            depth: Math.min(.65, Math.max(.14, width * .48)),
            colorIndex: (lastColor + 1) % paletteSize
        };
        if (!validPart(part)) {
            return false;
        }
        this.change({ ...this.page, parts: [...this.page.parts, part] });
        return true;
    }

    toggle3D() {
        if (this.page.parts.length) {
            this.change({ ...this.page, solid: !this.page.solid });
        }
    }

    wake() {
        this.change({ ...this.page, alive: !this.page.alive });
    }

    pull(index: number, depth: number): Part {
        return { ...this.page.parts[index], depth: Math.max(.05, Math.min(3, depth)) };
    }

    reshape(index: number, anchor: Point, delta: Point): Part {
        const part = this.page.parts[index];
        const points = part.points.map((p) => {
            const weight = Math.max(0, 1 - Math.hypot(p.x - anchor.x, p.y - anchor.y) / .55);
            return { x: p.x + weight * delta.x, y: p.y + weight * delta.y };
        });
        return { ...part, points };
    }

    fits(part: Part) {
        return validPart(part);
    }

    replace(index: number, part: Part) {
        if (!this.page.parts[index] || !this.fits(part)) {
            return;
        }
        this.change({ ...this.page, parts: this.page.parts.map((old, i) => i === index ? part : old) });
    }
}
