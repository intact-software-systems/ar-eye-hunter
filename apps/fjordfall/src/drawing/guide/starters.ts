import type { StudioView } from '../../world/studio-view.ts';
import { createSketch, GRID_SIZE } from '../extrusion.ts';

export function challengeCreation(current: string | undefined, view: StudioView) {
    if (view.draft && !view.editing && (!current || current === view.draftCopyOf)) {
        return view.draft.id;
    }
    return current;
}

export const starterPatterns = {
    Boat: [
        '        RR',
        '        WW',
        '      WWWWWW',
        '      WBBW BW',
        '      WBBBBBW',
        '    WWWWWWWWWW',
        ' RRRRRRRRRRRRRRRR',
        '  NNNNNNNNNNNNNN',
        '   NNNNNNNNNNNN'
    ],
    Plane: [
        '       YY',
        '      YWWY',
        '      YBBY',
        '     YWBBWY',
        '   YYYWBBWYYY',
        ' YYYYWWWWWWYYYY',
        'YYNNNYWWWWYNNNYY',
        '      YWWY',
        '     YYYYYY'
    ],
    Door: [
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
    ],
    Car: [
        '     NNNNNNN',
        '    NBBBNBBBN',
        '   NBBWBNBBWBN',
        '  NBBBBBNBBBBBN',
        ' NRRRRRRRRRRRRRNNN',
        'NRRRRRYRRRRRRRRRWWN',
        'NYRNNNRRRRRRRNNNRRN',
        'NNNWWWNNNNNNNWWWNNN',
        '  NWNWN     NWNWN',
        '   NNN       NNN'
    ],
    House: [
        '         RR   NN',
        '       RRRRRR NN',
        '     RRRRYYRRRRN',
        '   RRRRYYYYYYRRRR',
        ' RRRRYYYYYYYYYYRRRR',
        'NNNNNNNNNNNNNNNNNNNN',
        '  WYYYYYYYYYYYYYYW',
        '  WYNNNNYNNNNNNYYW',
        '  WYNBBNYNBBBBNYYW',
        '  WYNBBNYNNNNNNYYW',
        '  WYNNNNYNWWWWNYYW',
        '  WYYYYYYNWWWYNYYW',
        '  WYYYYYYNWWWWNYYW',
        '  NNNNNNNNNNNNNNNN'
    ]
} as const;

export const challenges = [
    {
        name: 'Boat',
        objective: 'Float your boat on the water.',
        ability: 'Float',
        rows: starterPatterns.Boat
    },
    {
        name: 'Flight',
        objective: 'Take off and fly above the trees.',
        ability: 'Fly',
        rows: starterPatterns.Plane
    },
    {
        name: 'Door',
        objective: 'Open a door and walk through.',
        ability: 'Open and close',
        rows: starterPatterns.Door
    },
    { name: 'Car', objective: 'Drive your car across the bridge.', ability: 'Drive', rows: starterPatterns.Car },
    {
        name: 'House',
        objective: 'Switch on the lights in your cabin.',
        ability: 'Light up',
        rows: starterPatterns.House
    },
    {
        name: 'Companion',
        objective: 'Walk away and watch your fox follow you.',
        ability: 'Follow',
        rows: [
            '          R    R',
            '          RR  RR',
            ' W       RRRRRRRR',
            ' WW     RRNRRRRNRR',
            ' WRR     WWRRRRWW',
            '  RRRRRRRRWWNNWW',
            '   RRRRRRRRWWW',
            '    RRRRRRRRW',
            '    RRWWWWRR',
            '    NN    NN'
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
