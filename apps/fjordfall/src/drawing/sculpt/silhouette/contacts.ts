import { AREA } from '../../extrusion.ts';
import { neighbours } from '../../outline-regions.ts';

export function* contacts(point: number, cells: Uint8Array) {
    const sides = neighbours(point);
    const horizontal = sides.slice(0, 2).filter((side) => side >= 0);
    const vertical = sides.slice(2).filter((side) => side >= 0);
    const corners = horizontal.flatMap((x) => vertical.map((y) => ({ x, y, other: x + y - point })));
    for (let offset = 0; offset < cells.length; offset += AREA) {
        if (!cells[offset + point]) {
            continue;
        }
        for (const other of sides) {
            if (other >= 0 && cells[offset + other]) {
                yield { other, offset };
            }
        }
        // A one-pixel diagonal has no face-connected route around this corner.
        for (const { x, y, other } of corners) {
            if (cells[offset + other] && !cells[offset + x] && !cells[offset + y]) {
                yield { other, offset };
            }
        }
    }
}
