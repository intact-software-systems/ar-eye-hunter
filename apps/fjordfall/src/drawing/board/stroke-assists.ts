import { GRID_SIZE } from '../extrusion.ts';

export function computeSteadyPath(points: readonly number[]) {
    return points.map((point, index) => {
        if (index === 0 || index === points.length - 1) {
            return point;
        }
        const a = points[index - 1];
        const b = points[index + 1];
        const x = point % GRID_SIZE;
        const y = Math.floor(point / GRID_SIZE);
        const dx = Math.round((a % GRID_SIZE + b % GRID_SIZE - 2 * x) / 4);
        const dy = Math.round((Math.floor(a / GRID_SIZE) + Math.floor(b / GRID_SIZE) - 2 * y) / 4);
        // Correct at most one cell so sparse samples keep deliberate corners.
        return point + Math.sign(dx) + Math.sign(dy) * GRID_SIZE;
    });
}

export function computeCurvePath(points: readonly number[]) {
    const first = points[0];
    const last = points[points.length - 1];
    const x = first % GRID_SIZE;
    const y = Math.floor(first / GRID_SIZE);
    const dx = last % GRID_SIZE - x;
    const dy = Math.floor(last / GRID_SIZE) - y;
    const length = Math.hypot(dx, dy);
    if (!length) {
        return [first];
    }
    // Project the largest sideways excursion onto the normal of the chord.
    let bow = 0;
    for (const point of points) {
        const distance = ((Math.floor(point / GRID_SIZE) - y) * dx - (point % GRID_SIZE - x) * dy) / length;
        if (Math.abs(distance) > Math.abs(bow)) {
            bow = distance;
        }
    }
    if (!bow) {
        return [first, last];
    }
    const steps = 2 * Math.ceil(length + Math.abs(bow));
    const path: number[] = [];
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const offset = 4 * t * (1 - t) * bow / length;
        const column = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(x + t * dx - offset * dy)));
        const row = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(y + t * dy + offset * dx)));
        path.push(row * GRID_SIZE + column);
    }
    return path;
}

export function computeProgress(points: readonly number[]) {
    const distances = [0];
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        distances.push(
            distances[i - 1] +
                Math.hypot(a % GRID_SIZE - b % GRID_SIZE, Math.floor(a / GRID_SIZE) - Math.floor(b / GRID_SIZE))
        );
    }
    const total = distances[distances.length - 1];
    return total ? distances.map((distance) => distance / total) : undefined;
}

interface JoinEnd {
    readonly end: number;
    readonly point: number;
    readonly ink: number;
}

export function computeEndJoin(grid: readonly number[], { end, point, ink }: JoinEnd): readonly number[] {
    if (grid[point] === ink || !ink) {
        return [];
    }
    const x = point % GRID_SIZE;
    const y = Math.floor(point / GRID_SIZE);
    // Scan and round in the drawn orientation so ties reflect along with the stroke.
    const horizontal = end % GRID_SIZE === x ? 1 : -1;
    const vertical = Math.floor(end / GRID_SIZE) === y ? 1 : -1;
    let closest = Infinity;
    let result: number[] = [];
    for (let dy = -3; dy <= 3; dy++) {
        const row = y + vertical * dy;
        for (let dx = -3; dx <= 3; dx++) {
            const column = x + horizontal * dx;
            if (row < 0 || row >= GRID_SIZE || column < 0 || column >= GRID_SIZE) {
                continue;
            }
            const distance = dx * dx + dy * dy;
            if (distance >= closest || distance > 9 || grid[row * GRID_SIZE + column] !== ink) {
                continue;
            }
            const length = Math.max(Math.abs(dx), Math.abs(dy));
            const gap: number[] = [];
            for (let step = 1; step < length; step++) {
                const gapRow = y + vertical * Math.round(step * dy / length);
                const gapColumn = x + horizontal * Math.round(step * dx / length);
                gap.push(gapRow * GRID_SIZE + gapColumn);
            }
            if (gap.every((pixel) => !grid[pixel])) {
                closest = distance;
                result = gap;
            }
        }
    }
    return result;
}
