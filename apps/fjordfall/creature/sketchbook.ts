import { rallar } from '@shared-web/browser/rallar.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { validWidths } from './play/widths.ts';
import type { Stroke } from './volume/field.ts';
import { validSolidPoint, validSolidStrokes } from './volume/record.ts';

import type { Point, Point3 } from './clay.ts';

export interface Limb {
    readonly id: string;
    readonly colour: string;
    readonly radius: number;
    readonly widths?: readonly number[];
    readonly points: readonly Point3[];
}

export interface Creature {
    readonly raw: readonly Point[];
    readonly outline: readonly Point[];
    readonly colour: string;
    readonly fullness: number;
    readonly strokes?: readonly Stroke[];
    readonly parts: readonly Limb[];
}

interface OpenSketchbook {
    readonly book: Sketchbook;
    readonly save: () => Promise<void>;
}

interface Page {
    readonly editingOutline: boolean;
    readonly drawing: Creature;
    readonly finish: Creature | undefined;
}

interface SketchbookRecord {
    readonly version: 1;
    readonly pages: readonly Page[];
    readonly cursor: number;
}

export const drawingLimits = { raw: 2048, strokes: 96, parts: 48, points: 1024, coordinate: 1024 } as const;

const pageLimit = 40;

function blankPaper(): Creature {
    return { raw: [], outline: [], colour: '#ef795d', fullness: 1, parts: [] };
}

export class Sketchbook {
    private pages: Page[] = [{
        drawing: blankPaper(),
        editingOutline: false,
        finish: undefined
    }];
    private cursor = 0;

    get current() {
        return this.pages[this.cursor].drawing;
    }
    get canUndo() {
        return this.cursor > 0;
    }
    get canRedo() {
        return this.cursor + 1 < this.pages.length;
    }
    get hasFinish() {
        return this.pages[this.cursor].finish !== undefined;
    }
    get original() {
        return this.pages[this.cursor].editingOutline;
    }

    newPaper() {
        this.commit(blankPaper());
    }

    commit(next: Creature) {
        this.append({ editingOutline: false, drawing: next, finish: this.pages[this.cursor].finish });
    }

    undo() {
        if (this.canUndo) {
            this.cursor--;
        }
    }

    redo() {
        if (this.canRedo) {
            this.cursor++;
        }
    }

    restoreOriginal() {
        if (this.current.outline.length) {
            const drawing = { ...blankPaper(), raw: this.current.raw, colour: this.current.colour };
            this.append({ editingOutline: true, drawing, finish: this.pages[this.cursor].finish ?? this.current });
        }
    }

    restoreFinish() {
        const finish = this.pages[this.cursor].finish;
        if (finish) {
            this.append({ editingOutline: false, drawing: finish, finish: undefined });
        }
    }

    toRecord(): SketchbookRecord {
        return { version: 1, pages: this.pages.slice(), cursor: this.cursor };
    }

    static readonly fromRecord = function decodeSketchbook (value: unknown): Sketchbook {
        if (!isSketchbookRecord(value)) {
            throw new TypeError('Unreadable creature draft');
        }
        const book = new Sketchbook();
        book.pages = value.pages.slice();
        book.cursor = value.cursor;
        return book;
    };

    private append(page: Page) {
        this.pages.splice(this.cursor + 1, this.pages.length, page);
        if (this.pages.length > pageLimit) {
            this.pages.shift();
        }
        this.cursor = this.pages.length - 1;
    }
}

function isSketchbookRecord(value: unknown): value is SketchbookRecord {
    if (
        !isApiJsonObject(value) || value.version !== 1 || !Array.isArray(value.pages) || value.pages.length > pageLimit
    ) {
        return false;
    }
    const cursor = value.cursor;
    if (typeof cursor !== 'number' || !Number.isInteger(cursor) || cursor < 0 || cursor >= value.pages.length) {
        return false;
    }
    for (const page of value.pages) {
        if (!isApiJsonObject(page) || typeof page.editingOutline !== 'boolean' || !isCreature(page.drawing)) {
            return false;
        }
        if (page.finish !== undefined && (!isCreature(page.finish) || !page.finish.outline.length)) {
            return false;
        }
    }
    return true;
}

function isCreature(value: unknown): value is Creature {
    if (!isApiJsonObject(value) || !isColour(value.colour) || !isStroke(value.raw) || !isStroke(value.outline)) {
        return false;
    }
    if (typeof value.fullness !== 'number' || !(value.fullness >= .35 && value.fullness <= 2.2)) {
        return false;
    }
    if (!Array.isArray(value.parts) || value.parts.length > drawingLimits.parts) {
        return false;
    }
    if (
        !validSolidStrokes(value.strokes, drawingLimits, value.outline.length)
    ) {
        return false;
    }
    if (!value.outline.length) {
        return value.parts.length === 0;
    }
    const ids = new Set<string>();
    for (const part of value.parts) {
        if (!isLimb(part) || ids.has(part.id)) {
            return false;
        }
        ids.add(part.id);
    }
    return value.raw.length >= 3 && value.outline.length >= 3;
}

function isLimb(value: unknown): value is Limb {
    if (
        !isApiJsonObject(value) || typeof value.id !== 'string' || !value.id.length || value.id.length > 128 ||
        !isColour(value.colour)
    ) {
        return false;
    }
    if (typeof value.radius !== 'number' || !(value.radius > 0 && value.radius <= 1)) {
        return false;
    }
    if (!validWidths(value.widths)) {
        return false;
    }
    const points = value.points;
    return Array.isArray(points) && points.length > 0 && points.length <= drawingLimits.points &&
        Array.from(points).every((point) => validSolidPoint(point, drawingLimits.coordinate));
}

function isStroke(value: unknown): value is readonly Point[] {
    return Array.isArray(value) && value.length <= drawingLimits.raw &&
        Array.from(value).every((point) => isApiJsonObject(point) && isCoordinate(point.x) && isCoordinate(point.y));
}

function isCoordinate(value: unknown): value is number {
    return typeof value === 'number' && Math.abs(value) <= drawingLimits.coordinate;
}

function isColour(value: unknown): value is string {
    return typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value);
}

export async function openBook(): Promise<OpenSketchbook> {
    if (typeof indexedDB === 'undefined') {
        throw new Error('Creature Studio requires IndexedDB');
    }
    const store = await rallar.data.open<SketchbookRecord>('creature-studio', {
        dbName: 'fjordfall-creature-studio',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    try {
        const draft = await store.get('draft');
        const book = draft === undefined ? new Sketchbook() : Sketchbook.fromRecord(draft);

        async function save() {
            const record = book.toRecord();
            if (!isSketchbookRecord(record)) {
                throw new TypeError('Cannot save invalid creature draft');
            }
            await store.set('draft', record);
        }

        return { book, save };
    }
    catch (error) {
        await store.close();
        throw error;
    }
}
