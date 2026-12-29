import { useState, type SubmitEvent } from 'react';

import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { InstallTable } from '../install/install-table.tsx';
import {
    enterGameNight,
    hostGameNight
} from './event.ts';
import { gameNightFailure } from './game-night-failure.ts';
import { gameNightNavigation } from './game-night-navigation.ts';
import type { WelcomeProps } from './lobby.tsx';
import type { GameNightChoices } from './pending-creation.ts';
import {
    isNightGame,
    nightGames,
    nightTitle,
    timedGame,
    turnSeconds
} from './round.ts';
import { courtGames, isCourtGame, matchedNight } from './table-layout.ts';
import { tableRollout } from './table-rollout.ts';
import { movedMessage } from './transfer/moved-guest.ts';
import { ReceiveTransfer } from './transfer/receive-transfer.tsx';

interface AdmissionForm {
    readonly busy: boolean;
    readonly error: string;
    setBusy(value: boolean): void;
    submit(event: SubmitEvent<HTMLFormElement>): Promise<void>;
}

function readHostChoices(form: FormData, displayName: string): GameNightChoices | string {
    const match = gameNightNavigation.match;
    const game = match ? matchedNight.game : form.get('game');
    if (!isNightGame(game)) {
        return 'Choose an available game.';
    }
    const timed = match ? matchedNight.timed : game === timedGame && form.has('timed');
    const second = String(form.get('secondGame') ?? '');
    const secondGame = second && second !== game ? second : undefined;
    if (
        secondGame !== undefined && (match || !form.has('twoTables') || form.has('computer') ||
            !tableRollout.hostCourtGames || !tableRollout.hostExtraGames || !isCourtGame(game) ||
            !isCourtGame(secondGame))
    ) {
        return 'Choose supported games for two human tables.';
    }
    if (!isRoomGuestDisplayName(nightTitle(game, displayName, { timed, secondGame }))) {
        return 'Please shorten your display name to fit the game title.';
    }
    const layout = match
        ? matchedNight.layout
        : form.has('computer')
        ? 'mixed'
        : form.has('twoTables')
        ? 'double'
        : 'single';
    return { match, game, secondGame, displayName, layout, timed };
}

function useAdmission({ entry, signal, entered }: WelcomeProps<'host' | 'join'>): AdmissionForm {
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    async function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) {
            return;
        }
        const form = new FormData(event.currentTarget);
        const displayName = String(form.get('name')).trim();
        if (!isRoomGuestDisplayName(displayName)) {
            setError('Enter a display name of up to 64 characters.');
            return;
        }
        const choices = entry.kind === 'host' ? readHostChoices(form, displayName) : entry;
        if (typeof choices === 'string') {
            setError(choices);
            return;
        }
        setBusy(true);
        const admission = 'invitation' in choices
            ? enterGameNight({ ...choices.invitation, displayName }, signal)
            : hostGameNight(choices, signal);
        const next = await admission.catch((error) => gameNightFailure(toError(error)));
        if (signal.aborted) {
            return;
        }
        setBusy(false);
        if (next.kind === 'reconnect' && !gameNightNavigation.active) {
            setError(next.message);
            return;
        }
        if (next.kind === 'join') {
            setError('Could not join. Check your display name and try again.');
        }
        entered(next);
    }

    return { error, busy, setBusy, submit };
}

