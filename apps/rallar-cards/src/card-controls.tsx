import { toCardName, toSortedHand, type Card } from './card-deck.ts';

export function CardFace({ card }: { readonly card: Card; }) {
    return (
        <span className={card[0] === '♦' || card[0] === '♥' ? 'red' : 'black'} aria-hidden="true">
            {card.slice(1)}
            <b>{card[0]}</b>
        </span>
    );
}

interface HandControlsProps {
    readonly hand: readonly Card[];
    readonly selected: readonly Card[];
    readonly done: boolean;
    readonly choose: (card: Card) => void;
    readonly playable?: readonly Card[];
}

export function HandControls({ hand, selected, done, choose, playable }: HandControlsProps) {
    return (
        <div className="hand" role="group" aria-label="Your hand">
            {toSortedHand(hand).map((card) => (
                <button
                    key={card}
                    disabled={done || !!playable && !playable.includes(card)}
                    aria-pressed={selected.includes(card)}
                    aria-label={toCardName(card)}
                    onClick={() => choose(card)}
                >
                    <CardFace card={card} />
                </button>
            ))}
        </div>
    );
}
