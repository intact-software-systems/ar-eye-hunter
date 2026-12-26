export const chimney = [
    'EEEEEEEE',
    'CCCCCCCC',
    'DDDDDDDD',
    ' 44B444 ',
    ' B4444B ',
    ' 444B44 ',
    ' 4B4444 ',
    ' 44444B ',
    ' 444B44 ',
    ' B44444 ',
    ' DDCCDD ',
    'DDDDDDDD'
];

export const lamp = [
    '    22    ',
    '    EE    ',
    '   EEEE   ',
    '  EEDDEE  ',
    ' EEEDDEEE ',
    'EEEEEEEEEE',
    ' 11222211 ',
    ' E222222E ',
    ' E221122E ',
    ' E211112E ',
    ' E211112E ',
    ' E221122E ',
    ' E322223E ',
    ' EEEEEEEE ',
    '   E22E   ',
    '    BB    ',
    '    BB    ',
    '    BB    ',
    '    BB    ',
    '    BB    ',
    '    BB    ',
    '   E22E   ',
    '   BBBB   ',
    '  DDDDDD  ',
    '  CCCCCC  ',
    ' DDDDDDDD '
];

export const bench = [
    '  22            22  ',
    '  BBBBBBBBBBBBBBBB  ',
    '  B44444144144444B  ',
    '  B44444411444444B  ',
    '  BB            BB  ',
    'BBBBBBBBBBBBBBBBBBBB',
    'BB2BBBBBBBBBBBBBB2BB',
    '  EE            EE  ',
    '  BB            BB  ',
    '  BB            BB  '
];

export const garden = [
    '         11         ',
    '  44    1221        ',
    ' 4244    11    333  ',
    '  44  A  9    3233  ',
    '  9  AA  9  A  33   ',
    ' A9A A  A9  AA 9 AA ',
    ' A99A9A A9A  A99AA  ',
    'BBBBBBBBBBBBBBBBBBBB',
    'B2BBBBBBBBBBBBBBBB2B',
    'EEEEEEEEEEEEEEEEEEEE'
];

export const paving = [
    ' CCCCDCCCCCDCCC ',
    'CCCCCDCCCCCDCCCC',
    'CCCCCDCCCCCDCCCC',
    ' DDDDDDDDDDDDDD ',
    ' CCDCCCCCDCCCCCC',
    'CCCDCCCCCDCCCCCC',
    'CCCDCCCCCDCCCCC ',
    ' DDDDDDDDDDDDDD ',
    'CCCCCCDCCCCCDCC ',
    'CCCCCCDCCCCCDCCC',
    ' CCCCCDCCCCCDCCC',
    ' DDDDDDDDDDDDDD ',
    ' CCDCCCCDCCCCCC ',
    'CCCDCCCCDCCCCCCC',
    'CCCDCCCCDCCCCCCC',
    ' DDDDDDDDDDDDDD '
];

const flue = chimney.map((row) => row.slice(0, 2) + '    ' + row.slice(6));
const lantern = lamp.map((row, index) => index >= 14 && index < 22 ? '' : row);
const soil = garden.map((row, index) => index < 7 ? '' : row);
const seat = bench.map((row, index) => index < 5 ? '' : row);
const slats = seat.map((row, index) => index > 6 ? '' : row);

export const brickCourses = [chimney, chimney, flue, flue, flue, flue];
export const lanternSlices = [lantern, lantern, lamp, lamp, lamp, lamp, lantern, lantern];
export const flowerBeds = [soil, soil, garden, garden, soil, soil, soil, soil, garden, garden, soil, soil];
export const seatSlices = [bench, bench, slats, slats, slats, slats, seat, seat];
