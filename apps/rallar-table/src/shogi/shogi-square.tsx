import {
    Color,
    standardPieceName,
    type Piece
} from 'tsshogi';

import { pieceNames } from './hand.tsx';
import { colours } from './shogi.ts';

interface SquareProps {
    readonly usi: string;
    readonly index: number;
    readonly piece: Piece | null;
    readonly own: Color;
    readonly kanji: boolean;
    readonly checked: boolean;
    readonly active: readonly string[];
    readonly selected: string;
    play(action: string): void;
    select(source: string): void;
    setPromotion(target: string): void;
}

export function ShogiSquare(
    { usi, index, piece, own, kanji, checked, active, selected, play, select, setPromotion }: SquareProps
) {
    const label = piece
        ? (piece.color === Color.BLACK ? colours[0] : colours[1]) + ' ' + pieceNames[piece.type]
        : 'empty';
    const target = selected + usi;
    const plain = active.includes(target);
    const promote = active.includes(target + '+');
    const enabled = plain || promote || active.some((move) => move.startsWith(usi));

    return (
        <button
            disabled={!enabled}
            aria-label={usi + ' ' + label + (enabled ? ' available' : '')}
            className={checked && piece?.type === 'king'
                ? 'checked'
                : plain || promote
                ? 'target'
                : selected === usi
                ? 'chosen'
                : ''}
            onClick={() => {
                if (plain && promote) {
                    setPromotion(target);
                }
                else if (plain || promote) {
                    play(plain ? target : target + '+');
                }
                else {
                    select(usi);
                }
            }}
        >
            {index % 9 === 0 && <span className="rank">{usi[1]}</span>}
            {index < 9 && <span className="file">{usi[0]}</span>}
            {piece && (
                <i className={piece.color === own ? 'own' : 'rival'} data-promoted={piece.sfen.startsWith('+')}>
                    <b>{kanji ? standardPieceName(piece.type) : piece.sfen.toUpperCase()}</b>
                </i>
            )}
        </button>
    );
}
