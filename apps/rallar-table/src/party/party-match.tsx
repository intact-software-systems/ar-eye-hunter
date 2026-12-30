import { GameTable } from '../game-table.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { RememberOpponent } from '../opponents/remember-opponent.tsx';
import { TableInvitations } from '../table-invitation.tsx';
import type { TurnState } from '../table-match.ts';
import { GameChoice } from './game-choice.tsx';
import type { PartyPresentation, PartyUpdate } from './party-game.ts';

export function PartyMatch<P extends TurnState<number>, A, V extends TurnState<number>>(
    props: FriendMatchProps & Pick<PartyPresentation<P, A, V>, 'definition' | 'Board'>
) {
    const { definition, table, Board, connection, leave } = props;
    const { offline, pending, send, reconnect } = connection;
    // GroupTable mounts only the renderer selected by this update.
    const state = connection.state as PartyUpdate<V> | undefined;
    if (!state?.match) {
        return <PartyLobby {...props} />;
    }
    const { match, seat, voted, votes, paused } = state;
    const colours = definition.colours(table.count);
    const players = colours.map((colour, index) => (index === seat ? 'You' : 'Friend') + ' · ' + colour);
    const active = match.position.side;
    const interrupted = offline ? 'Reconnecting…' : paused ? 'Waiting for reconnect…' : undefined;
    const blocked = interrupted ?? (pending ? 'Sending…' : undefined);
    const turn = seat === active ? 'Your turn' : table.count === 2 ? 'Friend’s turn' : colours[active] + ' to move';
    return (
        <GameTable
            key={match.id}
            gameId={definition.id}
            title={table.game.name}
            players={players}
            match={match}
            seat={seat}
            status={blocked ?? turn}
            pending={!!blocked || voted || !!connection.state?.proposal}
            controls={
                <>
                    {offline && <button onClick={reconnect}>Reconnect</button>}
                    {state.principals && !interrupted && (
                        <RememberOpponent principals={state.principals} colours={colours} />
                    )}
                    {match.result && <GameChoice match={match} table={table} connection={connection} />}
                    {match.result && <p>{blocked ?? votes + ' of ' + table.count + ' ready for rematch'}</p>}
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
            onLeave={leave}
            onRematch={() => send('rematch')}
            onResign={() => send('resign')}
        />
    );
}

function PartyLobby({ connection, table, leave }: Pick<FriendMatchProps, 'connection' | 'table' | 'leave'>) {
    const { offline, reconnect, state } = connection;
    return (
        <main className="page lobby">
            <button className="link back" onClick={leave}>← Game library</button>
            <h1>{table.game.name}</h1>
            <p role="status">
                {offline
                    ? 'Reconnecting…'
                    : 'Waiting for players · ' + (state?.ready ?? 0) + ' of ' + table.count + ' ready'}
            </p>
            {offline && <button onClick={reconnect}>Reconnect</button>}
            {table.invitation && (
                <TableInvitation count={table.count} invitation={table.invitation} key={table.invitation.link} />
            )}
        </main>
    );
}
