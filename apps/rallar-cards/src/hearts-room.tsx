import type { TemporaryGamePlay, TemporaryGameProps } from '@shared-react/temporary-game/temporary-game.tsx';

import { HandControls } from './card-controls.tsx';
import { toCardName } from './card-deck.ts';
import { seatNames, seats } from './card-seats.ts';
import {
    Trick,
    useHandSelection
} from './hearts/hand-controls.tsx';
import {
    isPublicHeartsView,
    type HeartsView,
    type PublicHeartsView
} from './hearts/hearts-view.ts';

export const renderPublicHearts: NonNullable<TemporaryGameProps<HeartsView>['renderPublic']> = (view) => {
    if (!isPublicHeartsView(view)) {
        return <p role="alert">This Hearts table is unavailable.</p>;
    }
    const label = view.trick.length === 4 ? 'Last trick' : 'Current trick';
    return <ScoreTable {...view} label={label} status={label + ' · Hand / total points'} />;
};

export function HeartsRoom(play: TemporaryGamePlay<HeartsView>) {
    const { table, online, canDeal, seat, number, match } = play.view;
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
            {!table && canDeal && <button disabled={paused || play.pending} onClick={deal}>Deal cards</button>}
            {table && (
                <>
                    <p>Hand {number} · {seat === null ? 'Watching' : 'You are ' + seatNames[seat]}</p>
                    <ScoreTable
                        trick={table.trick}
                        penalties={table.penalties}
                        scores={play.view.scores}
                        label="Current trick"
                        status={finished
                            ? 'Hand complete'
                            : table.turn === undefined
                            ? 'Pass ' + table.direction
                            : seatNames[table.turn] + ' to play'}
                    />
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
                    {finished && <HandResult {...play} />}
                </>
            )}
        </>
    );
}

function HandResult(play: TemporaryGamePlay<HeartsView>) {
    const { winner, ready, voted, event, seat, number, match, canDeal, online } = play.view;
    const paused = online !== 4;
    return (
        <>
            {winner !== null && <p>{seatNames[winner]} wins{!event && <>· {ready} of 4 ready</>}</p>}
            {!event && winner !== null && seat !== null && !voted && (
                <button
                    disabled={paused || play.pending}
                    onClick={() => play.send({ kind: 'vote', number, match })}
                >
                    Play again
                </button>
            )}
            {canDeal && (winner === null || !event && ready === 4) && (
                <button
                    disabled={paused || play.pending}
                    onClick={() => play.send({ kind: 'deal', number, match })}
                >
                    {winner === null ? 'Next hand' : 'Start rematch'}
                </button>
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
                    {passing && !hand.pass.length && selected.length > 0 && !error && selected.length + ' of 3 · '}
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

interface ScoreTableProps extends PublicHeartsView {
    readonly label: string;
    readonly status: string;
}

function ScoreTable({ trick, penalties, scores, label, status }: ScoreTableProps) {
    return (
        <section className="table">
            <ul aria-label="Hand and total scores">
                {seats.map((seat) => (
                    <li key={seat}>
                        {seatNames[seat]}
                        <br />
                        {penalties[seat]} / {scores[seat]}
                    </li>
                ))}
            </ul>
            <Trick names={seatNames} trick={trick} label={label} />
            <small>{status}</small>
        </section>
    );
}
