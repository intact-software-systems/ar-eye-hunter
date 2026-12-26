import { useEffect, useState } from 'react';

import { requestTable } from '../../party/request-table.ts';

export function PairDisplay({ lobbyId }: { readonly lobbyId: string; }) {
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [message, report] = useState('');
    const [code, setCode] = useState('');
    const [lifetime] = useState(() => new AbortController());
    useEffect(() => () => lifetime.abort(), [lifetime]);

    async function submit(kind: 'pair' | 'revoke') {
        setBusy(true);
        report('');
        try {
            const command = kind === 'pair' ? { kind, lobbyId, code } : { kind, lobbyId };
            const result = await requestTable<{ ok: boolean; }>('/table-display', command, lifetime.signal);
            if (result.ok) {
                setCode('');
                report(kind === 'pair' ? 'TV connected' : 'TV disconnected');
            }
            else {
                report(kind === 'pair' ? 'Check the code on the TV or request a new one.' : 'Could not disconnect TV.');
            }
        }
        catch {
            report('Check the TV and your connection before trying again.');
        }
        finally {
            setBusy(false);
        }
    }

    return (
        <div>
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Pair TV</button>
            {open && (
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        void submit('pair');
                    }}
                >
                    <p>Choose Show on TV on the other screen. Only connect a display you can see.</p>
                    <label>
                        TV code
                        <input
                            inputMode="numeric"
                            autoComplete="off"
                            maxLength={6}
                            pattern="[0-9]{6}"
                            required
                            value={code}
                            onChange={(event) => setCode(event.target.value)}
                        />
                    </label>
                    <button disabled={busy}>Connect TV</button>
                    <button disabled={busy} type="button" onClick={() => submit('revoke')}>Disconnect TV</button>
                    {message && <p role="status">{message}</p>}
                </form>
            )}
        </div>
    );
}
