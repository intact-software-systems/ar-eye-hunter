import { useEffect, useState } from 'react';

import {
    alpinePack,
    readAlpinePack,
    subscribeAlpinePack,
    writeAlpinePack
} from '../scene/landscape/meadow/alpine-pack.ts';

export function SceneryPack() {
    const [installed, setInstalled] = useState<boolean>();
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    useEffect(() => {
        let revision = 0;
        async function refresh() {
            const current = ++revision;
            const saved = await readAlpinePack();
            if (revision === current) {
                setInstalled(Boolean(saved));
            }
        }
        void refresh();
        const stop = subscribeAlpinePack(refresh);
        return () => {
            revision++;
            stop();
        };
    }, []);

    if (!alpinePack) {
        return null;
    }
    async function change() {
        setBusy(true);
        setNotice('');
        const result = await writeAlpinePack(installed ? 'remove' : 'download');
        if (result.right !== undefined) {
            setInstalled(result.right);
        }
        setNotice(result.left ?? '');
        setBusy(false);
    }
    return (
        <fieldset className="touch-settings">
            <legend>Alpine Flowers · {alpinePack.bytes} bytes</legend>
            <small>Optional scenery for Grasslands and spring meadows.</small>
            <button type="button" disabled={busy || installed === undefined} onClick={change}>
                {installed ? 'Remove Alpine Flowers' : 'Download Alpine Flowers'}
            </button>
            <small role="status">{busy ? 'Working…' : notice || (installed ? 'Saved offline.' : '')}</small>
        </fieldset>
    );
}
