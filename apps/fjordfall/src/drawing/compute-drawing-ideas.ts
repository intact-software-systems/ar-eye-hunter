import { inkBounds } from '../layers/selection/drawing-selection.ts';
import { AREA, GRID_SIZE } from './extrusion.ts';

export interface DrawingMix {
    readonly top: string;
    readonly sides: string;
    readonly feet: string;
}

export interface DrawingIdea {
    readonly mix: DrawingMix;
    readonly name: string;
    readonly grid: readonly number[];
}

interface Decoration {
    readonly mix: DrawingMix;
    readonly top?: readonly string[];
    readonly bottom?: readonly string[];
    readonly left?: readonly string[];
    readonly right?: readonly string[];
}

type Edge = 'top' | 'bottom' | 'left' | 'right';

const inks: Readonly<Record<string, number>> = {
    W: 1,
    Y: 2,
    O: 3,
    R: 4,
    V: 5,
    B: 6,
    S: 7,
    M: 8,
    G: 9,
    L: 10,
    T: 11,
    A: 12,
    N: 14,
    H: 16
};

interface GalleryIdea extends Decoration {
    readonly name: string;
}

const gallery: readonly GalleryIdea[] = [
    {
        name: 'Dragon',
        mix: { top: 'Dragon head', sides: 'Dragon wings', feet: 'Dragon feet' },
        top: [
            ' Y       Y',
            ' YY  L  YY',
            ' OOLLLLLLO',
            '  LWWLLWWL',
            '  LWNLLWNL',
            '  GLLLLLLGG',
            '   GGGLNLNL',
            '   GGGLLLLL'
        ],
        left: [
            '   GG',
            '  GLG',
            ' GLMGG',
            'GLMMGLGG',
            'GGMGLLLG',
            ' GGLGGGG',
            '  GG G'
        ],
        bottom: [
            ' GGGGGGGG',
            ' GGG  GGG',
            'LLLG  GLLL',
            'WWGG  GGWW'
        ]
    },
    {
        name: 'Moon bat',
        mix: { top: 'Bat ears', sides: 'Bat wings', feet: 'None' },
        top: [
            'N       N',
            'NVN   NVN',
            'NVNNNNNVN',
            'NNYYNYYNN',
            ' NNYNYNN',
            ' NNWWNNN'
        ],
        left: [
            '  NNN',
            ' NBBNN',
            'NBVVBVN',
            'NVVVNVBBB',
            'NVVNVVVVV',
            'NNNNNBNNN',
            'N   NN  N'
        ]
    },
    {
        name: 'Hermit crab',
        mix: { top: 'None', sides: 'Crab claws', feet: 'Crab legs' },
        left: [
            ' RR  R',
            'ROO ROR',
            'ROW OOR',
            'ROOOOORRR',
            ' RRRRROOR',
            '  RRR RR'
        ],
        bottom: [
            '   RRRRRRR',
            ' RROORRROORR',
            'ROOR RR RROOR',
            'RR  RO OR  RR',
            'R   R   R   R'
        ]
    },
    {
        name: 'Bunny',
        mix: { top: 'Bunny ears', sides: 'None', feet: 'Bunny paws' },
        top: [
            ' WW     WW',
            'WWRW   WRWW',
            'WRRW   WRRW',
            'WRRW   WRRW',
            ' WWRW WRWW',
            '  WWWWWWW',
            '   WAAAAW'
        ],
        bottom: [
            ' WWWWWWWWW',
            'WWWW   WWWW',
            'WRRW   WRRW',
            ' WW     WW'
        ]
    },
    {
        name: 'Space beetle',
        mix: { top: 'Antennae', sides: 'Space fins', feet: 'Space legs' },
        top: [
            ' MM     MM',
            ' MM     MM',
            '  B     B',
            '  BBB BBB',
            '    BBB',
            '   SSMSS'
        ],
        left: [
            '  BB',
            '  BSBB',
            'BBBSSB',
            'BSSMMMB',
            ' BBBBBB',
            '  BSB',
            ' BB'
        ],
        bottom: [
            '  MSSSM',
            ' SSBMBSS',
            'SB  M  BS',
            'B       B'
        ]
    },
    {
        name: 'Submarine',
        mix: { top: 'Periscope', sides: 'Propeller and lamp', feet: 'None' },
        top: [
            '    NNNNN',
            '    NYYNS',
            '    NYNNN',
            '  YYYY',
            ' NYWSSYN',
            'NYYYYYYYN'
        ],
        left: [
            ' OR',
            ' OY',
            '  RNNN',
            '  NYYY',
            ' ORNNN',
            ' YO',
            ' R'
        ],
        right: [
            'NNNN',
            'YSSYN',
            'YWSYN',
            'YSSYN',
            'NNNN'
        ]
    },
    {
        name: 'Rally car',
        mix: { top: 'Race roof', sides: 'None', feet: 'Wheels' },
        top: [
            '    RRRRRR',
            '   RWSSRWSR',
            '  RSWWRSSSSR',
            ' RSSSSRSSSSSR',
            'RRRYYYYYYYYRRRR'
        ],
        bottom: [
            'RRRRRRRRRRRRRRR',
            ' NNNNN   NNNNN',
            ' NAAAN   NAAAN',
            ' NAYAN   NAYAN',
            ' NAAAN   NAAAN',
            '  NNN     NNN'
        ]
    },
    {
        name: 'Tree house',
        mix: { top: 'Chimney', sides: 'None', feet: 'Tree trunk' },
        top: [
            '       Y  NN',
            '      RRR NT',
            '    RROOORRT',
            '  RROOOOOOORR',
            'RROOORWWWROOORR',
            'NNNNNNNNNNNNNNN'
        ],
        bottom: [
            'GGGGGLLLLLGGGGG',
            '  GTGGGTGGGTG',
            '   TT TTT TT',
            '    TTTTTTT',
            '      TWT',
            '     TTWT',
            '    TTTWTT'
        ]
    },
    {
        name: 'Hot air balloon',
        mix: { top: 'None', sides: 'None', feet: 'Basket' },
        bottom: [
            'YYYYOOOOOYYYY',
            ' RYRYRYRYRYR',
            '  RRRRRRRRR',
            '  T   Y   T',
            '   T YOY T',
            '   TTTTTTT',
            '   TYTYTYT',
            '    TYTYT',
            '    TTTTT'
        ]
    },
    {
        name: 'Clockwork bot',
        mix: { top: 'Wind-up key', sides: 'Robot arms', feet: 'Robot boots' },
        top: [
            '   YY YY',
            '  YWWYWWY',
            '   YYYY',
            '    YY',
            '  NAAAAN'
        ],
        left: [
            ' BB NN',
            '  ABBN',
            'NAAASN',
            'N  BBN',
            '    NN'
        ],
        bottom: [
            'NNNNNNNNNNN',
            ' NSA   ASN',
            ' ANA   ANA',
            ' NSA   ASN',
            'BBBN   NBBB',
            'NNNN   NNNN'
        ]
    }
];

