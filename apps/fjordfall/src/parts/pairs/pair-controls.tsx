import {
    ArrowDown,
    ArrowLeft,
    ArrowRight,
    ArrowUp
} from 'lucide-react';

import type { PartPair } from './part-pairs.ts';

const moves = [
    ['left', ArrowLeft, -1, 0],
    ['up', ArrowUp, 0, -1],
    ['down', ArrowDown, 0, 1],
    ['right', ArrowRight, 1, 0]
] as const;

export function describeMove(pair: PartPair, active: 'left' | 'right') {
    const { include, dx, dy } = pair[active];
    if (!include) {
        return 'Left out. Its blocks stay in place.';
    }
    const label = active === 'left' ? 'A' : 'B';
    const shift = [
        dx && Math.abs(dx) + (dx < 0 ? ' left' : ' right'),
        dy && Math.abs(dy) + (dy < 0 ? ' up' : ' down')
    ].filter(Boolean).join(', ');
    const hint = shift ? label + ' moved ' + shift + '.' : 'Move ' + label + ' with the arrows.';
    return pair.joined ? 'Joined. ' + hint : hint;
}

interface ControlsProps {
    readonly pair: PartPair;
    readonly active: 'left' | 'right';
    readonly select: (key: 'left' | 'right') => void;
    readonly edit: (next: PartPair, moving?: boolean) => void;
    readonly reset: () => void;
}

export function PairControls({ pair, active, select, edit, reset }: ControlsProps) {
    const side = pair[active];
    const other = active === 'left' ? pair.right : pair.left;
    function move(dx: number, dy: number) {
        edit({ ...pair, [active]: { ...side, dx: side.dx + dx, dy: side.dy + dy } }, true);
    }
    function rename(name: string) {
        edit(pair.joined ? { ...pair, name } : { ...pair, [active]: { ...side, name } });
    }
    return (
        <div className="pair-controls">
            <div>
                {(['left', 'right'] as const).map((key) => (
                    <button
                        key={key}
                        aria-pressed={key === active}
                        aria-label={(key === 'left' ? 'A: ' : 'B: ') +
                            (pair[key].include ? pair[key].name || 'Name?' : 'Left out')}
                        onClick={() => select(key)}
                    >
                        <b>{key === 'left' ? 'A' : 'B'}:</b>
                        <span>{pair[key].include ? pair[key].name || 'Name?' : 'Left out'}</span>
                    </button>
                ))}
            </div>
            <label>
                Part name<input
                    maxLength={48}
                    disabled={!side.include}
                    value={pair.joined ? pair.name : side.name}
                    onChange={(e) => rename(e.target.value)}
                />
            </label>
            <div>
                <button
                    disabled={!other.include}
                    onClick={() =>
                        edit({
                            ...pair,
                            joined: false,
                            [active]: { ...side, include: !side.include, dx: 0, dy: 0 }
                        })}
                >
                    {side.include ? 'Leave out' : 'Include'}
                </button>
                <button
                    disabled={!side.include || !other.include}
                    onClick={() => edit({ ...pair, joined: !pair.joined })}
                >
                    {pair.joined ? 'Split' : 'Join'}
                </button>
                <button onClick={reset}>Reset</button>
            </div>
            <NudgeButtons enabled={side.include} move={move} />
        </div>
    );
}

interface NudgeProps {
    readonly enabled: boolean;
    readonly move: (dx: number, dy: number) => void;
}

function NudgeButtons({ enabled, move }: NudgeProps) {
    return (
        <div>
            {moves.map(([name, Icon, dx, dy]) => (
                <button
                    key={name}
                    aria-label={'Nudge ' + name}
                    disabled={!enabled}
                    onClick={() => move(dx, dy)}
                >
                    <Icon />
                </button>
            ))}
        </div>
    );
}
