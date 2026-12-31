export interface Placement {
    readonly shape: string;
    readonly facing: string;
    readonly action: string;
    readonly cells: readonly number[];
    readonly ends: readonly number[];
    readonly links: readonly number[];
    readonly points: number;
}

export const labels = Array.from({ length: 49 }, (_, i) => 'ABCDEFG'[i % 7] + (1 + Math.floor(i / 7)));
export const lighthouses = labels.map((_, i) =>
    i === 24 ? 5 : [3, 21, 27, 45].includes(i) ? 3 : [16, 18, 30, 32].includes(i) ? 2 : 0
);
export const shapes = [
    { name: 'Pier', path: [[0, 0], [1, 0], [2, 0]] },
    { name: 'Hook', path: [[0, 0], [1, 0], [2, 0], [2, 1]] },
    { name: 'Wake', path: [[0, 0], [1, 0], [1, 1], [2, 1]] },
    { name: 'Bend', path: [[0, 0], [1, 0], [1, 1]] },
    { name: 'Raft', path: [[0, 0], [1, 0]] }
];
export const facings = ['0°', '90°', '180°', '270°', 'flip-0°', 'flip-90°', 'flip-180°', 'flip-270°'];
export const placements = shapes.flatMap((shape) =>
    facings.flatMap((facing, index) => {
        const offsets = computeOffsets(shape.path, index);
        return labels.flatMap((label, anchor) => {
            const cells = offsets.map(([x, y]) => toCell(anchor, x, y));
            if (cells.includes(-1)) {
                return [];
            }
            const ends = [cells[0], cells[cells.length - 1]];
            return [{
                shape: shape.name,
                facing,
                action: [shape.name, facing, label].join(' '),
                cells,
                ends,
                links: ends.flatMap(
                    (cell) => [toCell(cell, 1, 0), toCell(cell, -1, 0), toCell(cell, 0, 1), toCell(cell, 0, -1)]
                ).filter((cell) => cell >= 0),
                points: cells.reduce((total, cell) => total + 1 + lighthouses[cell], 0)
            }];
        });
    })
);

export function computeOffsets(path: number[][], index: number) {
    return path.map(([x, y]) => {
        if (index >= 4) {
            x = -x;
        }
        for (let step = 0; step < index % 4; step++) {
            [x, y] = [-y, x];
        }
        return [x, y];
    });
}

function toCell(anchor: number, x: number, y: number) {
    const column = anchor % 7 + x;
    const row = Math.floor(anchor / 7) + y;
    return column < 0 || column > 6 || row < 0 || row > 6 ? -1 : row * 7 + column;
}