export function Welcome(props: WelcomeProps<'host' | 'join'>) {
    const { entry } = props;
    const { error, busy, setBusy, submit } = useAdmission(props);
    return (
        <>
            <h1>{entry.kind === 'host' ? 'Host Game Night' : 'Join Game Night'}</h1>
            <p>
                {entry.kind === 'host'
                    ? gameNightNavigation.match
                        ? 'Checkers on two tables. Create your lobby to invite the other party.'
                        : 'Invite up to five friends to a private lobby.'
                    : (
                        <>
                            Join the {nightGames[entry.game]}
                            {entry.secondGame && ' + ' + nightGames[entry.secondGame]} evening started by{' '}
                            <bdi>{entry.host}</bdi>.
                            {entry.timed && ' Each turn lasts ' + turnSeconds + ' seconds, even if you disconnect.'}
                        </>
                    )}
            </p>
            {entry.kind === 'join' && (
                <>
                    {entry.admission === 'full' && <p role="alert">This Game Night is full.</p>}
                    {entry.admission === 'moved' && <p role="status">{movedMessage}</p>}
                    {entry.admission === 'open' && (
                        <p>Already joined elsewhere? Use your transfer code below to avoid taking another seat.</p>
                    )}
                    <InstallTable />
                </>
            )}
            {(entry.kind === 'host' || entry.admission === 'open') && (
                <form onSubmit={submit}>
                    <AdmissionFields entry={entry} busy={busy} />
                    {error && <p role="alert">{error}</p>}
                    <button className="primary" disabled={busy}>{entry.kind === 'host' ? 'Create' : 'Join'}</button>
                </form>
            )}
            {entry.kind === 'join' && (
                <ReceiveTransfer
                    entry={entry}
                    signal={props.signal}
                    entered={props.entered}
                    busy={busy}
                    setBusy={setBusy}
                />
            )}
        </>
    );
}

const hostGames = Object.entries(nightGames).filter(([id]) =>
    tableRollout.hostExtraGames || id === 'checkers' || id === 'battleship'
);

interface AdmissionFieldsProps {
    readonly entry: WelcomeProps<'host' | 'join'>['entry'];
    readonly busy: boolean;
}

function AdmissionFields({ entry, busy }: AdmissionFieldsProps) {
    const chooseFormat = entry.kind === 'host' && !gameNightNavigation.match;
    const [twoTables, setTwoTables] = useState(false);
    const [first, setFirst] = useState(hostGames[0][0]);
    const [second, setSecond] = useState('');
    const chooseSecond = twoTables && tableRollout.hostCourtGames && tableRollout.hostExtraGames && isCourtGame(first);
    return (
        <>
            {chooseFormat && (
                <label>
                    Game<select
                        name="game"
                        disabled={busy}
                        onChange={(event) => {
                            setFirst(event.target.value);
                            setSecond('');
                        }}
                    >
                        {hostGames.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </select>
                </label>
            )}
            {tableRollout.hostTimedGames && first === timedGame && (
                <label className="night-size">
                    <input type="checkbox" name="timed" disabled={busy} />
                    {turnSeconds} seconds per turn
                </label>
            )}
            <label>
                Display name<input
                    autoFocus={entry.kind === 'join'}
                    name="name"
                    required
                    maxLength={64}
                    autoComplete="nickname"
                    disabled={busy}
                />
            </label>
            {chooseFormat && (
                <label className="night-size">
                    <input
                        type="checkbox"
                        name="twoTables"
                        disabled={busy}
                        checked={twoTables}
                        onChange={(event) => setTwoTables(event.target.checked)}
                    />
                    Two tables · up to four playing at once
                </label>
            )}
            {chooseSecond && (
                <label>
                    Game at Table 2
                    <select
                        name="secondGame"
                        value={second}
                        disabled={busy}
                        onChange={(event) => setSecond(event.target.value)}
                    >
                        <option value="">Same as Table 1</option>
                        {courtGames.filter((id) => id !== first).map((id) => (
                            <option key={id} value={id}>{nightGames[id]}</option>
                        ))}
                    </select>
                </label>
            )}
            {tableRollout.hostMixedTables && twoTables && !second && (
                <>
                    <label className="night-size">
                        <input type="checkbox" name="computer" disabled={busy} />
                        Computer at Table 2
                    </label>
                    <p>Table 1 fills first. With a computer at Table 2, a third player can choose a solo game.</p>
                </>
            )}
        </>
    );
}
