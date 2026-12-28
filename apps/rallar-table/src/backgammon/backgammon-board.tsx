import {
    useLayoutEffect,
    useMemo,
    useState
} from 'react';

import type { BoardProps, Seat } from '../table-match.ts';
import { BackgammonSurface } from './backgammon-surface.tsx';
import { colours } from './backgammon.ts';
import {
    availableDice,
    legalTurns,
    off,
    playStep,
    sameStep,
    type Action,
    type Position
} from './legal-turns.ts';
import './backgammon.css';

interface TrayProps {
    readonly preview: Position;
    readonly home: Seat | undefined;
    readonly bearOff: () => void;
    readonly played: Action;
    readonly ended: boolean;
}

interface Draft {
    readonly played: Action;
    readonly from: number | undefined;
}

const start: Draft = { played: [], from: undefined };
const corners = [[2.4, 2.4], [7.6, 7.6], [7.6, 2.4], [2.4, 7.6]];
const diagonal = corners.slice(0, 2);
const centre = [5, 5];
const pips = [
    [],
    [centre],
    diagonal,
    [...diagonal, centre],
    corners,
    [...corners, centre],
    [...corners, [2.4, 5], [7.6, 5]]
];

export function BackgammonBoard(
    { position, seat, orientation = seat, disabled, ended, onTurn, onActionPending }: BoardProps<Position, Action>
) {
    const [draft, setDraft] = useState<Draft>(start);
    const { played, from } = draft;
    const locked = disabled || ended || position.side !== seat;
    // A refreshed snapshot can have a new object identity without changing the roll.
    const roll = JSON.stringify([position.points, position.bar, position.dice]);
    useLayoutEffect(() => setDraft(start), [locked, roll, seat]);
    const pending = from !== undefined || played.length > 0;
    useLayoutEffect(() => {
        onActionPending?.(pending);
    }, [pending, onActionPending]);
    const preview = played.reduce(playStep, position);
    const turns = useMemo(() => locked ? [] : legalTurns(position), [locked, position]);
    const pass = turns[0]?.length === 0;
    const options = resolveOptions(turns, draft);
    const field = from === undefined ? 'from' : 'to';
    const available = new Set(options.map((turn) => turn[played.length][field]));

    function select(index: number) {
        const next = computeDraft(draft, options, index);
        if ('played' in next) {
            setDraft(next);
        }
        else {
            setDraft(start);
            onTurn(next);
        }
    }

    return (
        <div className="backgammon" role="group" aria-label="Backgammon board">
            <BackgammonSurface
                preview={preview}
                from={from}
                available={available}
                seat={seat}
                orientation={orientation}
                select={select}
            />
            <Tray
                preview={preview}
                home={available.has(off) ? seat : undefined}
                played={played}
                ended={ended}
                bearOff={() => select(off)}
            />
            <div className="gammon-guide" aria-live="polite">
                {pass && <button aria-label="Pass available" onClick={() => onTurn([])}>No moves · Pass</button>}
                {!locked && !pass && (from !== undefined
                    ? 'Choose a destination'
                    : preview.bar[seat]
                    ? 'Select the bar'
                    : 'Choose a checker')}
                {played.length > 0 && <button onClick={() => setDraft(start)}>Reset turn</button>}
            </div>
        </div>
    );
}

function resolveOptions(turns: readonly Action[], { played, from }: Draft) {
    return turns.filter((turn) =>
        turn.length > played.length &&
        played.every((step, i) => sameStep(step, turn[i])) &&
        (from === undefined || turn[played.length].from === from)
    );
}

function computeDraft(draft: Draft, options: readonly Action[], index: number): Draft | Action {
    const { from, played } = draft;
    if (index === from || from === undefined) {
        return { played, from: index === from ? undefined : index };
    }
    const turn = options.find((turn) => turn[played.length].to === index);
    if (!turn) {
        return draft;
    }
    return turn.length === played.length + 1 ? turn : { played: turn.slice(0, played.length + 1), from: undefined };
}

function Tray({ preview, home, played, ended, bearOff }: TrayProps) {
    const values = availableDice(preview.dice);
    const spent = played.map((step) => step.die);
    const dice = values.map((value) => {
        const index = spent.indexOf(value);
        if (index >= 0) {
            spent.splice(index, 1);
        }
        return { value, used: index >= 0 };
    });
    const remaining = dice.filter((die) => !die.used).map((die) => die.value);
    return (
        <div className="gammon-tray">
            {colours.map((colour, owner) => (
                <button
                    key={owner}
                    type="button"
                    aria-label={'Bear off ' + colour + ', ' + preview.off[owner] + (owner === home ? ' available' : '')}
                    disabled={owner !== home}
                    onClick={bearOff}
                >
                    <i className={'colour' + owner} />
                    {owner === home ? 'Bear off' : preview.off[owner] + ' off'}
                </button>
            ))}
            {!ended && (
                <div className="gammon-dice" role="img" aria-label={'Dice ' + remaining.join(' and ') + ' remaining'}>
                    {dice.map(({ value, used }, i) => (
                        <svg key={i} viewBox="0 0 10 10" opacity={used ? .4 : 1}>
                            {pips[value].map(([cx, cy]) => <circle key={cx + ',' + cy} cx={cx} cy={cy} r="1" />)}
                        </svg>
                    ))}
                </div>
            )}
        </div>
    );
}
