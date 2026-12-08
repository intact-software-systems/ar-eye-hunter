import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

export type BrushStyle = 'paint' | 'pencil' | 'chalk';

export interface Brush {
    readonly label: string;
    readonly color: string;
    readonly edge: string;
    readonly shine: string;
}

export interface BoardPoint {
    readonly x: number;
    readonly y: number;
}

export interface BoardStroke {
    readonly points: readonly BoardPoint[];
    readonly style: BrushStyle;
}

export interface DrawingInk {
    readonly style: BrushStyle;
    readonly packed: readonly number[];
}

export interface DrawingStroke extends DrawingInk {
    readonly strokeId: string;
    readonly owner: string;
}

export type DrawingInkRejection = 'malformed-ink';

export const MAX_SHAPES = 16;
export const MAX_STROKE_POINTS = 144;
export const BOARD_SIZE = { width: 16, height: 9, strokeRadius: 0.085 };

export const BRUSHES: Readonly<Record<BrushStyle, Brush>> = {
    paint: { label: 'Paint', color: '#f15d43', edge: '#8b352e', shine: '#ff9f6e' },
    pencil: { label: 'Pencil', color: '#514b58', edge: '#24242f', shine: '#c2b6a9' },
    chalk: { label: 'Chalk', color: '#bfeff0', edge: '#38737d', shine: '#fcf9dc' }
};

/** Every brush, in the order the palette offers them. */
export const BRUSH_STYLES: readonly BrushStyle[] = Object.keys(BRUSHES).filter(isBrushStyle);

// Compact hundredths of a board unit keep a full sixteen-stroke snapshot below
// the room transport limit. Every device renders the same accepted coordinates.
const PACKED_UNITS_PER_BOARD_UNIT = 100;
const MAX_PACKED_X = BOARD_SIZE.width * PACKED_UNITS_PER_BOARD_UNIT;
const MAX_PACKED_Y = BOARD_SIZE.height * PACKED_UNITS_PER_BOARD_UNIT;
const SIMPLIFY_TOLERANCE = 0.025;

export function decodeDrawingInk(value: unknown): Either<DrawingInkRejection, DrawingInk> {
    if (!isApiJsonObject(value) || !isBrushStyle(value.style) || !isPackedInk(value.packed)) {
        return Either.ofLeft('malformed-ink');
    }
    return Either.ofRight({ style: value.style, packed: value.packed });
}

export function toDrawingInk(stroke: BoardStroke): DrawingInk {
    const points = stroke.points;
    const count = Math.min(MAX_STROKE_POINTS, points.length);
    const packed: number[] = [];
    for (let index = 0; index < count; index++) {
        const point = points[Math.round(index * (points.length - 1) / Math.max(1, count - 1))];
        packed.push(
            Math.round(point.x * PACKED_UNITS_PER_BOARD_UNIT),
            Math.round(point.y * PACKED_UNITS_PER_BOARD_UNIT)
        );
    }
    return { style: stroke.style, packed };
}

export function toBoardStroke(ink: DrawingInk): BoardStroke {
    const points: BoardPoint[] = [];
    for (let index = 0; index < ink.packed.length; index += 2) {
        points.push({
            x: ink.packed[index] / PACKED_UNITS_PER_BOARD_UNIT,
            y: ink.packed[index + 1] / PACKED_UNITS_PER_BOARD_UNIT
        });
    }
    return { points, style: ink.style };
}

// Keep corners and endpoints, including the open ends of a hook. Sampling a
// slow stroke more often must not turn the same length of ink into more mass.
export function computeSimplifiedStroke(points: readonly BoardPoint[]): BoardPoint[] {
    if (points.length < 3) {
        return points.slice();
    }
    const split = computeFarthestPointIndex(points);
    if (split === 0) {
        return [points[0], points[points.length - 1]];
    }
    return computeSimplifiedStroke(points.slice(0, split + 1)).slice(0, -1)
        .concat(computeSimplifiedStroke(points.slice(split)));
}

function computeFarthestPointIndex(points: readonly BoardPoint[]): number {
    const start = points[0];
    const end = points[points.length - 1];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    let split = 0;
    let largest = SIMPLIFY_TOLERANCE * SIMPLIFY_TOLERANCE;
    for (let index = 1; index < points.length - 1; index++) {
        const point = points[index];
        const projection = lengthSquared > 0
            ? ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared
            : 0;
        const fraction = Math.max(0, Math.min(1, projection));
        const distance = (point.x - start.x - fraction * dx) ** 2 + (point.y - start.y - fraction * dy) ** 2;
        if (distance > largest) {
            largest = distance;
            split = index;
        }
    }
    return split;
}

function isBrushStyle(value: unknown): value is BrushStyle {
    return typeof value === 'string' && Object.hasOwn(BRUSHES, value);
}

function isPackedInk(value: unknown): value is readonly number[] {
    return Array.isArray(value) && value.length >= 2 && value.length <= MAX_STROKE_POINTS * 2 &&
        value.length % 2 === 0 &&
        value.every((coordinate, index) =>
            Number.isInteger(coordinate) && coordinate >= 0 &&
            coordinate <= (index % 2 === 1 ? MAX_PACKED_Y : MAX_PACKED_X)
        );
}
