import { useEffect, useState } from 'react';

import { readTemporaryGameLink, toTemporaryGameLink } from '@shared-react/temporary-game-link.ts';
import type { TemporaryGamePlay } from '@shared-react/temporary-game.tsx';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';

import { CardFace, HandControls } from './hearts/hand-controls.tsx';
import { computePlayError, seats, toCardName, type Card } from './hearts/hearts-rules.ts';
import { scope, seatNames, type HeartsView } from './hearts/hearts-view.ts';

export function HeartsRoom(play: TemporaryGamePlay<HeartsView>) {
    const { table, online, owner, seat, number, match, winner, ready, voted } = play.view;
    const finished = table?.tricksPlayed === 13;
    const paused = online !== 4;
    const deal = () => play.send({ kind: 'deal', number, match });
    return (
        <>
            <p role="status">
                {online} of 4 players connected{table && paused ? ' · Paused until everyone returns' : ''}
            </p>
            {play.invitation && <WatchLink invitation={play.invitation} />}
            {!table && owner && <button disabled={paused || play.pending} onClick={deal}>Deal cards</button>}
            {table && (
                <>
                    <p>Hand {number} · {seat === null ? 'Watching' : 'You are ' + seatNames[seat]}</p>
                    <section className="table">
                        <ul aria-label="Hand and total scores">
                            {seats.map((s) => (
                                <li key={s}>
                                    {seatNames[s]}
                                    <br />
                                    {table.penalties[s]} / {play.view.scores[s]}
                                </li>
                            ))}
                        </ul>
                        <div className="trick" role="group" aria-label="Current trick">
                            {seats.map((s) => {
                                const card = table.trick.find((move) => move.seat === s)?.card;
                                return (
                                    <div key={s}>
                                        {card
                                            ? (
                                                <>
                                                    <CardFace card={card} />
                                                    <span className="spoken">
                                                        {seatNames[s]} played {toCardName(card)}
                                                    </span>
                                                </>
                                            )
                                            : <span>{seatNames[s]}</span>}
                                    </div>
                                );
                            })}
                        </div>
                        <small>
                            {finished
                                ? 'Hand complete'
                                : table.turn === undefined
                                ? 'Pass ' + table.direction
                                : seatNames[table.turn] + ' to play'}
                        </small>
                    </section>
                    {!finished && seat !== null && (
                        <ChooseCards key={[match, number, table.tricksPlayed, table.turn].join('-')} {...play} />
                    )}
                    {table.lastTrick.length > 0 && (
                        <details>
                            <summary>Last trick</summary>
                            {table.lastTrick.map((move) => (
                                <p key={move.seat}>{seatNames[move.seat]} · {toCardName(move.card)}</p>
                            ))}
                        </details>
                    )}
                    {winner !== null && <p>{seatNames[winner]} wins · {ready} of 4 ready</p>}
                    {winner !== null && seat !== null && !voted && (
                        <button
                            disabled={paused || play.pending}
                            onClick={() => play.send({ kind: 'vote', number, match })}
                        >
                            Play again
                        </button>
                    )}
                    {finished && owner && (winner === null || ready === 4) && (
                        <button disabled={paused || play.pending} onClick={deal}>
                            {winner === null ? 'Next hand' : 'Start rematch'}
                        </button>
                    )}
                </>
            )}
        </>
    );
}

function ChooseCards({ view, send, pending }: TemporaryGamePlay<HeartsView>) {
    const [selected, select] = useState<readonly Card[]>([]);
    const [error, explain] = useState('');
    const { hand, table, number, match, online, seat } = view;
    if (!hand || !table) {
        return null;
    }
    const passing = table.turn === undefined;
    const disabled = online !== 4 || pending || hand.pass.length > 0 || (!passing && seat !== table.turn);
    const choice = hand.pass.length ? hand.pass : selected;
    const choose = (card: Card) => {
        const problem = passing ? undefined : computePlayError(table, hand.cards, card);
        explain(problem ?? '');
        if (problem) {
            select([]);
        }
        else if (selected.includes(card)) {
            select(selected.filter((other) => other !== card));
        }
        else if (passing && selected.length === 3) {
            explain('Deselect a card before choosing another.');
        }
        else {
            select(passing ? [...selected, card] : [card]);
        }
    };
    return (
        <>
            <div className="action">
                <p role="status">
                    {hand.pass.length ? 'Pass confirmed · ' : ''}
                    {error || choice.map(toCardName).join(', ') ||
                        (disabled ? 'Waiting for players' : passing ? 'Select three cards' : 'Your turn')}
                </p>
                <button
                    disabled={disabled || selected.length !== (passing ? 3 : 1)}
                    onClick={() => send({ kind: passing ? 'pass' : 'play', number, match, cards: selected })}
                >
                    {passing ? 'Confirm pass' : 'Play card'}
                </button>
            </div>
            <HandControls hand={hand.cards} selected={choice} done={disabled} choose={choose} />
        </>
    );
}

function WatchLink({ invitation }: { readonly invitation: string; }) {
    const [watch, setWatch] = useState('');
    useEffect(() => {
        const player = readTemporaryGameLink(invitation, location.href, scope);
        const controller = new AbortController();
        if (player) {
            void hashRoomInvitationSecret(player.secret).then((secret) => {
                if (!controller.signal.aborted) {
                    setWatch(toTemporaryGameLink(location.href, player.roomRef, { kind: 'join', secret }));
                }
            });
        }
        return () => controller.abort();
    }, [invitation]);
    return watch
        ? (
            <details>
                <summary>Invite one watcher</summary>
                <label>
                    Watch link<input readOnly value={watch} onFocus={(event) => event.target.select()} />
                </label>
            </details>
        )
        : null;
}
