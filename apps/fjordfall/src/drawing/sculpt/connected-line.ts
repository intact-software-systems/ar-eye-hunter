import { AREA, GRID_SIZE } from '../extrusion.ts';

// Cross the nearest cell face first. A flat line has no depth crossings.
export function* connectedLine(from: number, to: number) {
    const dx = to % GRID_SIZE - from % GRID_SIZE;
    const dy = Math.floor(to % AREA / GRID_SIZE) - Math.floor(from % AREA / GRID_SIZE);
    const dz = Math.floor(to / AREA) - Math.floor(from / AREA);
    const width = Math.abs(dx), height = Math.abs(dy), depth = Math.abs(dz);
    let block = from;
    let x = 0, y = 0, z = 0;
    yield block;
    while (x < width || y < height || z < depth) {
        // Each segment starts at the cell centre. An unchanged axis has infinite distance.
        const nextX = (x + .5) / width;
        const nextY = (y + .5) / height;
        const nextZ = (z + .5) / depth;
        if (nextZ < nextX && nextZ < nextY) {
            block += Math.sign(dz) * AREA;
            z++;
        }
        else if (nextX < nextY) {
            block += Math.sign(dx);
            x++;
        }
        else {
            block += Math.sign(dy) * GRID_SIZE;
            y++;
        }
        yield block;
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
