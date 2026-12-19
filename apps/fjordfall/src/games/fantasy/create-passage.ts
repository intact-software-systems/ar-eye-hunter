import { extrude } from '../../library/village/village-drawing.ts';

// Both sides share one trigger. At scale 1.4, 28 empty columns leave 3.92 metres for the ride.
export function createPassage(rows: readonly string[], depth: number) {
    const spacing = Math.max(...rows.map((row) => row.length)) + 28;
    return extrude(rows.map((row) => row.padEnd(spacing) + row), depth);
}
