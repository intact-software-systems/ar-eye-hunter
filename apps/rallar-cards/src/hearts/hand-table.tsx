import { toCardName } from '../card-deck.ts';
import { seatNames, seats } from '../card-seats.ts';
import { Trick } from './hand-controls.tsx';
import { createHeartsTable } from './hearts-table.ts';
import type { PublicHearts } from './public-hearts.ts';

interface HandTableProps {
    /** From the first hand on. */
    readonly match: PublicHearts;
    readonly role: string | null;
}

/** What lies open on the table, for the players and for everybody who watches. */
export function HandTable({ match, role }: HandTableProps) {
    const { trick, lastTrick, penalties, scores, handNumber, winner } = match;
    return (
        <>
            <p>Hand {handNumber}{role && ' · ' + role}</p>
            <section className="table">
                <ul aria-label="Hand and total scores">
                    {seats.map((player) => (
                        <li key={player}>
                            {seatNames[player]}
                            <br />
                            {penalties[player]} / {scores[player]}
                        </li>
                    ))}
                </ul>
                <Trick names={seatNames} trick={trick} label="Current trick" />
                <small>{toTableLabel(match)}</small>
            </section>
            {lastTrick.length > 0 && (
                <details>
                    <summary>Last trick</summary>
                    {lastTrick.map((play) => <p key={play.seat}>{seatNames[play.seat]} · {toCardName(play.card)}</p>)}
                </details>
            )}
            {winner !== null && <p>{seatNames[winner]} wins</p>}
        </>
    );
}

function toTableLabel({ phase, handNumber, turn }: PublicHearts): string {
    if (phase === 'pass') {
        return 'Pass ' + createHeartsTable(handNumber).direction;
    }
    if (phase !== 'play') {
        return 'Hand complete';
    }
    return turn === null ? 'Whoever has the 2 of clubs starts' : seatNames[turn] + ' to play';
}
