import { useState } from 'react';
import { catalogue, playerCounts } from '../catalogue.ts';
import { resolveKeptBoard } from '../kept-table/kept-table.ts';
import type { FriendMatchProps } from '../online/online-match.tsx';
import type { Match, TurnState } from '../table-match.ts';

interface ChoiceProps extends Pick<FriendMatchProps, 'connection' | 'table'> {
    readonly match: Pick<Match<TurnState<number>>, 'id' | 'revision'>;
}
export function GameChoice({ table, connection, match }: ChoiceProps) {
    const [choosing, setChoosing] = useState(false);
    const { state, offline, pending, submit } = connection;
    const options = catalogue.filter((game) =>
        game.id !== table.game.id && playerCounts(game).includes(table.count) && !resolveKeptBoard(game)
    );
    if (!options.length || !state || offline || state.paused) {
        return null;
    }
    const { proposal } = state;
    function vote(kind: string, game: typeof catalogue[number]) {
        submit({
            kind,
            id: match.id,
            revision: match.revision,
            game: game.id,
            version: game.version,
            proposal: proposal?.id
        });
        setChoosing(false);
    }
    if (proposal) {
        const game = options.find((option) => option.id === proposal.game && option.version === proposal.version);
        const current = proposal.matchId === match.id && proposal.revision === match.revision;
        return (
            <fieldset disabled={pending}>
                <legend>{game?.name} · {proposal.votes} of {table.count}</legend>
                {game && current
                    ? (
                        <>
                            {!('counts' in game) && <p>Hosted by a player. Play with someone you trust.</p>}
                            {proposal.agreed
                                ? <p>Waiting for votes</p>
                                : <button onClick={() => vote('agree', game)}>Play {game.name}</button>}
                        </>
                    )
                    : <p>Outdated choice</p>}
                <button onClick={() => submit({ kind: 'decline', proposal: proposal.id })}>Decline game</button>
            </fieldset>
        );
    }
    if (!choosing) {
        return <button onClick={() => setChoosing(true)}>Choose another game</button>;
    }
    return (
        <fieldset disabled={pending}>
            <legend>Next game for {table.count}</legend>
            {options.map((game) => (
                <button key={game.id} onClick={() => vote('suggest', game)}>Suggest {game.name}</button>
            ))}
            <button onClick={() => setChoosing(false)}>Cancel</button>
        </fieldset>
    );
}
