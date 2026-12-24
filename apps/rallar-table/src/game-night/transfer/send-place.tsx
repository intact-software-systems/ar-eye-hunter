import { useEffect, useState } from 'react';

import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { tableRollout } from '../table-rollout.ts';

interface SendPlaceProps {
    readonly lobby: GroupRef;
    readonly disabled: boolean;
}

export function SendPlace({ lobby, disabled }: SendPlaceProps) {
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
                setCode(await transfer.issue(lifetime.signal));
                setStatus('idle');
            }
            else {
                await transfer.cancel(lifetime.signal);
                setStatus('cancelled');
            }
        }
        catch {
            if (!lifetime.signal.aborted) {
                setStatus('failed');
            }
        }
    }

    const busy = disabled || status === 'pending';
    return (
        <section aria-label="Move to another device">
            <h2>Move to another device</h2>
            <p>
                {tableRollout.issueTransferCodes
                    ? 'Open the same invitation on your other device and enter the code before joining. The seat timer keeps running.'
                    : 'New transfer codes are paused. You can still cancel an existing code.'}
            </p>
            {code && (
                <>
                    <label>
                        Transfer code<input readOnly value={code} onFocus={(event) => event.target.select()} />
                    </label>
                    <p>Keep this code private. Anyone with it and the invitation can take your place.</p>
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
