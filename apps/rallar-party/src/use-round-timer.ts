import { useEffect, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { tryRunInIntervals } from '@shared/resilience/try-with-policy.ts';

interface WindowTimes {
    readonly opens: number;
    readonly closes: number;
}

// Only an open round returns a number. Countdown digits are display text like other waiting states.
type RoundTimer = number | `${number}` | 'Checking time' | 'Connecting' | 'Time up';

export function useRoundTimer(round: WindowTimes, closed: boolean) {
    const [timer, setTimer] = useState<RoundTimer>('Checking time');
    useEffect(() => {
        if (closed) {
            return;
        }
        const controller = new AbortController();
        const handler = () => setTimer(readTimer(round));
        void tryRunInIntervals({
            handler,
            signal: controller.signal,
            intervalMsecs: 250,
            retryIntervalMsecs: 0,
            maxAttempts: 1
        })
            .catch(() => {
                if (!controller.signal.aborted) {
                    setTimer('Checking time');
                }
            });
        return () => controller.abort();
    }, [round.opens, round.closes, closed]);
    return timer;
}

function readTimer(round: WindowTimes): RoundTimer {
    if (!rallar.isConnected()) {
        return 'Connecting';
    }
    const authority = { maxAuthorityOffsetMs: 0 };
    const close = rallar.compareDeadline(round.closes, authority);
    if (close === 'at-or-after') {
        return 'Time up';
    }
    const now = rallar.advanced.middleware().serverTime.readWindow().right;
    if (close !== 'before' || !now || now.latestEpochMs >= round.closes) {
        return 'Checking time';
    }
    if (now.latestEpochMs < round.opens) {
        return `${Math.ceil((round.opens - now.latestEpochMs) / 1000)}`;
    }
    return rallar.compareDeadline(round.opens, authority) === 'at-or-after'
        ? Math.ceil((round.closes - now.latestEpochMs) / 1000)
        : 'Checking time';
}
