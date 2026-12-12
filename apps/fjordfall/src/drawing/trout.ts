import { AREA, createSketch, GRID_SIZE, type Sketch } from './extrusion.ts';

const trout = [
    '                       ######',
    '                    ###ooooo##             ##',
    '                  ##oooOOOoo#            ##o#',
    '            ######ooooooooo#######     ##oo##',
    '        ####oooooooooooooooooooooo#####ooOo#',
    '      ##ooOOOOOOoooooXoooooXooooooOoooOOoo#',
    '    ##oOOOOOOOOOOoXoooooXoooooXoooooOOOOo#',
    '   #oOOOOOOOoo#OOOOOOOOOOOOOOOOOOOOOOOOo##',
    '  #oOO##OOOOoo#OOOOOOOOOOOOOOOOOOOOOOOo##',
    ' #oOO#W#OOOoo#OOOOOOOOOOOOOOOOOOOOOOOOoo#',
    ' #oooO##OOOo#OOOOOOoooooooOOOooooooOOOooo#',
    ' #ooooooooo#ooooo##ooooo#############ooOoo#',
    '  ###oooooo#oo###oo#ooo#WWWWWWWWW##  ###ooo#',
    '    ##WWWWWWWW#ooo#Woo#WWWWWWW###       ###o#',
    '      ###WWWWWW###WW##WWWW####             ##',
    '         #################'
];
export function createTrout(): Sketch {
    const grid = Array<number>(AREA).fill(0);
    const pigments: Record<string, number> = { '#': 15, o: 3, O: 2, W: 1, X: 11 };
    trout.forEach((line, row) => {
        Array.from(line).forEach((mark, column) => {
            grid[(row + 24) * GRID_SIZE + column + 8] = pigments[mark] ?? 0;
        });
    });
    return { ...createSketch(), grid };
}
