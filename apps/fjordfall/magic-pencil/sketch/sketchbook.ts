import { crosses, type Point } from '../../creature/clay.ts';

export interface Part {
    readonly points: Point[];
    readonly depth: number;
}

interface Page {
    parts: Part[];
    solid: boolean;
    alive: boolean;
}

export interface Pages {
    snap?: boolean;
    pages: Page[];
    index: number;
}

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

function validPart(part: Part) {
    return part && Number.isFinite(part.depth) && part.depth >= .05 && part.depth <= 3 &&
        Array.isArray(part.points) && part.points.length >= 3 && part.points.length <= 96 &&
        part.points.every((p) =>
            p && Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) <= 2 && Math.abs(p.y) <= 2
        ) && upright(part.points);
}

function validPage(page: Page) {
    return page && typeof page.solid === 'boolean' && typeof page.alive === 'boolean' &&
        Array.isArray(page.parts) && page.parts.length <= 32 && page.parts.every(validPart);
}

export class Sketchbook {
    snap = false;
    private pages: Page[] = [blank()];
    private index = 0;
    private history: Page[][] = [[]];
    get page() {
        return this.pages[this.index];
    }
    get number() {
        return this.index + 1;
    }
    get record(): Pages {
        return { pages: this.pages.slice(), index: this.index, snap: this.snap };
    }
    restore(data: Pages | undefined) {
        if (data === undefined) {
            return true;
        }
        if (
            !data || !Array.isArray(data.pages) || data.pages.length > 8 || !data.pages.every(validPage) ||
            !Number.isInteger(data.index) || !data.pages[data.index]
        ) {
            return false;
        }
        this.pages = data.pages.slice();
        this.index = data.index;
        this.snap = data.snap === true;
        this.history = this.pages.map(() => []);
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
            this.history.push([]);
        }
        this.index++;
    }
    previous() {
        this.index = Math.max(0, this.index - 1);
    }
    private change(page: Page) {
        const undo = this.history[this.index];
        undo.push(this.page);
        if (undo.length > 64) {
            undo.shift();
        }
        this.pages[this.index] = page;
    }
    get canUndo() {
        return this.history[this.index].length > 0;
    }
    undo() {
        this.pages[this.index] = this.history[this.index].pop() ?? this.page;
    }
    add(points: Point[]) {
        if (this.page.parts.length >= 32) {
            return false;
        }
        const width = Math.max(...points.map((p) => p.x)) - Math.min(...points.map((p) => p.x));
        const part = { points, depth: Math.min(.65, Math.max(.14, width * .48)) };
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
        if (!this.fits(part)) {
            return;
        }
        this.change({ ...this.page, parts: this.page.parts.map((old, i) => i === index ? part : old) });
    }
}
