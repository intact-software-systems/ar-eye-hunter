import { useEffect, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { tryRunInIntervals } from '@shared/resilience/try-with-policy.ts';

/** The page is calibrated on the server that decides, so it adds no offset between servers. */
export function compareServerTime(deadline: number): ReturnType<typeof rallar.compareDeadline> {
    return rallar.compareDeadline(deadline, { maxAuthorityOffsetMs: 0 });
}

/** Whether the server's clock has surely reached this time. False for null, and while the page cannot tell. */
export function useServerTimePassed(deadline: number | null): boolean {
    const [passed, setPassed] = useState<number | null>(null);
    useEffect(() => {
        if (deadline === null) {
            return;
        }
        const waiting = new AbortController();
        const handler = () => {
            if (compareServerTime(deadline) === 'at-or-after') {
                setPassed(deadline);
                waiting.abort();
            }
        };
        void tryRunInIntervals({
            handler,
            signal: waiting.signal,
            intervalMsecs: 50,
            retryIntervalMsecs: 0,
            maxAttempts: 1
        }).catch(() => {
            // The wait ended, because the time has passed or the page no longer asks for it.
        });
        return () => waiting.abort();
    }, [deadline]);
    return deadline !== null && passed === deadline;
}
