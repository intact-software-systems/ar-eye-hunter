import { inkBounds } from '../layers/selection/drawing-selection.ts';
import { AREA } from './extrusion.ts';
import {
    computeAnchors,
    fitPart,
    moveJoint,
    type DrawingJoint,
    type JointPositions,
    type Motif
} from './fit-drawing-part.ts';

export interface DrawingMix {
    readonly top: string;
    readonly sides: string;
    readonly feet: string;
}

export interface DrawingIdea {
    readonly mix: DrawingMix;
    readonly name: string;
    readonly grid: readonly number[];
    readonly joints: readonly DrawingJoint[];
}

interface Decoration extends Motif {
    readonly mix: DrawingMix;
}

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

export function computeDrawingMix(
    grid: readonly number[],
    mix: DrawingMix,
    positions: JointPositions = {}
): DrawingIdea | undefined {
    if (grid.length !== AREA || !grid.some(Boolean)) {
        return;
    }
    const bounds = inkBounds(grid);
    const scale = Math.min(3, Math.max(1, Math.round(Math.min(bounds.width, bounds.height) / 10)));
    // Keep space for the tallest pair of wings even before it is chosen.
    const wingHeight = Math.max(...decorations.map((part) => part.left?.length ?? 0)) * scale;
    const edges = computeAnchors(grid, bounds, wingHeight);
    let canvas = grid;
    const joints: DrawingJoint[] = [];
    for (const slot of ['top', 'sides', 'feet'] as const) {
        if (mix[slot] === 'None') {
            continue;
        }
        const part = decorations.find((item) => item.mix[slot] === mix[slot]);
        if (!part) {
            return;
        }
        const anchors = slot === 'sides' ? [edges.left, edges.right] : [slot === 'feet' ? edges.bottom : edges.top];
        const moved = anchors.map((joint) => moveJoint(grid, joint, positions[joint.edge]));
        const fitted = fitPart(canvas, part, { anchors: moved, scale });
        if (!fitted) {
            return;
        }
        canvas = fitted;
        joints.push(...moved);
    }
    return joints.length ? { name: 'My creature', grid: canvas, mix, joints } : undefined;
}
