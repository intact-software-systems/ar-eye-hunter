import { useEffect, useState } from 'react';

import { EventMatchmakingPanel } from '@shared-react/matchmaking-panel.tsx';
import { EventMatchmaking } from '@shared-web/browser/matchmaking/event-matchmaking.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { isEventGame, nightGames } from '../../../public-description.ts';
import { gameNightNavigation } from '../game-night-navigation.ts';
import { matchedNight } from '../table-layout.ts';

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
    const game = isEventGame(active) ? active : selection;
    return (
        <div>
            <label>
                Match game<select
                    value={game}
                    disabled={search.view?.status !== 'idle' || search.busy || search.retryPending}
                    onChange={(event) => setSelection(event.target.value)}
                >
                    {matchedNight.games.map((id) => <option key={id} value={id}>{nightGames[id]}</option>)}
                </select>
            </label>
            <p>Two tables · Play someone from the other party.</p>
            <EventMatchmakingPanel
                owner={owner}
                activity={game}
                hostLabel="Host matched Game Night"
                onHost={({ activity, searchId, expiresAtEpochMs }) => {
                    if (searchId && expiresAtEpochMs !== null && isEventGame(activity)) {
                        gameNightNavigation.hostFromParty({ activity, match: { source, searchId, expiresAtEpochMs } });
                        openNight();
                    }
                }}
            />
        </div>
    );
}
