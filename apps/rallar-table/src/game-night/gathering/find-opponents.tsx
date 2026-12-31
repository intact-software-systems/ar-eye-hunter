import { useEffect, useState } from 'react';

import { EventMatchmakingPanel } from '@shared-react/matchmaking-panel.tsx';
import { EventMatchmaking } from '@shared-web/browser/matchmaking/event-matchmaking.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { gameNightNavigation } from '../game-night-navigation.ts';
import { nightGames } from '../round.ts';
import { isMatchedGame, matchedNight } from '../table-layout.ts';
import { tableRollout } from '../table-rollout.ts';

interface FindOpponentsProps {
    readonly source: GroupRef;
    openNight(): void;
}

export function FindOpponents({ source, openNight }: FindOpponentsProps) {
    const [owner] = useState(() => new EventMatchmaking(rallar, source));
    const [selection, setSelection] = useState('checkers');
    const [search, setSearch] = useState(() => owner.getState());
    useEffect(() => owner.onChange(setSearch), [owner]);
    const active = search.view?.activity;
    const game = isMatchedGame(active) ? active : selection;
    const games = matchedNight.games.filter((id) => tableRollout.hostExtraGames || id === 'checkers' || id === active);
    return (
        <div>
            <label>
                Match game<select
                    value={game}
                    disabled={search.view?.status !== 'idle' || search.busy || search.retryPending}
                    onChange={(event) => setSelection(event.target.value)}
                >
                    {games.map((id) => <option key={id} value={id}>{nightGames[id]}</option>)}
                </select>
            </label>
            <p>Two tables · Play someone from the other party.</p>
            <EventMatchmakingPanel
                owner={owner}
                activity={game}
                hostLabel="Host matched Game Night"
                onHost={({ activity, searchId, expiresAtEpochMs }) => {
                    if (searchId && expiresAtEpochMs !== null && isMatchedGame(activity)) {
                        gameNightNavigation.hostFromParty({ activity, match: { source, searchId, expiresAtEpochMs } });
                        openNight();
                    }
                }}
            />
        </div>
    );
}
