import { useState } from 'react';
import { publicDescription } from '../../public-description.ts';
import type { HeartsTable } from './hearts-hand.ts';
import { computePlayError, seats, toCardName, type Card, type Play } from './hearts-rules.ts';

function CardFace({ card }: { readonly card: Card; }) {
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
            <p>{publicDescription.objective} If lowest is tied, play another hand.</p>
        </details>
    );
}

export function useHandSelection() {
    const [selected, setSelected] = useState<readonly Card[]>([]);
    const [error, setError] = useState<string>();
    function reset() {
        setSelected([]);
        setError(undefined);
    }
    function choose(card: Card, hand: readonly Card[], table: HeartsTable | undefined) {
        const problem = table && computePlayError(table, hand, card);
        setError(problem);
        if (problem) {
            setSelected([]);
        }
        else if (selected.includes(card)) {
            setSelected(selected.filter((other) => other !== card));
        }
        else if (!table && selected.length === 3) {
            setError('Deselect a card to change your pass.');
        }
        else {
            setSelected(table ? [card] : [...selected, card]);
        }
    }
    return { selected, error, choose, reset };
}

interface TrickProps {
    readonly trick: readonly Play[];
    readonly names: readonly string[];
    readonly label: string;
}

export function Trick({ trick, names, label }: TrickProps) {
    return (
        <div className="trick" role="group" aria-label={label}>
            {seats.map((seat) => {
                const card = trick.find((move) => move.seat === seat)?.card;
                return (
                    <div key={seat}>
                        {card
                            ? (
                                <>
                                    <CardFace card={card} />
                                    <span className="spoken">{names[seat]} played {toCardName(card)}</span>
                                </>
                            )
                            : <span>{names[seat]}</span>}
                    </div>
                );
            })}
        </div>
    );
}
