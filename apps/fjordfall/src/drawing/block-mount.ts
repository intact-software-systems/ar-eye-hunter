import type { WorldObject } from '../world/fjord-world.ts';
import { adjacentCell } from './extrusion.ts';

export function isExposedFace(face: number, cells: Uint8Array) {
    const block = Math.floor(face / 6);
    return Number.isInteger(face) && !!cells[block] && !cells[adjacentCell(block, face % 6)];
}

export function hiddenSupport(item: WorldObject, face: number) {
    return item.parts?.some((part) => part.hidden && part.blocks.includes(Math.floor(face / 6)));
}

interface LooseMounts {
    readonly needsFin: boolean;
    readonly needsFace: boolean;
}

export function computeLooseMounts(item: WorldObject, cells: Uint8Array): LooseMounts {
    const { swimDesign, faceDesign } = item;
    const needsFin = !!swimDesign?.fin && !isExposedFace(swimDesign.fin.face, cells);
    const needsFace = !!faceDesign &&
        (!isExposedFace(faceDesign.face, cells) || !!hiddenSupport(item, faceDesign.face));
    return { needsFace, needsFin };
}

export function remapMounts(
    before: WorldObject,
    after: WorldObject,
    moveFace: (block: number, face: number) => number
) {
    const { swimDesign, faceDesign } = before;
    const fin = swimDesign?.fin;
    function address(face: number) {
        const side = face % 6;
        return moveFace(Math.floor(face / 6), side) * 6 + side;
    }
    return {
        ...(fin && swimDesign === after.swimDesign
            ? { swimDesign: { ...swimDesign, fin: { ...fin, face: address(fin.face) } } }
            : {}),
        ...(faceDesign && faceDesign === after.faceDesign
            ? { faceDesign: { ...faceDesign, face: address(faceDesign.face) } }
            : {})
    };
}
