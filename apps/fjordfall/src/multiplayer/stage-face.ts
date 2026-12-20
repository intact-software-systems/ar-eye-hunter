import { computeLooseMounts } from '../drawing/block-mount.ts';
import {
    AREA,
    computeVolume,
    GRID_SIZE
} from '../drawing/extrusion.ts';
import { resolveFillInk } from '../drawing/forms/outline-volume.ts';
import { projectBlocks, resolveDrawingSide } from '../layers/projection/block-projections.ts';
import { paintFaces } from '../materials/face-paint.ts';
import type { WorldObject } from '../world/fjord-world.ts';

const eyes = { Pair: '#...#', Eye: '..#..', Lens: '..#..', Lid: '.###.' };
const mouths = {
    Smile: ['.#.#.', '..#..'],
    Fangs: ['.###.', '.#.#.'],
    Surprise: ['..#..', '..#..']
};

// A room can carry ordinary surface paint but not an animated solo mount.
export function stageFace(source: WorldObject, copy: WorldObject): WorldObject {
    const design = source.faceDesign;
    if (!design) {
        return copy;
    }
    const volume = computeVolume(source.sketch);
    if (computeLooseMounts(source, volume.cells).needsFace) {
        return copy;
    }
    const view = projectBlocks(copy)[resolveDrawingSide(copy.forward)];
    const { width, height, blocks, face } = view;
    const block = Math.floor(design.face / 6);
    const x = (block % GRID_SIZE - volume.minX + .5) * width / (volume.maxX - volume.minX + 1);
    const y = (Math.floor(block % AREA / GRID_SIZE) - volume.minRow + .5) * height /
        (volume.maxRow - volume.minRow + 1);
    const eyeRow = width < 5 && design.style === 'Pair' ? '.#.#.' : eyes[design.style];
    const rows = [eyeRow];
    if (design.mouth) {
        if (height >= 4) {
            rows.push('.....');
        }
        rows.push(...mouths[design.mouth]);
    }
    const offsets = rows.flatMap((row, dy) => [...row].flatMap((mark, dx) => mark === '#' ? [{ dx: dx - 2, dy }] : []));

    // Slide the expression to the nearest intact patch. Never bridge a hole or add blocks.
    let best = Infinity;
    let pixels: number[] = [];
    for (const [index, cell] of blocks.entries()) {
        if (cell < 0) {
            continue;
        }
        const column = index % width;
        const distance = Math.hypot(column + .5 - x, Math.floor(index / width) + .5 - y);
        if (distance >= best) {
            continue;
        }
        const marks = offsets.map(({ dx, dy }) => index + dx + dy * width);
        if (offsets.every(({ dx }, i) => column + dx >= 0 && column + dx < width && blocks[marks[i]] >= 0)) {
            best = distance;
            pixels = marks;
        }
    }
    if (!pixels.length) {
        return copy;
    }
    const hits = pixels.map((pixel) => ({ block: blocks[pixel], face }));
    const ink = resolveFillInk({ ...copy.sketch, grid: pixels.map((pixel) => view.inks[pixel]) });
    return { ...copy, sketch: paintFaces(copy.sketch, view.visible.cells, { hits, ink }) };
}
