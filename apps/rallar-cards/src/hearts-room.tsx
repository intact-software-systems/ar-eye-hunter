import { RoomMatchNotices, type RoomMatchWords } from '@shared-react/temporary-game/room-match-notices.tsx';
import type { RoomMatch } from '@shared-react/temporary-game/use-room-match.ts';

import { HandControls } from './card-controls.tsx';
import { isCard, toCardName, type Card } from './card-deck.ts';
import { seatNames, seats, type Seat } from './card-seats.ts';
import {
    Trick,
    useHandSelection
} from './hearts/hand-controls.tsx';
import {
    computeNextHeartsDeal,
    computeRequiredLacks,
    replayHeartsMatch,
    toHeartsHand,
    type HeartsMatch,
    type HeartsMove
} from './hearts/replay-hearts-match.ts';

const words: RoomMatchWords = {
    game: 'Hearts',
    away: 'Another player is away. The match goes on, and your own cards still count.',
    endings: {
        reporting: 'Saving the result…',
        'report-missing': 'Waiting for more pages. The result counts once three of the four pages confirmed it.',
        agreed: 'The result counts. At least three of the four pages confirmed it.',
        disputed: 'The players’ pages have different results, so this match has none.'
    }
};

/** The table with what this seat may do and what the page waits for. */
export function HeartsRoom(room: RoomMatch) {
    const { view, reconnect, seatEnd, playAgain } = room;
    const match = replayHeartsMatch(view.moves);
    const seat = view.seat === null ? null : view.seat - 1 as Seat;
    const problem = seatEnd ? undefined : toTableProblem(room);
    return (
        <>
            {problem && <p role="status">{problem}</p>}
            <RoomMatchNotices view={view} reconnect={reconnect} seatEnd={seatEnd} words={words} />
            {match.handNumber > 0 && <HandTable match={match} role={toRole(room)} />}
            {seat !== null && (match.phase === 'pass' || match.phase === 'play') && (
                <ChooseCards
                    key={[match.deal, match.phase, match.playedCards.length].join('-')}
                    room={room}
                    match={match}
                    seat={seat}
                />
            )}
            {view.status === 'playing' && seat !== null && match.phase === 'deal' && (
                <DealHand {...room} match={match} />
            )}
            {!problem && view.canPlayAgain && (
                <>
                    <button disabled={!view.isConnected || !view.isFull} onClick={playAgain}>Play again</button>
                    {!view.isFull && <p role="status">You can play again once all four players are here.</p>}
                </>
            )}
            {!problem && match.handNumber === 0 && seat === null && <p>{toRole(room)}</p>}
        </>
    );
}

function toTableProblem({ view: { status } }: RoomMatch): string | undefined {
    switch (status) {
        case 'waiting-for-players':
            return 'Waiting for four players';
        case 'opening':
            return 'Setting up the table…';
        default:
            return undefined;
    }
}

function canAct({ view }: RoomMatch): boolean {
    return view.status === 'playing' && view.isConnected && view.ownMove === null;
}

function toRole({ view: { seat }, seatEnd }: RoomMatch): string | null {
    if (seatEnd) {
        return null;
    }
    return seat === null ? 'Watching' : 'You are ' + seatNames[seat - 1];
}

interface HandTableProps {
    readonly match: HeartsMatch;
    readonly role: string | null;
}

function HandTable({ match, role }: HandTableProps) {
    const { table, scores, handNumber, winner } = match;
    return (
        <>
            <p>Hand {handNumber}{role && ' · ' + role}</p>
            <section className="table">
                <ul aria-label="Hand and total scores">
                    {seats.map((player) => (
                        <li key={player}>
                            {seatNames[player]}
                            <br />
                            {table.penalties[player]} / {scores[player]}
                        </li>
                    ))}
                </ul>
                <Trick names={seatNames} trick={table.trick} label="Current trick" />
                <small>{toTableLabel(match)}</small>
            </section>
            {table.lastTrick.length > 0 && (
                <details>
                    <summary>Last trick</summary>
                    {table.lastTrick.map((play) => (
                        <p key={play.seat}>{seatNames[play.seat]} · {toCardName(play.card)}</p>
                    ))}
                </details>
            )}
            {winner !== null && <p>{seatNames[winner]} wins</p>}
        </>
    );
}

function toTableLabel({ phase, table: { direction, turn } }: HeartsMatch): string {
    if (phase === 'pass') {
        return 'Pass ' + direction;
    }
    if (phase !== 'play') {
        return 'Hand complete';
    }
    return turn === undefined ? 'Whoever has the 2 of clubs starts' : seatNames[turn] + ' to play';
}

/** Any seat may deal. */
function DealHand(room: RoomMatch & Pick<HandTableProps, 'match'>) {
    const { match, deal } = room;
    return (
        <button disabled={!canAct(room)} onClick={() => deal(computeNextHeartsDeal(match))}>
            {match.handNumber === 0 ? 'Deal cards' : 'Next hand'}
        </button>
    );
}

interface ChooseCardsProps {
    readonly room: RoomMatch;
    readonly match: HeartsMatch;
    readonly seat: Seat;
}

function ChooseCards({ room, match, seat }: ChooseCardsProps) {
    const { selected, error, choose } = useHandSelection();
    const { share } = room.view;
    if (share === null) {
        return <p role="status">Getting your cards…</p>;
    }
    const hand = toHeartsHand(match, share);
    const isPassing = match.phase === 'pass';
    const hasPassed = match.passedSeats.includes(seat);
    const isInTurn = isPassing ? !hasPassed : isTurn(match, seat, hand);
    const choice = isPassing ? share.passed?.filter(isCard) ?? selected : selected;
    const disabled = !isInTurn || !canAct(room);
    const names = choice.map(toCardName).join(', ');
    return (
        <>
            <div className="action">
                <p role="status">
                    {isPassing && hasPassed && 'Pass confirmed · '}
                    {isPassing && !hasPassed && selected.length > 0 && !error && selected.length + ' of 3 · '}
                    {error || names ||
                        (isInTurn ? isPassing ? 'Select three cards' : 'Your turn' : 'Waiting for players')}
                </p>
                <button
                    disabled={disabled || selected.length !== (isPassing ? 3 : 1)}
                    onClick={() => isPassing ? room.pass(share.deal, selected) : playCard(room, match, selected[0])}
                >
                    {isPassing ? 'Confirm pass' : 'Play card'}
                </button>
            </div>
            <HandControls
                hand={hand}
                selected={choice}
                done={disabled}
                choose={(card) => choose(card, hand, isPassing ? undefined : match.table)}
            />
        </>
    );
}

/** The player with the 2 of clubs is the only one who knows that it is this seat's turn to open. */
function isTurn({ table: { turn } }: HeartsMatch, seat: Seat, hand: readonly Card[]): boolean {
    return turn === undefined ? hand.includes('♣2') : turn === seat;
}

function playCard({ play }: RoomMatch, match: HeartsMatch, card: Card): void {
    play({ card } satisfies HeartsMove, {
        deal: match.deal!,
        holds: [card],
        lacks: computeRequiredLacks(match, card)
    });
}
