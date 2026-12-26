import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { useState, type SubmitEvent } from 'react';

import type { GameNightInvitation } from '../../read-invitation.ts';
import { createParty, openParty, type PartyRoom } from './party-room.ts';

interface PartyEntryProps {
    readonly invitation: GameNightInvitation | null;
    readonly signal: AbortSignal;
    show(room: PartyRoom): void;
}

export function PartyEntry({ invitation, signal, show }: PartyEntryProps) {
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const hosting = !invitation;
    async function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) {
            return;
        }
        const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
        if (hosting && !isRoomGuestDisplayName(name)) {
            setError('Choose a party name of up to 64 characters.');
            return;
        }
        setBusy(true);
        setError('');
        try {
            const ref = invitation?.lobby ?? await createParty(name, signal);
            show(await openParty(ref, invitation, signal));
        }
        catch (error) {
            if (!signal.aborted) {
                setError(toError(error).message);
            }
        }
        finally {
            if (!signal.aborted) {
                setBusy(false);
            }
        }
    }

    return (
        <form onSubmit={submit}>
            {error && <p role="alert">{error}</p>}
            <h1>{hosting ? 'Host party' : 'Join party'}</h1>
            {hosting && (
                <label>
                    Party name<input required name="name" maxLength={64} />
                </label>
            )}
            <button className="primary" disabled={busy}>
                {hosting ? 'Create party' : 'Join party'}
            </button>
        </form>
    );
}
