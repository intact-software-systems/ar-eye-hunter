import type { StudioView } from '../world/studio-view.ts';
import { createSketch, GRID_SIZE } from './extrusion.ts';

export function challengeCreation(current: string | undefined, view: StudioView) {
    if (view.draft && !view.editing && (!current || current === view.draftCopyOf)) {
        return view.draft.id;
    }
    return current;
}

export const challenges = [
    {
        name: 'Boat',
        ability: 'Float',
        rows: [
            '        RR',
            '        WW',
            '      WWWWWW',
            '      WBBW BW',
            '      WBBBBBW',
            '    WWWWWWWWWW',
            ' RRRRRRRRRRRRRRRR',
            '  NNNNNNNNNNNNNN',
            '   NNNNNNNNNNNN'
        ]
    },
    {
        name: 'Flight',
        ability: 'Fly',
        rows: [
            '       YY',
            '      YWWY',
            '      YBBY',
            '     YWBBWY',
            '   YYYWBBWYYY',
            ' YYYYWWWWWWYYYY',
            'YYNNNYWWWWYNNNYY',
            '      YWWY',
            '     YYYYYY'
        ]
    },
    {
        name: 'Door',
        ability: 'Open and close',
        rows: [
            '  NNNNNNN  ',
            ' NYYYYYYYN ',
            'NYWWWWWWWYN',
            'NYWBBWBBWYN',
            'NYWBBWBBWYN',
            'NYWWWWWWWYN',
            'NYYYYYYYYYN',
            'NYRRYRYRRYN',
            'NYRRYRYRNYN',
            'NYRRYRYRRYN',
            'NYRRYRYRRYN',
            'NYYYYYYYYYN',
            'NNNNNNNNNNN'
        ]
    }
] as const;

export function starter(rows: readonly string[]) {
    const sketch = createSketch();
    const inks: Record<string, number> = { Y: 2, W: 1, B: 7, R: 4, N: 14 };
    const width = Math.max(...rows.map((row) => row.length));
    const grid = sketch.grid.map((_, i) => {
        const x = Math.floor((i % GRID_SIZE - 32) / 3 + width / 2);
        const y = Math.floor((Math.floor(i / GRID_SIZE) - 32) / 3 + rows.length / 2);
        return inks[rows[y]?.[x]] ?? 0;
    });
    return { ...sketch, grid };
}
