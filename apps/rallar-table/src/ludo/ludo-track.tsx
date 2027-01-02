import {
    colours,
    corner,
    finish,
    lane,
    safe,
    track,
    type Position
} from './ludo.ts';

export const enamel = ['#bb3233', '#138263', '#e9a326', '#3462ab'];

interface Square {
    readonly x: number;
    readonly y: number;
}
export interface PawnStack extends Square {
    readonly home: number;
    readonly pawns: readonly number[];
    readonly scale: number;
}

const quarter = [[1, 6], [2, 6], [3, 6], [4, 6], [5, 6], [6, 5], [6, 4], [6, 3], [6, 2], [6, 1], [6, 0], [7, 0], [
    8,
    0
]];
const yard = [[1.5, 1.5], [3.5, 1.5], [1.5, 3.5], [3.5, 3.5]];

interface LudoTrackProps {
    readonly count: number;
    readonly turned: boolean;
}

export function LudoTrack({ count, turned }: LudoTrackProps) {
    const active = new Set(Array.from({ length: count }, (_, seat) => corner(count, seat)));
    return (
        <svg viewBox="0 0 15 15" aria-hidden="true">
            {enamel.map((colour, home) => (
                <g
                    key={home}
                    transform={'rotate(' + (home * 90 + (turned ? 180 : 0)) + ' 7.5 7.5)'}
                    fill={active.has(home) ? colour : '#a4977e'}
                    stroke="#60411e"
                    strokeWidth=".035"
                >
                    <rect width="6" height="6" rx=".13" />
                    <rect x=".65" y=".65" width="4.7" height="4.7" rx=".6" fill="#fff1cd" />
                    {yard.map(([x, y], index) => <circle key={index} cx={x + .5} cy={y + .5} r=".76" />)}
                    <path d="M6 6L7.5 7.5L6 9Z" />
                    {Array.from(
                        { length: 5 },
                        (_, index) => <rect key={index} x={index + 1} y="7" width="1" height="1" />
                    )}
                    {quarter.map(([x, y], index) => (
                        <rect key={index} x={x} y={y} width="1" height="1" fill={safe(index) ? undefined : '#ffefd0'} />
                    ))}
                    <path d="M1.16 6.39H1.54V6.18L1.88 6.5L1.54 6.82V6.61H1.16Z" fill="white" />
                    <path
                        d="M6.5 2.08L6.62 2.36L6.93 2.38L6.7 2.58L6.77 2.88L6.5 2.72L6.23 2.88L6.3 2.58L6.07 2.38L6.38 2.36Z"
                        fill="white"
                    />
                </g>
            ))}
            <circle cx="7.5" cy="7.5" r=".43" fill="#fff0c7" stroke="#684d21" strokeWidth=".06" />
        </svg>
    );
}

export function computeStacks({ pawns }: Position): PawnStack[] {
    const stacks: PawnStack[] = [];
    for (const [seat, row] of pawns.entries()) {
        const home = corner(pawns.length, seat);
        for (const [pawn, step] of row.entries()) {
            const { x, y } = toSquare(home, step, pawn);
            const index = stacks.findIndex((stack) => stack.x === x && stack.y === y && stack.home === home);
            if (index >= 0) {
                const stack = stacks[index];
                stacks[index] = { ...stack, pawns: [...stack.pawns, pawn] };
            }
            else {
                stacks.push({ x, y, home, pawns: [pawn], scale: step < 0 ? 1.38 : 1 });
            }
        }
    }
    return stacks.map((stack) => spreadStacks(stack, stacks));
}

function spreadStacks(stack: PawnStack, stacks: readonly PawnStack[]): PawnStack {
    const group = stacks.filter((item) => item.x === stack.x && item.y === stack.y);
    if (group.length === 1) {
        return stack;
    }
    const index = group.indexOf(stack);
    return {
        ...stack,
        x: stack.x + index % 2 * .5 - .25,
        y: stack.y + (group.length === 2 ? 0 : index < 2 ? -.25 : .25),
        scale: .54
    };
}

function toSquare(home: number, step: number, pawn: number): Square {
    if (step < 0) {
        return rotate(yard[pawn], home);
    }
    if (step >= lane) {
        return rotate([step - finish + 6, 7], home);
    }
    const square = track(4, home, step);
    return rotate(quarter[square % 13], Math.floor(square / 13));
}

function rotate([x, y]: readonly number[], turns: number): Square {
    for (let index = 0; index < turns; index++) {
        [x, y] = [14 - y, x];
    }
    return { x: x + .5, y: y + .5 };
}

export function squareLabel(step: number) {
    if (step < 0) {
        return 'Yard';
    }
    if (step === finish) {
        return 'Home';
    }
    return step === 0 ? 'Start' : step >= lane ? 'Lane ' + (step - lane + 1) : 'Step ' + step;
}

export function stackLabel(stack: PawnStack) {
    return colours[stack.home] + ' ' + stack.pawns.map((pawn) => pawn + 1).join(', ');
}
