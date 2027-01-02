import { useState, type SubmitEvent } from 'react';

import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { isPrivateTableName } from '../../private/private-table-rules.ts';
import type { GameNightInvitation } from '../../read-invitation.ts';
import {
    createParty,
    openParty,
    type PartyRecovery,
    type PartyRoom
} from './party-room.ts';

interface PartyEntryProps {
    readonly invitation: GameNightInvitation | null;
    readonly signal: AbortSignal;
    show(room: PartyRoom): void;
}

function toNameProblem(name: string): string | undefined {
    if (!isRoomGuestDisplayName(name)) {
        return 'Choose a party name of up to 64 characters.';
    }
    if (isPrivateTableName(name)) {
        return 'That is the name of a game. Choose another party name.';
    }
}

export function PartyEntry({ invitation, signal, show }: PartyEntryProps) {
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [recovery, setRecovery] = useState<PartyRecovery>();

    async function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) {
            return;
        }
        setBusy(true);
        setError('');
        try {
            if (recovery?.kind === 'invalid') {
                await recovery.discard();
                signal.throwIfAborted();
                setRecovery(undefined);
                return;
            }
            const retry = recovery?.kind === 'pending' ? recovery : undefined;
            const name = retry?.displayName ?? String(new FormData(event.currentTarget).get('name') ?? '').trim();
            const invalidName = invitation ? undefined : toNameProblem(name);
            if (invalidName) {
                setError(invalidName);
                return;
            }
            const result = invitation
                ? await openParty(invitation.lobby, invitation, signal)
                : await createParty(name, signal, retry?.requestId);
            signal.throwIfAborted();
            if ('kind' in result) {
                setRecovery(result);
            }
            else {
                show(result);
            }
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
            <h1>{invitation ? 'Join party' : 'Host party'}</h1>
            {error && <p role="alert">{error}</p>}
            {invitation
                ? <button className="primary" disabled={busy}>Join party</button>
                : <HostParty recovery={recovery} busy={busy} />}
        </form>
    );
}

function HostParty({ recovery, busy }: { readonly recovery: PartyRecovery | undefined; readonly busy: boolean; }) {
    if (recovery?.kind === 'pending') {
        return (
            <>
                <p role="alert">
                    You may already have created <bdi>{recovery.displayName}</bdi>. Retry to open that party.
                </p>
                <button className="primary" disabled={busy}>Retry</button>
            </>
        );
    }
    if (recovery?.kind === 'invalid') {
        return (
            <>
                <p role="alert">
                    The saved party request is damaged. If you discard it, you may lose access to that party.
                </p>
                <button disabled={busy}>Discard request</button>
            </>
        );
    }
    return (
        <>
            {recovery && <p role="alert">{recovery.message}</p>}
            <label>
                Party name<input required name="name" maxLength={64} disabled={busy} />
            </label>
            <button className="primary" disabled={busy}>Create party</button>
        </>
    );
}
