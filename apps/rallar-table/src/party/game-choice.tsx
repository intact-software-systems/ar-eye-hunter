import { useState, type ReactElement } from 'react';

import { catalogue, playerCounts } from '../catalogue.ts';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { isClassic, type FriendAuthority } from '../private/private-table-rules.ts';
import type { Match, TurnState } from '../table-match.ts';
import { supportsReferee } from './confirm-series.ts';
import { RefereeChoice, RefereeNotice } from './referee-choice.tsx';

interface ChoiceProps extends Pick<FriendMatchProps, 'connection' | 'table'> {
    readonly match: Pick<Match<TurnState<number>>, 'id' | 'revision'>;
}

export function GameChoice({ table, connection, match }: ChoiceProps) {
    const [choosing, setChoosing] = useState(false);
    const { state, offline, pending, submit } = connection;
    const options = catalogue.filter((game) => game.id !== table.game.id && playerCounts(game).includes(table.count));
    if (!options.length || !state || offline || state.paused) {
        return null;
    }
    const { proposal, serverClassics } = state;
    function vote(kind: 'suggest' | 'agree', game: typeof catalogue[number], serverClassic: boolean) {
        submit({
            kind: serverClassic ? kind + '-server' : kind,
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
        const serverClassic = proposal.authority === 'server' && isClassic(proposal.game);
        const supported = supportsReferee(proposal.game, proposal.authority) && (!serverClassic || serverClassics);
        const agree = () => game && vote('agree', game, serverClassic);
        return (
            <fieldset disabled={pending}>
                <legend>{game?.name} · {proposal.votes} of {table.count}</legend>
                {game && current && supported
                    ? (
                        <>
                            <RefereeNotice authority={proposal.authority} />
                            {proposal.agreed
                                ? <p>Waiting for votes</p>
                                : <button onClick={agree}>Play {game.name}</button>}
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
        <Suggestions
            options={options}
            count={table.count}
            pending={pending}
            serverClassics={serverClassics}
            suggest={(game, serverClassic) => vote('suggest', game, serverClassic)}
            cancel={() => setChoosing(false)}
        />
    );
}

interface SuggestionProps {
    readonly options: readonly (typeof catalogue[number])[];
    readonly count: number;
    readonly pending: boolean;
    readonly serverClassics: boolean;
    suggest(game: typeof catalogue[number], serverClassic: boolean): void;
    cancel(): void;
}

function Suggestions({ options, count, pending, serverClassics, suggest, cancel }: SuggestionProps) {
    const [authority, choose] = useState<FriendAuthority>('host');
    const classics: ReactElement[] = [];
    const serverOnly: ReactElement[] = [];
    for (const game of options) {
        const classic = isClassic(game.id);
        const serverClassic = classic && serverClassics && authority === 'server';
        const buttons = classic ? classics : serverOnly;
        buttons.push(<button key={game.id} onClick={() => suggest(game, serverClassic)}>Suggest {game.name}</button>);
    }
    return (
        <fieldset disabled={pending}>
            <legend>Next game for {count}</legend>
            {classics.length > 0 && (
                <fieldset>
                    <legend>Classic games</legend>
                    {serverClassics
                        ? <RefereeChoice label="Referee" authority={authority} choose={choose} />
                        : <p>Hosted by a player</p>}
                    {classics}
                </fieldset>
            )}
            {serverOnly.length > 0 && (
                <fieldset>
                    <legend>Server referee only</legend>
                    {serverOnly}
                </fieldset>
            )}
            <button onClick={cancel}>Cancel</button>
        </fieldset>
    );
}