const decorations: readonly Decoration[] = [
    ...gallery,
    {
        mix: { top: 'Coral antlers', sides: 'Flippers', feet: 'Rain boots' },
        top: [
            ' O         O',
            ' O  Y   Y  O',
            ' RO O   O OR',
            '  ROO   OOR',
            '   ROO OOR',
            '    RRRRR',
            '     RRR'
        ],
        left: [
            '    BB',
            '  BBSSB',
            ' BSSMMB',
            'BSMMSBB',
            'BSMBB',
            'BBB'
        ],
        bottom: [
            '  BBBBBBBBB',
            '  YYY   YYY',
            ' OYYO   OYYO',
            'OYYYO   OYYYO',
            'NNNNN   NNNNN'
        ]
    },
    {
        mix: { top: 'Moon crown', sides: 'Star sails', feet: 'Rollers' },
        top: [
            '    YY',
            '   YW',
            '   YW',
            'Y  YY  Y  Y',
            'YY  YYYY YY',
            ' YYYYYYYYY',
            '  YBYVYBY'
        ],
        left: [
            '   V',
            '  VYV',
            ' VYYYV',
            'VYYWYYVV',
            ' VYYYV',
            '  VYV',
            '   V'
        ],
        bottom: [
            'NNNNNNNNNNN',
            ' VVVVVVVVV',
            '  Y  Y  Y',
            ' YWY Y YWY',
            '  Y  Y  Y'
        ]
    },
    {
        mix: { top: 'Sprout', sides: 'Petal fins', feet: 'Curled roots' },
        top: [
            'LLL',
            'LMLL    LLL',
            ' LLGL  LMLL',
            '  GGG GLGG',
            '    GGG',
            '     G'
        ],
        left: [
            ' VVV',
            'VRWRV',
            ' VVRRV',
            'VVVRYGG',
            'VRWRRV',
            ' VVVV'
        ],
        bottom: [
            '  GGGGGGGGG',
            '   TTT TTT',
            ' TT W   W TT',
            'TT TT   TT TT',
            ' TTT     TTT'
        ]
    },
    {
        mix: { top: 'None', sides: 'Fox tail', feet: 'None' },
        left: [
            '    OO',
            '  OOYO',
            'NNOOOO',
            ' NHHHH',
            '   HHH'
        ],
        right: [
            '    HHHOO',
            '     HHHOO',
            '      HOYO',
            'OO   OOYYO',
            ' OOOOOOYOR',
            '  ROOOOOR',
            '   RRRR'
        ]
    }
];

function choices(slot: keyof DrawingMix) {
    return ['None', ...decorations.map(({ mix }) => mix[slot]).filter((name) => name !== 'None')];
}

export const drawingParts: Readonly<Record<keyof DrawingMix, readonly string[]>> = {
    top: choices('top'),
    sides: choices('sides'),
    feet: choices('feet')
};

