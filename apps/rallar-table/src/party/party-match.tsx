import { GameTable } from '../game-table.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { RememberOpponent } from '../opponents/remember-opponent.tsx';
import { TableInvitation } from '../table-invitation.tsx';
import type { TurnState } from '../table-match.ts';
import { GameChoice } from './game-choice.tsx';
import type { PartyPresentation } from './party-game.ts';
import type { PartyUpdate } from './party-game.ts';
import { ReconnectFailed } from './reconnect-failed.tsx';

export function PartyMatch<P extends TurnState<number>, A, V extends TurnState<number>>(
    props: FriendMatchProps & Pick<PartyPresentation<P, A, V>, 'definition' | 'Board'>
) {
    const { definition, table, Board } = props;
    const { connection, leave: exit } = props;
    const { offline, failed, pending, send, reconnect } = connection;
    // GroupTable mounts only the renderer selected by this update.
    const state = connection.state as PartyUpdate<V> | undefined;
    const controls = offline
        ? (
            <>
                {failed && <ReconnectFailed />}
                <button onClick={reconnect}>Reconnect</button>
            </>
        )
        : null;
    if (!state?.match) {
        return (
            <main className="page lobby">
                <button className="link back" onClick={exit}>← Game library</button>
                <h1>{table.game.name}</h1>
                <p role="status">
                    {offline
                        ? 'Reconnecting…'
                        : 'Waiting for players · ' + (state?.ready ?? 0) + ' of ' + table.count + ' ready'}
                </p>
                {controls}
                {table.invitation && (
                    <TableInvitation count={table.count} invitation={table.invitation} key={table.invitation.link} />
                )}
            </main>
        );
    }
    const { match, seat, voted, votes, paused } = state;
    const colours = definition.colours(table.count);
    const players = colours.map((colour, index) => (index === seat ? 'You' : 'Friend') + ' · ' + colour);
    const active = match.position.side;
    const blocked = offline || paused || pending;
    const status = offline
        ? 'Reconnecting…'
        : paused
        ? 'Waiting for reconnect…'
        : seat === active
        ? 'Your turn'
        : table.count === 2
        ? 'Friend’s turn'
        : colours[active] + ' to move';
    return (
        <GameTable
            key={match.id}
            gameId={definition.id}
            title={table.game.name}
            players={players}
            match={match}
            seat={seat}
            status={status}
            pending={blocked || voted || !!connection.state?.proposal}
            controls={
                <>
                    {controls}
                    {state.principals && !paused && !offline && (
                        <RememberOpponent principals={state.principals} colours={colours} />
                    )}
                    {match.result && <GameChoice match={match} table={table} connection={connection} />}
                    {match.result && (
                        <p>{offline || paused ? status : votes + ' of ' + table.count + ' ready for rematch'}</p>
                    )}
                </>
            }
            board={
                <Board
                    position={match.position}
                    seat={seat}
                    disabled={!!blocked || seat !== active || !!match.result}
                    ended={!!match.result}
                    onTurn={(action) => send('turn', action)}
                />
            }
            onLeave={exit}
            onRematch={() => send('rematch')}
            onResign={() => send('resign')}
        />
    );
}
