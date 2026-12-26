import {
    handPieceTypes,
    pieceTypeToSFEN,
    type ImmutableHand,
    type PieceType
} from 'tsshogi';

import type { Seat } from '../table-match.ts';
import { colours } from './shogi.ts';

export const pieceNames: Record<PieceType, string> = {
    pawn: 'pawn',
    lance: 'lance',
    knight: 'knight',
    silver: 'silver',
    gold: 'gold',
    bishop: 'bishop',
    rook: 'rook',
    king: 'king',
    promPawn: 'promoted pawn',
    promLance: 'promoted lance',
    promKnight: 'promoted knight',
    promSilver: 'promoted silver',
    horse: 'horse',
    dragon: 'dragon'
};

interface HandProps {
    readonly hand: ImmutableHand;
    readonly seat: Seat;
    readonly moves: readonly string[];
    readonly selected: string;
    select(piece: string): void;
}

export function Hand({ hand, seat, moves, selected, select }: HandProps) {
    const held = handPieceTypes.filter((type) => hand.count(type) > 0);
    return (
        <div className="shogi-hand" role="group" aria-label={colours[seat] + ' hand'}>
            <strong>{colours[seat]} hand</strong>
            {held.length === 0 && <span>Empty</span>}
            {held.map((type) => {
                const count = hand.count(type);
                const drop = pieceTypeToSFEN(type) + '*';
                return (
                    <button
                        key={type}
                        disabled={!moves.some((move) => move.startsWith(drop))}
                        aria-label={'Drop ' + pieceNames[type]}
                        aria-description={count + ' in hand'}
                        aria-pressed={selected === drop}
                        onClick={() => select(drop)}
                    >
                        {pieceNames[type]} × {count}
                    </button>
                );
            })}
        </div>
    );
}
