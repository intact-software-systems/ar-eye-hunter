import { useEffect, useState } from 'react';

import {
    alpinePack,
    readAlpinePackStatus,
    subscribeAlpinePack,
    writeAlpinePack,
    type AlpinePackStatus
} from '../../scene/landscape/meadow/alpine-pack.ts';

function useAlpinePackStatus() {
    const [status, setStatus] = useState<AlpinePackStatus>();
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    useEffect(() => {
        let revision = 0;
        async function refresh() {
            const current = ++revision;
            const saved = await readAlpinePackStatus();
            if (revision === current) {
                setStatus(saved);
            }
        }
        void refresh();
        const stop = subscribeAlpinePack(refresh);
        return () => {
            revision++;
            stop();
        };
    }, []);

    async function change(action: 'remove' | 'download') {
        setBusy(true);
        setNotice('');
        const result = await writeAlpinePack(action);
        if (result.right !== undefined) {
            setStatus(result.right ? 'installed' : 'empty');
        }
        setNotice(result.left ?? '');
        setBusy(false);
    }
    return { status, busy, notice, change };
}

export function SceneryPack() {
    const { status, busy, notice, change } = useAlpinePackStatus();
    if (!alpinePack) {
        return null;
    }
    const saved = status === 'installed' ? 'Saved offline.' : '';
    return (
        <fieldset className="touch-settings" disabled={busy || !status}>
            <legend>Alpine Flowers · {alpinePack.bytes} bytes</legend>
            <small>Optional scenery for Grasslands and spring meadows.</small>
            {status === 'unusable' && (
                <small>Saved flowers need a new download. You can also remove them offline.</small>
            )}
            {status !== 'installed' && (
                <button type="button" onClick={() => change('download')}>Download Alpine Flowers</button>
            )}
            {(status === 'installed' || status === 'unusable') && (
                <button
                    type="button"
                    onClick={() => change('remove')}
                >
                    Remove Alpine Flowers
                </button>
            )}
            <small role="status">{busy ? 'Working…' : notice || saved}</small>
        </fieldset>
    );
}
