import { rallar } from '@shared-web/browser/rallar.ts';
import { tryRunInIntervals } from '@shared/resilience/try-with-policy.ts';
import { useEffect, useState } from 'react';

interface WindowTimes {
    readonly opens: number;
    readonly closes: number;
}

export function useRoundTimer(round: WindowTimes, closed: boolean) {
    const [timer, setTimer] = useState<string | number>('Checking time');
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

function readTimer(round: WindowTimes) {
    if (!rallar.isConnected()) {
        return 'Connecting';
    }
    const authority = { maxAuthorityOffsetMs: 0 };
    const close = rallar.compareDeadline(round.closes, authority);
    if (close === 'at-or-after') {
        return 'Time up';
    }
    if (close !== 'before' || rallar.compareDeadline(round.opens, authority) !== 'at-or-after') {
        return 'Checking time';
    }
    const now = rallar.advanced.middleware().serverTime.readWindow().right;
    return now && now.latestEpochMs < round.closes
        ? Math.ceil((round.closes - now.latestEpochMs) / 1000)
        : 'Checking time';
}
