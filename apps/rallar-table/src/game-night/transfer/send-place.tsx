import { useEffect, useState } from 'react';

import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { toTransferLink } from '../../read-invitation.ts';
import { tableRollout } from '../table-rollout.ts';

interface SendPlaceProps {
    readonly lobby: GroupRef;
    readonly disabled: boolean;
}

function useTransferCode(lobby: GroupRef) {
    const [lifetime] = useState(() => new AbortController());
    const [code, setCode] = useState('');
    const [status, setStatus] = useState<'idle' | 'pending' | 'cancelled' | 'failed'>('idle');
    useEffect(() => () => lifetime.abort(), [lifetime]);

    async function change(action: 'issue' | 'cancel') {
        setStatus('pending');
        setCode('');
        const transfer = new GuestEventTransfer(lobby);
        try {
            if (action === 'issue') {
                const issued = await transfer.issue(lifetime.signal);
                lifetime.signal.throwIfAborted();
                setCode(issued);
                setStatus('idle');
            }
            else {
                await transfer.cancel(lifetime.signal);
                lifetime.signal.throwIfAborted();
                setStatus('cancelled');
            }
        }
        catch {
            if (!lifetime.signal.aborted) {
                setStatus('failed');
            }
        }
    }

    return { code, status, change };
}

export function SendPlace({ lobby, disabled }: SendPlaceProps) {
    const { code, status, change } = useTransferCode(lobby);
    const busy = disabled || status === 'pending';
    return (
        <section aria-label="Move to another device">
            <h2>Move to another device</h2>
            <p>
                {tableRollout.issueTransferCodes
                    ? 'Get a code, then open the transfer link on your other device and enter it. The seat timer keeps running.'
                    : 'New transfer codes are paused. You can still cancel an existing code.'}
            </p>
            {code && (
                <>
                    <label>
                        Transfer link<input
                            readOnly
                            value={toTransferLink(lobby)}
                            onFocus={(event) => event.target.select()}
                        />
                    </label>
                    <label>
                        Transfer code<input readOnly value={code} onFocus={(event) => event.target.select()} />
                    </label>
                    <p>Keep this code private. Anyone with it and the link can take your place.</p>
                </>
            )}
            <div className="night-actions">
                {tableRollout.issueTransferCodes && (
                    <button disabled={busy} onClick={() => change('issue')}>
                        {code ? 'Replace code' : 'Get transfer code'}
                    </button>
                )}
                <button disabled={busy} onClick={() => change('cancel')}>Cancel transfer</button>
            </div>
            {status === 'pending' && <p role="status">Updating transfer…</p>}
            {status === 'cancelled' && <p role="status">Transfer cancelled.</p>}
            {status === 'failed' && <p role="alert">Could not confirm the transfer. Retry the same action.</p>}
        </section>
    );
}
