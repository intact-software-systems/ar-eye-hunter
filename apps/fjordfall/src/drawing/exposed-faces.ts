import { AREA, GRID_SIZE } from './extrusion.ts';

export function* exposedFaces(cells: Uint8Array) {
    for (let i = 0; i < cells.length; i++) {
        if (!cells[i]) {
            continue;
        }
        if (i % GRID_SIZE === 0 || !cells[i - 1]) {
            yield { i, face: 0 };
        }
        if (i % GRID_SIZE === GRID_SIZE - 1 || !cells[i + 1]) {
            yield { i, face: 1 };
        }
        if (i % AREA < GRID_SIZE || !cells[i - GRID_SIZE]) {
            yield { i, face: 2 };
        }
        if (i % AREA >= AREA - GRID_SIZE || !cells[i + GRID_SIZE]) {
            yield { i, face: 3 };
        }
        if (!cells[i - AREA]) {
            yield { i, face: 4 };
        }
        if (!cells[i + AREA]) {
            yield { i, face: 5 };
        }
    }
}
