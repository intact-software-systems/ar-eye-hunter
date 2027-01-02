import { useCallback, useEffect, useState } from 'react';

import type { GuestLobbyConnection } from '@shared-web/browser/rooms/connection/guest-lobby-connection.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { requestTable } from '../../party/request-table.ts';
import { Broadcast } from '../round-table.tsx';
import { activityNames, nightGames, type NightGame } from '../round.ts';
import { isCourtGame } from '../table-layout.ts';
import type { EveningStandings, Standing } from './standings.ts';
import './scoreboard.css';

interface TvViewProps {
    readonly view: RoomEvent.View;
    readonly event: RallarRoomEvent;
    readonly link: GuestLobbyConnection.State;
    readonly game: NightGame;
    exit(): void;
}

export function TvView({ view, game, event, link, exit }: TvViewProps) {
    const [results, setResults] = useState(0);
    const finished = useCallback(() => setResults((count) => count + 1), []);
    return (
        <section className="television" aria-label="TV view">
            <div className="night-actions">
                <h1>{view.courts[0]?.activity ? 'Game Night' : nightGames[game]}</h1>
                <button onClick={exit}>Exit TV view</button>
            </div>
            <div className="television-tables">
                {view.courts.map(({ groupId, occurrence, capacity, availableSeats, activity }, index) => (
                    <section key={groupId + ':' + occurrence} aria-label={'Table ' + (index + 1)}>
                        <h2>
                            Table {index + 1}
                            {(isCourtGame(activity) || activity === 'hearts') && ' · ' + activityNames[activity]}
                            {capacity === 1 && ' · Computer'}
                        </h2>
                        {activity === 'hearts' ? <p>Private game in Cards</p> : availableSeats === capacity
                            ? <p>Waiting for players</p>
                            : (
                                <Broadcast
                                    game={isCourtGame(activity) ? activity : game}
                                    lobbyId={view.lobby.groupId}
                                    groupId={groupId}
                                    occurrence={occurrence}
                                    event={event}
                                    link={link}
                                    finished={finished}
                                />
                            )}
                    </section>
                ))}
            </div>
            <Scoreboard view={view} results={results} />
        </section>
    );
}

interface ScoreboardProps {
    readonly view: RoomEvent.View;
    readonly results?: number;
}

export function Scoreboard({ view, results }: ScoreboardProps) {
    const [scores, setScores] = useState<EveningStandings>();
    const [failed, setFailed] = useState(false);
    const [attempt, retry] = useState(0);
    const lobbyId = view.lobby.groupId;
    useEffect(() => {
        const lifetime = new AbortController();
        const { signal } = lifetime;
        setFailed(false);
        void requestTable<EveningStandings>('/table-round', { kind: 'standings', lobbyId }, signal).then((response) => {
            if (!signal.aborted) {
                setScores(response);
            }
        }).catch(() => {
            if (!signal.aborted) {
                setFailed(true);
            }
        });
        return () => lifetime.abort();
    }, [lobbyId, view.revision, attempt, results]);
    return (
        <section className="evening-scores" aria-label="Evening standings">
            <h2>Evening standings</h2>
            <p>Completed games only. Standings reset when the referee restarts.</p>
            {failed && <p role="alert">Could not refresh standings. Results may be out of date.</p>}
            {scores && <ScoreTables scores={scores} />}
            <button onClick={() => retry(attempt + 1)}>Refresh standings</button>
        </section>
    );
}

export function ScoreTables({ scores }: { readonly scores: EveningStandings; }) {
    return (
        <div className="score-tables">
            <Scores caption="Human games" rows={scores.people} />
            <Scores caption="Computer games" rows={scores.computer} />
        </div>
    );
}

function Scores({ caption, rows }: { readonly caption: string; readonly rows: readonly Standing[]; }) {
    return (
        <table>
            <caption>{caption}</caption>
            <thead>
                <tr>
                    <th>Player</th>
                    <th>Wins</th>
                    <th>Draws</th>
                    <th>Losses</th>
                </tr>
            </thead>
            <tbody>
                {rows.map((row) => (
                    <tr key={row.player}>
                        <th scope="row">{row.player}</th>
                        <td>{row.wins}</td>
                        <td>{row.draws}</td>
                        <td>{row.losses}</td>
                    </tr>
                ))}
                {!rows.length && (
                    <tr>
                        <td colSpan={4}>No results yet</td>
                    </tr>
                )}
            </tbody>
        </table>
    );
}
