import { useEffect, useEffectEvent } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';

/** Runs `ended` when the page's sign-in ends. A guest's ends with their private table. */
export function useSessionEnd(ended: () => void) {
    const end = useEffectEvent(ended);
    useEffect(() =>
        rallar.auth.onChange(({ authenticated }) => {
            if (!authenticated) {
                end();
            }
        }, { emitCurrent: false }), []);
}
