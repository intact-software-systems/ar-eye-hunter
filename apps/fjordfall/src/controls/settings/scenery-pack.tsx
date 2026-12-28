import { useEffect, useState } from 'react';

import {
    alpinePack,
    readAlpinePackStatus,
    subscribeAlpinePack,
    writeAlpinePack,
    type AlpinePackStatus
} from '../../scene/landscape/meadow/alpine-pack.ts';

const offlineMessages = {
    empty: 'Not saved offline.',
    installed: 'Saved offline.',
    unverified: 'Could not verify saved flowers. You can still remove them offline.',
    unusable: 'Saved flowers need a new download. You can also remove them offline.',
    unavailable: 'Could not check offline storage.'
};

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
        window.addEventListener('focus', refresh);
        const stop = subscribeAlpinePack(refresh);
        return () => {
            revision++;
            window.removeEventListener('focus', refresh);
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
        else {
            setStatus(await readAlpinePackStatus());
        }
        setNotice(result.left ?? '');
        setBusy(false);
    }
    return { status, busy, notice, change };
}

export function SceneryPack({ section }: { readonly section: React.RefObject<HTMLFieldSetElement | null>; }) {
    const { status, busy, notice, change } = useAlpinePackStatus();
    if (!alpinePack) {
        return null;
    }
    const offline = status ? offlineMessages[status] : 'Checking offline storage…';
    return (
        <fieldset ref={section} tabIndex={-1} disabled={busy || !status}>
            <legend>Alpine Flowers · {(alpinePack.bytes / 1000).toFixed(1)} kB</legend>
            <small>Optional scenery for Grasslands and spring meadows.</small>
            <small role="status">{busy ? 'Working…' : offline}</small>
            {notice && <small role="alert">{notice}</small>}
            {status !== 'installed' && (
                <button type="button" onClick={() => change('download')}>Download Alpine Flowers</button>
            )}
            {(status === 'installed' || status === 'unusable' || status === 'unverified') && (
                <button
                    type="button"
                    onClick={() => change('remove')}
                >
                    Remove Alpine Flowers
                </button>
            )}
        </fieldset>
    );
}
