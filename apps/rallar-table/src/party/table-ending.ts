/** Why the server closed a friend table. It goes to the other players as the reason of the socket's close. */
export type TableEnding = 'left' | 'away';

/** The server gives no reason when the table ended without a player's doing. */
export function toEndingStatus(reason: string, players: number) {
    const friend = players === 2 ? 'Your friend' : 'A player';
    const cause: Readonly<Record<string, string>> = {
        left: friend + ' left. ',
        away: friend + ' did not come back. '
    } satisfies Record<TableEnding, string>;
    return (cause[reason] ?? '') + 'The table has closed.';
}
