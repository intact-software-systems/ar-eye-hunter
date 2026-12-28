import { useState } from 'react';

import { computeTable, type HeartsTable } from './hearts/hearts-hand.ts';
import {
    computePlayError,
    seats,
    toCardName,
    type Card,
    type Play
} from './hearts/hearts-rules.ts';

const lessons = ['Opening lead', 'Pass left'] as const;
type Lesson = typeof lessons[number];

const cards: readonly Card[] = ['♣2', '♣7', '♣K', '♦4', '♦9', '♦J', '♠3', '♠8', '♠Q', '♥5', '♥6', '♥10', '♥A'];
const names = ['You', 'West', 'North', 'East'] as const;
const opening: HeartsTable = {
    direction: 'hold',
    turn: 0,
    trick: [],
    tricksPlayed: 0,
    lastTrick: [],
    heartsBroken: false,
    penalties: [0, 0, 0, 0]
};
const replies: readonly Play[] = [{ seat: 1, card: '♣6' }, { seat: 2, card: '♣A' }, { seat: 3, card: '♣9' }];

export function HeartsPractice() {
    const [lesson, setLesson] = useState<Lesson>('Opening lead');

    return (
        <main>
            <header>
                <strong>
                    <span aria-hidden="true">♥</span> Rallar Cards
                </strong>
                <span>Solo practice</span>
            </header>
            <section className="intro">
                <h1>Hearts</h1>
                <div role="group" aria-label="Practice exercise">
                    {lessons.map((choice) => (
                        <button
                            key={choice}
                            aria-pressed={lesson === choice}
                            onClick={() => setLesson(choice)}
                        >
                            {choice}
                        </button>
                    ))}
                </div>
            </section>
            <Exercise key={lesson} lesson={lesson} />
            <details>
                <summary>How to play</summary>
                <p>
                    Pass three cards left, right, then across on successive hands. Keep all cards on the fourth and
                    repeat.
                </p>
                <p>
                    Open with the 2 of clubs. Follow the first suit if possible. Otherwise discard any card, avoiding
                    penalties on the first trick unless forced. The highest card in the first suit wins and leads next.
                    Aces are high.
                </p>
                <p>
                    Lead hearts only after a heart has been played or when you have only hearts. Each heart costs 1
                    point and the queen of spades costs 13. Collect all 26 and each opponent takes 26 instead.
                </p>
                <p>Once any score reaches 100, the lowest score wins. If lowest is tied, play another hand.</p>
            </details>
        </main>
    );
}

function Exercise({ lesson }: { readonly lesson: Lesson; }) {
    const [selected, setSelected] = useState<readonly Card[]>([]);
    const [error, setError] = useState<string>();
    const [done, setDone] = useState(false);
    const passing = lesson === 'Pass left';
    const completed = done && !passing;
    const table = completed
        ? replies.reduce(computeTable, computeTable(opening, { seat: 0, card: selected[0] }))
        : opening;
    const hand = completed ? cards.filter((card) => !selected.includes(card)) : cards;
    const selection = selected.map(toCardName).join(', ');

    function confirmOrRestart() {
        if (done) {
            setSelected([]);
        }
        setError(undefined);
        setDone(!done);
    }

    function choose(card: Card) {
        const problem = passing ? undefined : computePlayError(table, cards, card);
        setError(problem);
        if (problem) {
            setSelected([]);
            return;
        }
        if (selected.includes(card)) {
            setSelected(selected.filter((other) => other !== card));
        }
        else if (selected.length === 3) {
            setError('Deselect a card to change your pass.');
        }
        else {
            setSelected(passing ? [...selected, card] : [card]);
        }
    }

    return (
        <>
            <Table table={table} passing={passing} selected={selected} />
            <div className="action">
                <p role="status">{error ?? (passing ? passMessage(selection, done) : leadMessage(selection, table))}</p>
                <button disabled={!done && selected.length !== (passing ? 3 : 1)} onClick={confirmOrRestart}>
                    {done ? 'Try again' : passing ? 'Confirm pass' : 'Play card'}
                </button>
            </div>
            <HandControls hand={hand} selected={selected} done={done} choose={choose} />
        </>
    );
}

function passMessage(selection: string, done: boolean): string {
    if (done) {
        return 'Pass confirmed for practice. ' + selection;
    }
    return selection ? 'Passing left to West · ' + selection : 'Choose three cards to pass to West.';
}

function leadMessage(selection: string, table: HeartsTable): string {
    if (table.tricksPlayed > 0) {
        const winner = table.lastTrick.find((play) => play.seat === table.turn)!;
        return names[winner.seat] + ' wins with the ' + toCardName(winner.card) + ' and leads next.';
    }
    return selection ? 'Your lead · ' + selection : 'Your turn. Choose the opening card.';
}

interface TableProps {
    readonly table: HeartsTable;
    readonly passing: boolean;
    readonly selected: readonly Card[];
}

function Table({ table, passing, selected }: TableProps) {
    return (
        <section className="table">
            <ul aria-label="Penalty points">
                {seats.map((seat) => (
                    <li key={seat}>
                        {names[seat]} <strong>{table.penalties[seat]}</strong>
                    </li>
                ))}
            </ul>
            {passing
                ? (
                    <div className="preview">
                        <strong>{selected.length} of 3</strong>
                        <span>Pass to West</span>
                    </div>
                )
                : (
                    <div
                        className="trick"
                        role="group"
                        aria-label={table.lastTrick.length ? 'Last trick' : 'Current trick'}
                    >
                        {seats.map((seat) => {
                            const card = table.lastTrick.find((play) => play.seat === seat)?.card;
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
                )}
            <small>{passing ? 'Practice selection only' : 'Trick 1 · Scripted replies'}</small>
        </section>
    );
}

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

function HandControls({ hand, selected, done, choose }: HandControlsProps) {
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
