import type { TemporaryGamePlay } from '@shared-react/temporary-game/temporary-game.tsx';
import { HandControls, Trick, useHandSelection } from './hearts/hand-controls.tsx';
import { seats, toCardName } from './hearts/hearts-rules.ts';
import { seatNames, type HeartsView } from './hearts/hearts-view.ts';
import { WatchLink } from './watch-link.tsx';

export function HeartsRoom(play: TemporaryGamePlay<HeartsView>) {
    const { table, online, owner, seat, number, match, winner, ready, voted } = play.view;
    if (play.view.interrupted) {
        return <p role="status">A seat expired. Match interrupted without a winner.</p>;
    }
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
                    <ScoreTable view={play.view} />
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
    const { selected, error, choose } = useHandSelection();
    const { hand, table, number, match, online, seat } = view;
    if (!hand || !table) {
        return null;
    }
    const passing = table.turn === undefined;
    const disabled = online !== 4 || pending || hand.pass.length > 0 || (!passing && seat !== table.turn);
    const choice = hand.pass.length ? hand.pass : selected;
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
            <HandControls
                hand={hand.cards}
                selected={choice}
                done={disabled}
                choose={(card) => choose(card, hand.cards, passing ? undefined : table)}
            />
        </>
    );
}

function ScoreTable({ view }: { readonly view: HeartsView; }) {
    const table = view.table!;
    const finished = table.tricksPlayed === 13;
    return (
        <section className="table">
            <ul aria-label="Hand and total scores">
                {seats.map((s) => (
                    <li key={s}>
                        {seatNames[s]}
                        <br />
                        {table.penalties[s]} / {view.scores[s]}
                    </li>
                ))}
            </ul>
            <Trick names={seatNames} trick={table.trick} label="Current trick" />
            <small>
                {finished
                    ? 'Hand complete'
                    : table.turn === undefined
                    ? 'Pass ' + table.direction
                    : seatNames[table.turn] + ' to play'}
            </small>
        </section>
    );
}
