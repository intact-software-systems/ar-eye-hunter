import { useEffect, useState } from 'react';

import { newApiRequestHeaders } from '@shared-web/browser/api/send-api-http-request.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { requestDisplay } from './request-display.ts';

function usePairing(lobbyId: string) {
    const [busy, setBusy] = useState(false);
    const [message, report] = useState('');
    const [code, setCode] = useState('');
    const [lifetime] = useState(() => new AbortController());
    useEffect(() => () => lifetime.abort(), [lifetime]);

    async function submit(kind: 'pair' | 'revoke') {
        const session = rallar.session();
        if (!session || busy) {
            return report('Refresh the lobby and try again.');
        }
        setBusy(true);
        report('');
        try {
            const authorization = newApiRequestHeaders({ authSession: session }).get('authorization');
            const response = await requestDisplay({
                kind,
                lobbyId,
                authorization,
                principalId: session.clientId,
                sessionId: session.sessionId,
                ...(kind === 'pair' && { code })
            }, lifetime.signal);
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
