import { AREA, GRID_SIZE } from '../../drawing/extrusion.ts';

export function cursorAfterKey(cursor: number, key: string) {
    const x = cursor % GRID_SIZE;
    switch (key) {
        case 'ArrowLeft':
            return x > 0 ? cursor - 1 : cursor;
        case 'ArrowRight':
            return x < GRID_SIZE - 1 ? cursor + 1 : cursor;
        case 'ArrowDown':
            return cursor + GRID_SIZE < AREA ? cursor + GRID_SIZE : cursor;
        case 'ArrowUp':
            return cursor >= GRID_SIZE ? cursor - GRID_SIZE : cursor;
    }
}
