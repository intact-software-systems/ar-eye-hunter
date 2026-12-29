import { useState } from 'react';

import { TemporaryGame, type TemporaryGamePlay } from '@shared-react/temporary-game/temporary-game.tsx';

import { CardFace, HandControls } from '../card-controls.tsx';
import {
    suitNames,
    suits,
    toCardName,
    type Card
} from '../card-deck.ts';
import { seatNames, seats } from '../card-seats.ts';
import { canPlay } from './eights-rules.ts';
import { decodeEightsView, eightsScope, type EightsTable, type EightsView } from './eights-view.ts';

export default function EightsEntry() {
    return (
        <div className="cards eights">
            <header>
                <strong>Rallar Cards</strong>
                <a href="/">Hearts</a>
            </header>
            <section className="intro">
                <h1>Crazy Eights</h1>
                <span>Private · 4 players</span>
            </section>
            <TemporaryGame
                scope={eightsScope}
                capacity={seats.length}
                hostLabel="Host Crazy Eights"
                decodeView={decodeEightsView}
            >
                {(play) => <EightsRoom {...play} />}
            </TemporaryGame>
            <details>
                <summary>How to play</summary>
                <p>
                    South starts. Play clockwise with five cards each. Match the rank or suit on top. An eight lets you
                    choose the next suit. An opening eight keeps its printed suit.
                </p>
                <p>If you cannot play, draw one and end your turn. When the stock runs out, pass instead.</p>
                <p>
                    Empty your hand to win. Four consecutive passes also end the game. Lowest penalty wins, including
                    ties. Eights cost 50, face cards 10, aces 1 and other cards their number.
                </p>
            </details>
        </div>
    );
}

function EightsRoom(play: TemporaryGamePlay<EightsView>) {
    const { online, table, interrupted, seat, canDeal, hand } = play.view;
    if (interrupted) {
        return <p role="status">A seat expired. Match interrupted without a winner.</p>;
    }
    const paused = online !== seats.length;
    return (
        <>
            <p role="status">
                {online}{' '}
                of 4 players connected{table && paused && !table.scores ? ' · Paused until everyone returns' : ''}
            </p>
            {canDeal && (
                <button disabled={paused || play.pending} onClick={() => play.send({ kind: 'deal' })}>
                    Deal cards
                </button>
            )}
            {table && (
                <>
                    <p>{seat === null ? 'Watching' : 'You are ' + seatNames[seat]}</p>
                    <Discard table={table} />
                    {hand && !table.scores && (
                        <EightsControls
                            key={play.revision}
                            hand={hand}
                            table={table}
                            send={play.send}
                            disabled={paused || play.pending || seat !== table.turn}
                        />
                    )}
                </>
            )}
        </>
    );
}

function Discard({ table }: { readonly table: EightsTable; }) {
    const { top, suit, scores, turn, counts, stock } = table;
    const winners = scores
        ? seats.filter((seat) => scores[seat] === Math.min(...scores)).map((seat) => seatNames[seat])
        : [];
    return (
        <section className="table">
            <ul aria-label={scores ? 'Penalty points' : 'Cards left'}>
                {seats.map((seat) => (
                    <li key={seat}>
                        {seatNames[seat]} <strong>{(scores ?? counts)[seat]}</strong>
                    </li>
                ))}
            </ul>
            <div className="trick">
                <div>
                    <CardFace card={top} />
                    <span className="spoken">{toCardName(top)}</span>
                </div>
            </div>
            {scores
                ? (
                    <p role="status">
                        Game over · {winners.join(' and ')} {winners.length === 1 ? 'wins' : 'tie'} · Penalty points
                    </p>
                )
                : <p>{seatNames[turn]} to play · Suit {suitNames[suit]} · Stock {stock}</p>}
        </section>
    );
}

interface EightsControlsProps {
    readonly table: EightsTable;
    readonly hand: readonly Card[];
    readonly disabled: boolean;
    readonly send: TemporaryGamePlay<EightsView>['send'];
}

function EightsControls({ table, hand, disabled, send }: EightsControlsProps) {
    const [card, choose] = useState<Card>();
    const playable = hand.filter((candidate) => canPlay(table, candidate));
    const wild = card?.endsWith('8');
    return (
        <>
            <div className="action">
                <p role="status">{disabled ? 'Waiting for players' : wild ? 'Choose a suit' : 'Your turn'}</p>
                {!playable.length
                    ? (
                        <button disabled={disabled} onClick={() => send({ kind: table.stock ? 'draw' : 'pass' })}>
                            {table.stock ? 'Draw one' : 'Pass turn'}
                        </button>
                    )
                    : !wild && (
                        <button disabled={disabled || !card} onClick={() => send({ kind: 'play', card })}>
                            Play card
                        </button>
                    )}
            </div>
            {wild && (
                <div role="group" aria-label="Choose suit">
                    {suits.map((suit) => (
                        <button
                            key={suit}
                            disabled={disabled}
                            onClick={() => send({ kind: 'play', card, suit })}
                        >
                            {suitNames[suit]}
                        </button>
                    ))}
                </div>
            )}
            <HandControls
                hand={hand}
                selected={card ? [card] : []}
                done={disabled}
                choose={choose}
                playable={playable}
            />
        </>
    );
}
