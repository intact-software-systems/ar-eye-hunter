import { useEffect, useState } from 'react';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { sendToDisplay } from './request-display.ts';

function usePairing(lobbyId: string) {
    const [busy, setBusy] = useState(false);
    const [message, report] = useState('');
    const [code, setCode] = useState('');
    const [lifetime] = useState(() => new AbortController());
    useEffect(() => () => lifetime.abort(), [lifetime]);

    async function submit(kind: 'pair' | 'revoke') {
        setBusy(true);
        report('');
        try {
            const response = await sendToDisplay(lobbyId, kind === 'pair' ? { kind, code } : { kind }, lifetime.signal);
            if (isApiJsonObject(response) && response.ok === true) {
                setCode('');
                report(kind === 'pair' ? 'TV connected' : 'TV disconnected');
            }
            else {
                report(kind === 'pair' ? 'Check the code or request a new one on the TV.' : 'Could not disconnect TV.');
            }
        }
        catch {
            report('Check your connection and try again.');
        }
        finally {
            setBusy(false);
        }
    }

    return { busy, message, code, setCode, submit };
}

export function PairTelevision({ lobbyId }: { readonly lobbyId: string; }) {
    const { busy, message, code, setCode, submit } = usePairing(lobbyId);
    return (
        <details>
            <summary>Pair TV</summary>
            <p>Choose Show on TV on the other screen. Only connect a screen you can see.</p>
            <label>
                TV code
                <input
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                />
            </label>
            <button disabled={busy || !/^\d{6}$/.test(code)} onClick={() => submit('pair')}>Connect TV</button>
            <button disabled={busy} onClick={() => submit('revoke')}>Disconnect TV</button>
            {message && <p role="status">{message}</p>}
        </details>
    );
}
