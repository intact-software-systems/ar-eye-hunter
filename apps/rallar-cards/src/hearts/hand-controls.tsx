import { toCardName, type Card } from './hearts-rules.ts';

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
}

export function HandControls({ hand, selected, done, choose }: HandControlsProps) {
    return (
        <div className="hand" role="group" aria-label="Your hand">
            {hand.map((card) => (
                <button
                    key={card}
                    disabled={done}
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

export function Rules() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Pass three cards left, right, then across on successive hands. Keep all cards on the fourth and repeat.
            </p>
            <p>
                Open with the 2 of clubs. Follow the first suit if possible. Otherwise discard any card, avoiding
                penalties on the first trick unless forced. The highest card in the first suit wins and leads next. Aces
                are high.
            </p>
            <p>
                Lead hearts only after a heart has been played or when you have only hearts. Each heart costs 1 point
                and the queen of spades costs 13. Collect all 26 and each opponent takes 26 instead.
            </p>
            <p>Once any score reaches 100, the lowest score wins. If lowest is tied, play another hand.</p>
        </details>
    );
}
