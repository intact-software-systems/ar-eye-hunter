import { useState } from 'react';

import { exchangeTableMessage } from '../../party/request-table.ts';
import { leaveDisplay } from './use-display.ts';

export function ExitStation({ stationKey, storageKey }: { readonly stationKey: string; readonly storageKey: string; }) {
    const [busy, setBusy] = useState(false);
    const [failed, report] = useState(false);
    async function exit() {
        if (!window.confirm('Disconnect this station? Players will need to replay any unfinished match.')) {
            return;
        }
        setBusy(true);
        try {
            const result = await exchangeTableMessage<{ ok: boolean; }>('/table-station', {
                kind: 'exit',
                key: stationKey
            });
            if (result.ok) {
                leaveDisplay(storageKey, '/');
                return;
            }
        }
        catch {
            // Keep the key until the referee confirms release or the host revokes it.
        }
        report(true);
        setBusy(false);
    }
    return (
        <>
            <button disabled={busy} onClick={exit}>Exit station</button>
            {failed && (
                <>
                    <p role="alert">
                        Could not confirm exit. Retry or ask the host to disconnect this station in Tournament Night.
                        Returning to the library may leave this tablet paired.
                    </p>
                    <button disabled={busy} onClick={() => location.replace('/')}>Return to library</button>
                </>
            )}
        </>
    );
}
