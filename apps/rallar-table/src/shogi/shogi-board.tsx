import { useMemo, useState } from 'react';
import {
    Color,
    Square
} from 'tsshogi';
import type { CarvedPiece } from '../carved-pieces.ts';
import type { BoardProps, Seat } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import { Hand } from './hand.tsx';
import { ShogiSquare } from './shogi-square.tsx';
import { colours, legalMoves, toGame, type Position } from './shogi.ts';
import './shogi.css';

const reverseOrder = Square.all.toReversed();
export function ShogiBoard({ position, seat, disabled, ended, onTurn }: BoardProps<Position, string>) {
    const game = useMemo(() => toGame(position), [position]);
    const moves = useMemo(() => disabled ? [] : legalMoves(position), [disabled, position]);
    const [selected, setSelected] = useState('');
    const [promotion, setPromotion] = useState('');
    const [kanji, setKanji] = useState(false);
    const order = seat === 0 ? Square.all : reverseOrder;
    const pieces = order.map((square) => game.board.at(square));
    const own = seat === 0 ? Color.BLACK : Color.WHITE;
    const { canvas, visible } = useBoardScene<readonly (CarvedPiece | undefined)[]>(
        pieces.map((piece) =>
            piece
                ? { reversed: piece.color !== own, wood: piece.color === Color.BLACK ? 0xffdb8c : 0xe6ad62 }
                : undefined
        ),
        loadScene
    );
    const active = !disabled && !promotion ? moves : [];
    function select(source: string) {
        setSelected(source === selected ? '' : source);
    }
    function play(action: string) {
        setPromotion('');
        setSelected('');
        onTurn(action);
    }
    function hand(index: Seat) {
        return (
            <Hand
                hand={index === 0 ? game.blackHand : game.whiteHand}
                seat={index}
                moves={seat === index ? active : []}
                selected={seat === index ? selected : ''}
                select={select}
            />
        );
    }
    return (
        <div className="shogi">
            {hand(seat === 0 ? 1 : 0)}
            <div className="board-frame">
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
                                selected={disabled ? '' : selected}
                                checked={position.checked && pieces[index]?.color === game.color}
                                play={play}
                                select={select}
                                setPromotion={setPromotion}
                            />
                        ))}
                    </div>
                </div>
                {promotion && !disabled && (
                    <div className="shogi-promote" role="group" aria-label="Promotion">
                        <button onClick={() => play(promotion + '+')}>Promote</button>
                        <button onClick={() => play(promotion)}>Stay unpromoted</button>
                        <button onClick={() => setPromotion('')}>Cancel</button>
                    </div>
                )}
            </div>
            {hand(seat)}
            <div className="shogi-tools">
                <button aria-pressed={kanji} onClick={() => setKanji(!kanji)}>Kanji</button>
                <span aria-live="polite">{position.checked && !ended && colours[position.side] + ' in check'}</span>
                {active.includes('declare') && <button onClick={() => play('declare')}>Declare win</button>}
            </div>
        </div>
    );
}

async function loadScene() {
    const { CarvedPieces } = await import('../carved-pieces.ts');
    return (canvas: HTMLCanvasElement) => new CarvedPieces(canvas, 'wedge');
}
