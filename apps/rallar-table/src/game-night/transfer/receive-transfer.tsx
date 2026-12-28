import { useState, type SubmitEvent } from 'react';

import { isDefinitiveApiMutationFailure } from '@shared-web/browser/api/is-definitive-api-mutation-failure.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { isGuestTransferCode } from '@shared/api/room-guests/guest-transfer-code.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { connectGameNight } from '../event.ts';
import { saveAdmission } from '../game-night-admission.ts';
import { gameNightFailure } from '../game-night-failure.ts';
import type { WelcomeProps } from '../lobby.tsx';
import { tableRollout } from '../table-rollout.ts';

interface ReceiveTransferProps extends WelcomeProps<'join' | 'transfer'> {
    readonly busy: boolean;
    setBusy(value: boolean): void;
}

function useReceiveTransfer({ entry, signal, entered, busy, setBusy }: ReceiveTransferProps) {
    const [error, setError] = useState('');
    async function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) {
            return;
        }
        const code = String(new FormData(event.currentTarget).get('transfer')).trim().toUpperCase();
        if (!isGuestTransferCode(code)) {
            setError('Enter the 12-character transfer code from your other device.');
            return;
        }
        setBusy(true);
        setError('');
        try {
            const next = await redeemPlace(entry, code, signal);
            if (!signal.aborted) {
                entered(next);
            }
        }
        catch (failure) {
            if (!signal.aborted) {
                setError(
                    isDefinitiveApiMutationFailure(toError(failure))
                        ? 'Transfer unavailable. Check your code or return to the other device.'
                        : 'Could not confirm the transfer. Try again with the same code on this device.'
                );
            }
        }
        finally {
            if (!signal.aborted) {
                setBusy(false);
            }
        }
    }
    return { error, submit };
}

async function redeemPlace(entry: ReceiveTransferProps['entry'], code: string, signal: AbortSignal) {
    const invitation = entry.kind === 'join' ? entry.invitation : { lobby: entry.lobby, invitationSecret: null };
    const transfer = new GuestEventTransfer(invitation.lobby);
    await transfer.redeem(code, signal);
    // The SDK saves the grant. Lobby membership supplies the original name after connection.
    const admission = { visit: { ...invitation, displayName: 'Guest' } };
    await saveAdmission(admission, signal);
    return connectGameNight(admission, signal).catch((failure) => gameNightFailure(toError(failure)));
}

export function ReceiveTransfer(props: ReceiveTransferProps) {
    const { busy } = props;
    const { error, submit } = useReceiveTransfer(props);
    return (
        <form onSubmit={submit}>
            <h2>Move your place here</h2>
            <p>
                {tableRollout.issueTransferCodes
                    ? 'Choose Get transfer code on your other device. Your place and any time remaining move with you.'
                    : 'New transfer codes are paused. You can still enter an existing code.'}
            </p>
            <label>
                Transfer code
                <input
                    name="transfer"
                    required
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    disabled={busy}
                />
            </label>
            {error && <p role="alert">{error}</p>}
            <button disabled={busy}>Transfer my place</button>
        </form>
    );
}
