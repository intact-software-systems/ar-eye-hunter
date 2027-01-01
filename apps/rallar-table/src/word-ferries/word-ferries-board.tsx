import { useState } from 'react';

import { seatColours } from '../party/seat-colours.ts';
import { toSeatRows } from '../party/to-seat-rows.ts';
import type { BoardProps } from '../table-match.ts';
import {
    delivery,
    findTiles,
    ports,
    toCargoWord,
    vocabulary
} from './ports.ts';
import { type Action, type View } from './word-ferries.ts';
import './word-ferries.css';

interface WordFerriesProps extends BoardProps<View, Action, number> {
    readonly watching?: boolean;
    readonly lastMove?: string;
}

export function WordFerriesBoard(props: WordFerriesProps) {
    const { position, ended, watching, lastMove } = props;
    const { crossing, scores, side, result, rack } = position;
    const port = ports[crossing - 1];
    return (
        <div className="ferries" role="group" aria-label="Word Ferries board">
            <div className="ferry-map" aria-hidden="true">
                {ports.map((route, index) => <span key={route.name} data-arrived={crossing > index}>{index + 1}</span>)}
            </div>
            <b>Crossing {crossing} of 6 · {port.name}</b>
            <div className="ferry-scores">
                {toSeatRows(scores, props.orientation).map(([seat, score]) => (
                    <b key={seat} className={'colour' + seat}>{seatColours[seat]} · {score} pts</b>
                ))}
            </div>
            {lastMove && <p>{lastMove}</p>}
            {result && <p>{result.reason}</p>}
            {!ended && <p>Use {port.letter} in a word of {port.minimum}–6 letters.</p>}
            {!ended && !watching && rack
                ? <Cargo {...props} key={crossing + '-' + side} />
                : !ended && <p>{seatColours[side]} is loading cargo.</p>}
            <Deliveries position={position} />
        </div>
    );
}

function Cargo({ position, disabled, onTurn }: WordFerriesProps) {
    const { rack, crossing } = position;
    const [{ draft, tiles }, write] = useState<Selection>({ draft: '', tiles: [] });
    const word = toCargoWord(draft);
    const score = delivery(rack, crossing, word);
    return (
        <>
            <CargoTiles
                rack={rack}
                tiles={tiles}
                disabled={disabled || draft.length >= 6}
                load={(index) => write({ draft: draft + rack[index], tiles: [...tiles, index] })}
            />
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    if (score && !disabled) {
                        onTurn(word);
                    }
                }}
            >
                <input
                    aria-label="Cargo word"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={disabled}
                    value={draft}
                    placeholder="Tap tiles or type"
                    onChange={(event) =>
                        write({ draft: event.target.value, tiles: findTiles(rack, event.target.value) })}
                />
                <button
                    type="button"
                    disabled={disabled || !draft}
                    onClick={() => write({ draft: draft.slice(0, -1), tiles: tiles.slice(0, -1) })}
                >
                    Undo
                </button>
                <div aria-live="polite">
                    {!draft
                        ? 'One point per letter'
                        : score
                        ? 'Ready · +' + score + ' points'
                        : 'Check the word list, port and cargo.'}
                </div>
                <button disabled={disabled || !score} type="submit">Deliver word</button>
                <button type="button" disabled={disabled} onClick={() => onTurn('pass')}>Pass crossing</button>
            </form>
            <WordList />
        </>
    );
}

interface Selection {
    readonly draft: string;
    readonly tiles: readonly number[];
}
interface CargoTilesProps {
    readonly rack: string;
    readonly tiles: readonly number[];
    readonly disabled: boolean;
    load(index: number): void;
}
function CargoTiles({ rack, tiles, disabled, load }: CargoTilesProps) {
    return (
        <div className="ferry-rack" role="group" aria-label="Your cargo">
            {[...rack].map((letter, index) => (
                <button
                    key={index}
                    aria-pressed={tiles.includes(index)}
                    disabled={disabled || tiles.includes(index)}
                    onClick={() => load(index)}
                >
                    {letter}
                </button>
            ))}
        </div>
    );
}

function Deliveries({ position }: Pick<WordFerriesProps, 'position'>) {
    const { deliveries, scores } = position;
    if (!deliveries.length) {
        return null;
    }
    return (
        <div className="ferry-log">
            {ports.slice(0, Math.ceil(deliveries.length / scores.length)).map((port, index) => (
                <p key={port.name}>
                    <b>{port.name}</b> · {deliveries.slice(index * scores.length, (index + 1) * scores.length)
                        .map((word, seat) => seatColours[seat] + ' ' + word).join(' · ')}
                </p>
            ))}
        </div>
    );
}

export function WordList() {
    return (
        <details>
            <summary>Word list</summary>
            {[3, 4, 5, 6].map((length) => (
                <p key={length}>
                    <b>{length} letters</b> · {vocabulary.filter((word) => word.length === length).join(' · ')}
                </p>
            ))}
        </details>
    );
}
