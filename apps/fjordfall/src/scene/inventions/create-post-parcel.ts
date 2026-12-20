import { LandscapeBlocks } from '../landscape/landscape-blocks.ts';

export function createPostParcel() {
    const parcel = new LandscapeBlocks();
    const ribbon = 0xffdc52;
    parcel.add([0, .14, 0], [.38, .28, .34], 0xc63248);
    parcel.add([0, .285, 0], [.41, .07, .37], 0xff6352);
    parcel.add([0, .165, 0], [.075, .33, .38], ribbon);
    parcel.add([0, .165, 0], [.42, .33, .065], ribbon);
    for (const side of [-1, 1]) {
        parcel.add([side * .105, .36, 0], [.035, .08, .065], ribbon);
        parcel.add([side * .07, .4, 0], [.105, .035, .065], ribbon);
        parcel.add([0, .36, side * .095], [.055, .08, .035], ribbon);
        parcel.add([0, .4, side * .06], [.055, .035, .105], ribbon);
    }
    parcel.add([0, .36, 0], [.09, .075, .09], 0xff9735);
    return parcel.createMesh(null);
}
