import { adjacentCell, AREA, GRID_SIZE, type Volume } from '../extrusion.ts';
import type { BlockStroke, Brush } from './block-stroke.ts';

// Check ownership at the support, including for Add where the destination is air.
export function blockDestinations(index: number, stroke: BlockStroke, volume: Volume) {
    const { mirror, lockedLayer } = stroke;
    const direct = !lockedLayer?.(index);
    const mirrored = mirror !== 'Off' && !lockedLayer?.(reflect(index, mirror, volume));
    if (!direct && !mirrored) {
        return [];
    }
    const destination = stroke.tool === 'Add' ? adjacentCell(index, stroke.hits[0].face) : index;
    if (destination < 0 || destination >= volume.cells.length) {
        return 'Outside the grid. Increase depth or choose another face.';
    }
    const destinations = direct ? [destination] : [];
    if (mirrored) {
        const cell = reflect(destination, mirror, volume);
        if (cell < 0 || cell >= volume.cells.length) {
            return 'The mirrored edit falls outside the grid.';
        }
        destinations.push(cell);
    }
    return destinations;
}

export function reflect(index: number, mirror: Brush['mirror'], volume: Volume) {
    const stride = mirror === 'Width' ? 1 : mirror === 'Height' ? GRID_SIZE : AREA;
    const axis = mirror === 'Width'
        ? volume.minX + volume.maxX
        : mirror === 'Height'
        ? volume.minRow + volume.maxRow
        : volume.minZ + volume.maxZ;
    const value = Math.floor(index / stride) % GRID_SIZE;
    const opposite = axis - value;
    return opposite < 0 || opposite >= GRID_SIZE ? -1 : index + (opposite - value) * stride;
}
