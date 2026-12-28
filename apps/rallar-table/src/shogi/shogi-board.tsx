import { useMemo, useState } from 'react';
import * as Shogi from 'tsshogi';

import type { CarvedPiece } from '../board/carved-pieces.ts';
import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import { Hand } from './hand.tsx';
import { ShogiSquare } from './shogi-square.tsx';
import {
    colours,
    legalMoves,
    toGame,
    type Position
} from './shogi.ts';
import './shogi.css';

interface ShogiGridProps {
    readonly game: Shogi.Position;
    readonly own: Shogi.Color;
    readonly checked: boolean;
    readonly kanji: boolean;
    readonly selected: string;
    readonly active: readonly string[];
    play(action: string): void;
    select(source: string): void;
    setPromotion(target: string): void;
}

const pieceColours = [Shogi.Color.BLACK, Shogi.Color.WHITE] as const;
const reverseOrder = Shogi.Square.all.toReversed();

export function ShogiBoard(
    { position, seat, orientation = seat, disabled, ended, onTurn }: BoardProps<Position, string>
) {
    const game = useMemo(() => toGame(position), [position]);
    const moves = useMemo(() => disabled ? [] : legalMoves(position), [disabled, position]);
    const [selected, setSelected] = useState('');
    const [promotion, setPromotion] = useState('');
    const [kanji, setKanji] = useState(false);
    const active = promotion ? [] : moves;

    function select(source: string) {
        setSelected(source === selected ? '' : source);
    }

    function play(action: string) {
        setPromotion('');
        setSelected('');
        onTurn(action);
    }

    const top = orientation === 0 ? 1 : 0;
    const handControls = { moves: active, selected, select };
    const inactive = { moves: [], selected: '', select };

    return (
        <div className="shogi">
            <Hand hand={game.hand(pieceColours[top])} seat={top} {...(seat === top ? handControls : inactive)} />
            <div className="board-frame">
                <ShogiGrid
                    game={game}
                    own={pieceColours[orientation]}
                    checked={position.checked}
                    kanji={kanji}
                    active={active}
                    selected={disabled ? '' : selected}
                    play={play}
                    select={select}
                    setPromotion={setPromotion}
                />
                {promotion && !disabled && (
                    <div className="shogi-promote" role="group" aria-label="Promotion">
                        <button onClick={() => play(promotion + '+')}>Promote</button>
                        <button onClick={() => play(promotion)}>Stay unpromoted</button>
                        <button onClick={() => setPromotion('')}>Cancel</button>
                    </div>
                )}
            </div>
            <Hand
                hand={game.hand(pieceColours[orientation])}
                seat={orientation}
                {...(seat === orientation ? handControls : inactive)}
            />
            <div className="shogi-tools">
                <button aria-pressed={kanji} onClick={() => setKanji(!kanji)}>Kanji</button>
                <span aria-live="polite">{position.checked && !ended && colours[position.side] + ' in check'}</span>
                {active.includes('declare') && <button onClick={() => play('declare')}>Declare win</button>}
            </div>
        </div>
    );
}

function ShogiGrid({ game, own, checked, kanji, active, selected, play, select, setPromotion }: ShogiGridProps) {
    const order = own === Shogi.Color.BLACK ? Shogi.Square.all : reverseOrder;
    const pieces = order.map((square) => game.board.at(square));
    const { canvas, visible } = useBoardScene<readonly (CarvedPiece | undefined)[]>(
        pieces.map((piece) =>
            piece
                ? { reversed: piece.color !== own, wood: piece.color === Shogi.Color.BLACK ? 0xffdb8c : 0xe6ad62 }
                : undefined
        ),
        loadScene
    );

    return (
        <div className="board">
            <canvas ref={canvas} hidden={!visible} aria-hidden="true" />
            <div className={visible ? 'squares' : 'squares flat'} role="group" aria-label="Shogi board">
                {order.map(({ usi }, index) => (
                    <ShogiSquare
                        key={usi}
                        usi={usi}
                        index={index}
                        piece={pieces[index]}
                        own={own}
                        kanji={kanji}
                        active={active}
                        selected={selected}
                        checked={checked && pieces[index]?.color === game.color}
                        play={play}
                        select={select}
                        setPromotion={setPromotion}
                    />
                ))}
            </div>
        </div>
    );
}

async function loadScene() {
    const { CarvedPieces } = await import('../board/carved-pieces.ts');
    return (canvas: HTMLCanvasElement) => new CarvedPieces(canvas, 'wedge');
}
