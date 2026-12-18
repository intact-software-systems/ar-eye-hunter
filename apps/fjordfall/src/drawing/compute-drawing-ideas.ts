import { inkBounds } from '../layers/selection/drawing-selection.ts';
import { AREA, GRID_SIZE } from './extrusion.ts';

export interface DrawingIdea {
    readonly name: string;
    readonly grid: readonly number[];
}

interface Decoration {
    readonly name: string;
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
    N: 14
};

const decorations: readonly Decoration[] = [
    {
        name: 'Dragon',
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
            'NVVVNVBNN',
            'NVVNVVVNN',
            'NNNNNBNNN',
            'N   NN  N'
        ]
    },
    {
        name: 'Hermit crab',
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

export function computeDrawingIdeas(grid: readonly number[]): readonly DrawingIdea[] {
    if (grid.length !== AREA || !grid.some(Boolean)) {
        return [];
    }
    const bounds = inkBounds(grid);
    const scale = Math.min(3, Math.max(1, Math.round(Math.min(bounds.width, bounds.height) / 10)));
    const edges = computeAnchors(grid, bounds);
    const ideas: DrawingIdea[] = [];
    for (const decoration of decorations) {
        for (let size = scale; size > 0; size--) {
            const canvas = [...grid];
            const fits = edges.every(({ edge, anchor }) => {
                const rows = decoration[edge] ?? (edge === 'right' ? decoration.left : undefined);
                return !rows ||
                    addMotif(canvas, rows, { edge, anchor, size, mirror: edge === 'right' && !decoration.right });
            });
            if (fits) {
                ideas.push({ name: decoration.name, grid: canvas });
                break;
            }
        }
    }
    return ideas;
}

interface Anchor {
    readonly edge: Edge;
    readonly anchor: number;
}

function computeAnchors(grid: readonly number[], bounds: ReturnType<typeof inkBounds>): readonly Anchor[] {
    const { left, top, width, height } = bounds;
    const right = left + width - 1;
    const bottom = top + height - 1;
    const columns = Array.from({ length: width }, (_, i) => left + i);
    const rows = Array.from({ length: height }, (_, i) => top + i);
    columns.sort((a, b) => Math.abs(a * 2 - left - right) - Math.abs(b * 2 - left - right));
    rows.sort((a, b) => Math.abs(a * 2 - top - bottom) - Math.abs(b * 2 - top - bottom));
    return [
        { edge: 'top', anchor: top * GRID_SIZE + columns.find((x) => grid[top * GRID_SIZE + x])! },
        { edge: 'bottom', anchor: bottom * GRID_SIZE + columns.find((x) => grid[bottom * GRID_SIZE + x])! },
        { edge: 'left', anchor: rows.find((y) => grid[y * GRID_SIZE + left])! * GRID_SIZE + left },
        { edge: 'right', anchor: rows.find((y) => grid[y * GRID_SIZE + right])! * GRID_SIZE + right }
    ];
}

interface Placement extends Anchor {
    readonly size: number;
    readonly mirror: boolean;
}

function addMotif(canvas: number[], rows: readonly string[], placement: Placement): boolean {
    const { edge, anchor, size, mirror } = placement;
    const width = Math.max(...rows.map((row) => row.length)) * size;
    const height = rows.length * size;
    const left = anchor % GRID_SIZE + (edge === 'left' ? -width : edge === 'right' ? 1 : -Math.floor(width / 2));
    const top = Math.floor(anchor / GRID_SIZE) +
        (edge === 'top' ? -height : edge === 'bottom' ? 1 : -Math.floor(height / 2));
    if (left < 0 || top < 0 || left + width > GRID_SIZE || top + height > GRID_SIZE) {
        return false;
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
