import { floodPixels, neighbours } from '../outline-regions.ts';

// Inset patches such as eyes or a badge can stand proud without thickening the silhouette.
export function raisedPaint(grid: readonly number[]) {
    // Flood from exposed paint, then extend the nearest body colour behind nested marks.
    const body = new Set<number>();
    for (const [pixel, ink] of grid.entries()) {
        if (ink && !body.has(pixel) && neighbours(pixel).some((i) => !grid[i])) {
            for (const member of floodPixels([pixel], (i) => grid[i] === ink)) {
                body.add(member);
            }
        }
    }
    const raised = new Map<number, number>();
    for (const pixel of body) {
        for (const next of neighbours(pixel)) {
            if (grid[next] && !body.has(next)) {
                body.add(next);
                raised.set(next, raised.get(pixel) ?? grid[pixel]);
            }
        }
    }
    return raised;
}
