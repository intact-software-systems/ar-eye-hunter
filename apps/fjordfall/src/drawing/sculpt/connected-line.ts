import { GRID_SIZE } from '../extrusion.ts';

// Cross one grid boundary at a time. Diagonal contacts alone leave a split between blocks.
export function* connectedLine(from: number, to: number) {
    let pixel = from;
    const dx = to % GRID_SIZE - from % GRID_SIZE;
    const dy = Math.floor(to / GRID_SIZE) - Math.floor(from / GRID_SIZE);
    const width = Math.abs(dx), height = Math.abs(dy);
    let x = 0, y = 0;
    yield pixel;
    while (x < width || y < height) {
        if ((2 * x + 1) * height < (2 * y + 1) * width) {
            pixel += Math.sign(dx);
            x++;
        }
        else {
            pixel += Math.sign(dy) * GRID_SIZE;
            y++;
        }
        yield pixel;
    }
}

export function connectedPath(points: readonly number[]) {
    const path = [points[0]];
    for (let i = 1; i < points.length; i++) {
        for (const point of connectedLine(points[i - 1], points[i])) {
            if (point !== path.at(-1)) {
                path.push(point);
            }
        }
    }
    return path;
}
