// Rows run down from the eaves. Each wall bay is interchangeable, including the lift gate.
const beam = [
    'EEEEEEEEEEEEEEEEEEEE',
    'BBBBBBBBBBBBBBBBBBBB',
    'B211111111111111112B',
    'BBEEEEEEEEEEEEEEEEBB'
];
const foundation = [
    '11BBBBBBBBBBBBBBBB11',
    'EEEEEEEEEEEEEEEEEEEE',
    'CCCCCDCCCCCCCDCCCCCC',
    'DDDDDDDDDDDDDDDDDDDD'
];

export const wall = [
    ...beam,
    '11411444444444411411',
    '11441144444444114411',
    '11444114444441144411',
    '11444411444411444411',
    '11444441144114444411',
    '11444444111144444411',
    '11444444422444444411',
    '11444444422444444411',
    '11444444111144444411',
    '11444441144114444411',
    '11444411444411444411',
    '11444114444441144411',
    '11441144444444114411',
    '11411444444444411411',
    '11444444444444444411',
    '11444444444444444411',
    '11444444444444444411',
    '11444444444444444411',
    ...foundation
];

export const cottageWindow = [
    ...beam,
    '11444444444444444411',
    '11444441111114444411',
    '11444111122111144411',
    '114411EEEEEEEE114411',
    '11411E322EE223E11411',
    '11411E222EE222E11411',
    '11411E122EE221E11411',
    '11411E222EE222E11411',
    '11411EEEEEEEEEE11411',
    '11411E322EE223E11411',
    '11411E222EE222E11411',
    '11411E221EE122E11411',
    '11411EEEEEEEEEE11411',
    '11411111111111111411',
    '1144BB44444444BB4411',
    '11444444444444444411',
    '11444444444444444411',
    '11444444444444444411',
    ...foundation
];

export const door = [
    ...beam,
    '11111111111111111111',
    '11EEEEEEEEEEEEEEEE11',
    '11E99999922999999E11',
    '11E99999211299999E11',
    '11E99992111129999E11',
    '11E99921111112999E11',
    '11E99992111129999E11',
    '11E99999211299999E11',
    '11E99999922999999E11',
    '11E999999EE999999E11',
    '11E999999EE999999E11',
    '11E999992EE299999E11',
    '11E999992EE299999E11',
    '11E999999EE999999E11',
    '11E999999EE999999E11',
    '11E999999EE999999E11',
    '11EEEE999EE999EEEE11',
    '11E999999EE999999E11',
    '11E999999EE999999E11',
    '11E999999EE999999E11',
    '11EEEEEEEEEEEEEEEE11',
    'BBBBBBBBBBBBBBBBBBBB'
];

const rose = [
    '   1111   ',
    ' 11EEEE11 ',
    ' 1E1222E1 ',
    '1E221122E1',
    '1E211112E1',
    '1E211112E1',
    '1E221122E1',
    ' 1E2222E1 ',
    ' 11EEEE11 ',
    '   1111   '
];

export function computeGable() {
    const rows: string[] = [];
    for (let row = 0; row < 22; row++) {
        const half = Math.min(32, 5 + Math.floor(row * 1.6));
        const course = [];
        for (let x = 0; x < half; x++) {
            const edge = half - x;
            const tile = row === 0 || edge < 5 ? 'E' : '1';
            course.push(edge <= 7 ? tile : '4');
        }
        const band = [...course.slice().reverse(), ...course];
        const carving = rose[row - 9];
        if (carving) {
            band.splice(half - 5, 10, ...carving.replaceAll(' ', '4'));
        }
        rows.push(band.join(''));
    }
    return rows;
}