export function computeDrawingIdeas(grid: readonly number[]): readonly DrawingIdea[] {
    const ideas: DrawingIdea[] = [];
    for (const { mix, name } of gallery) {
        const idea = computeDrawingMix(grid, mix);
        if (idea) {
            ideas.push({ ...idea, name });
        }
    }
    return ideas;
}

export function computeDrawingMix(grid: readonly number[], mix: DrawingMix): DrawingIdea | undefined {
    if (grid.length !== AREA || !grid.some(Boolean)) {
        return;
    }
    const bounds = inkBounds(grid);
    const scale = Math.min(3, Math.max(1, Math.round(Math.min(bounds.width, bounds.height) / 10)));
    const edges = computeAnchors(grid, bounds, scale);
    let canvas = grid;
    let decorated = false;
    for (const slot of ['top', 'sides', 'feet'] as const) {
        if (mix[slot] === 'None') {
            continue;
        }
        const part = decorations.find((item) => item.mix[slot] === mix[slot]);
        if (!part) {
            return;
        }
        const anchors = slot === 'sides' ? [edges.left, edges.right] : [slot === 'feet' ? edges.bottom : edges.top];
        const fitted = fitPart(canvas, part, { anchors, scale });
        if (!fitted) {
            return;
        }
        canvas = fitted;
        decorated = true;
    }
    return decorated ? { name: 'My creature', grid: canvas, mix } : undefined;
}

interface PartFit {
    readonly anchors: readonly Anchor[];
    readonly scale: number;
}

function fitPart(canvas: readonly number[], part: Decoration, { anchors, scale }: PartFit) {
    for (let size = scale; size > 0; size--) {
        const trial = [...canvas];
        const fits = anchors.every(({ edge, anchor, stem }) => {
            const rows = part[edge] ?? part.left;
            return rows && addMotif(trial, rows, { edge, anchor, stem, size, mirror: edge === 'right' && !part.right });
        });
        if (fits) {
            return trial;
        }
    }
    return undefined;
}

interface Anchor {
    readonly edge: Edge;
    readonly anchor: number;
    readonly stem: number;
}

function computeAnchors(
    grid: readonly number[],
    bounds: ReturnType<typeof inkBounds>,
    scale: number
): Record<Edge, Anchor> {
    const { left, top, width, height } = bounds;
    const right = left + width - 1;
    const bottom = top + height - 1;
    const columns = Array.from({ length: width }, (_, i) => left + i);
    const rows = Array.from({ length: height }, (_, i) => top + i);
    columns.sort((a, b) => Math.abs(a * 2 - left - right) - Math.abs(b * 2 - left - right));
    rows.sort((a, b) => Math.abs(a * 2 - top - bottom) - Math.abs(b * 2 - top - bottom));
    const leftY = rows.find((y) => grid[y * GRID_SIZE + left])!;
    const rightY = rows.find((y) => grid[y * GRID_SIZE + right])!;
    // Keep space for the tallest pair of wings even before it is chosen.
    const wingHeight = Math.max(...decorations.map((part) => part.left?.length ?? 0)) * scale;
    const above = Math.floor(wingHeight / 2);
    const below = wingHeight - above - 1;
    return {
        top: {
            edge: 'top',
            stem: Math.max(0, top + above - Math.min(leftY, rightY)),
            anchor: top * GRID_SIZE + columns.find((x) => grid[top * GRID_SIZE + x])!
        },
        bottom: {
            edge: 'bottom',
            stem: Math.max(0, Math.max(leftY, rightY) + below - bottom),
            anchor: bottom * GRID_SIZE + columns.find((x) => grid[bottom * GRID_SIZE + x])!
        },
        left: { edge: 'left', stem: 0, anchor: leftY * GRID_SIZE + left },
        right: { edge: 'right', stem: 0, anchor: rightY * GRID_SIZE + right }
    };
}

interface Placement extends Anchor {
    readonly size: number;
    readonly mirror: boolean;
}

function addMotif(canvas: number[], rows: readonly string[], placement: Placement): boolean {
    const { edge, anchor, stem, size, mirror } = placement;
    const width = Math.max(...rows.map((row) => row.length)) * size;
    const height = rows.length * size;
    const left = anchor % GRID_SIZE + (edge === 'left' ? -width : edge === 'right' ? 1 : -Math.floor(width / 2));
    const top = Math.floor(anchor / GRID_SIZE) +
        (edge === 'top' ? -height - stem : edge === 'bottom' ? 1 + stem : -Math.floor(height / 2));
    if (left < 0 || top < 0 || left + width > GRID_SIZE || top + height > GRID_SIZE) {
        return false;
    }
    const step = edge === 'top' ? -GRID_SIZE : GRID_SIZE;
    for (let p = 1; p <= stem; p++) {
        canvas[anchor + p * step] = canvas[anchor];
    }
    for (let y = 0; y < height; y++) {
        const row = rows[Math.floor(y / size)];
        for (let x = 0; x < width; x++) {
            const ink = inks[row[Math.floor((mirror ? width - 1 - x : x) / size)]];
            if (ink) {
                canvas[(top + y) * GRID_SIZE + left + x] = ink;
            }
        }
    }
    return true;
}
