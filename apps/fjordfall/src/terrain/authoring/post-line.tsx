import { useState } from 'react';

import type { Studio } from '../../world/studio.ts';
import { shuttle } from './shuttle.ts';

export function PostLine({ studio }: { readonly studio: Studio; }) {
    const [open, toggle] = useState(false);
    const [issue, warn] = useState('');
    function place(kind: 'Rail' | 'Cable') {
        const { world, terrainTool } = studio.snapshot();
        if (!terrainTool) {
            return;
        }
        const route = shuttle(world, terrainTool.center, kind);
        if (route.issue) {
            warn(route.issue);
        }
        else if (studio.commit(route.world)) {
            toggle(false);
            warn('');
        }
        else {
            warn(studio.snapshot().notice);
        }
    }
    return (
        <>
            <button onClick={() => toggle(!open)} aria-expanded={open}>Post line</button>
            {open && (
                <section aria-label="Post line">
                    <small>
                        Tap the map to put your drawing at the first stop. Allow 10 m towards −Z. Try X 0, Z 7 on flat
                        land. Choose Ride in Play.
                    </small>
                    <button onClick={() => place('Rail')}>Build railway</button>
                    <button onClick={() => place('Cable')}>Build cable car</button>
                    {issue && <small role="alert">{issue}</small>}
                </section>
            )}
        </>
    );
}
