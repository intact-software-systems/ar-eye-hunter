import { useState } from 'react';

import { PairDisplay } from '../game-night/display/pair-display.tsx';
import { Bracket } from './bracket.tsx';
import { Competition } from './competition.tsx';
import type { CupState } from './cup.ts';
import { MatchCalls } from './match-calls.tsx';
import { Registration } from './registration.tsx';
import { ReuseRoster } from './reuse-roster.tsx';
import { entrantLimit, tournamentTitleLength } from './roster.ts';
import { ScreenControls } from './screen-controls.tsx';
import { useTournament, type TournamentActions } from './use-tournament.ts';
import './tournament.css';

interface TournamentNightProps {
    readonly game: CupState['game'];
    readonly lobbyId: string;
    readonly organizer: boolean;
    readonly name: string;
    readonly invitationSecret: string | null;
    back(): void;
}

export function TournamentNight({ game, lobbyId, organizer, name, back, invitationSecret }: TournamentNightProps) {
    const { view, busy, error, offline, submit } = useTournament(lobbyId);
    return (
        <section className="tournament" aria-label="Tournament Night">
            <button className="link back" onClick={back}>← Back to lobby</button>
            <h1>{view?.title ?? 'Tournament Night'}</h1>
            {offline && <p role="status">Connection lost · reconnecting</p>}
            {error && <p role="alert">{error}</p>}
            {view === undefined && !error && !offline && <p>Opening tournament…</p>}
            {view && <MatchCalls view={view} offline={offline} />}
            <fieldset disabled={busy || offline}>
                {view === null && (organizer
                    ? <CreateTournament submit={submit} />
                    : <p>Waiting for the host to open registration.</p>)}
                {view && organizer && (
                    <PairDisplay
                        lobbyId={lobbyId}
                        stationAssignments={view.cup?.assignments ?? []}
                    />
                )}
                {view && organizer && (
                    <ScreenControls
                        view={view}
                        submit={submit}
                        invitationSecret={invitationSecret}
                    />
                )}
                {view && <Competition game={game} view={view} organizer={organizer} submit={submit} />}
                {view && <Bracket view={view} organizer={organizer} submit={submit} />}
                {view && organizer && <ReuseRoster view={view} submit={submit} />}
                {view && !view.cup && <Registration view={view} organizer={organizer} name={name} submit={submit} />}
            </fieldset>
        </section>
    );
}

function CreateTournament({ submit }: Pick<TournamentActions, 'submit'>) {
    const [title, setTitle] = useState('Friday cup');
    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                void submit({ type: 'create', title: title.trim() });
            }}
        >
            <p>Gather up to {entrantLimit} players. Anyone can play without a phone.</p>
            <label>
                Tournament name
                <input
                    required
                    maxLength={tournamentTitleLength}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                />
            </label>
            <button className="primary" disabled={!title.trim()}>Open registration</button>
        </form>
    );
}
