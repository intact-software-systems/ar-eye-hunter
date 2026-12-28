import { useEffect, useEffectEvent, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

// Both clocks display server time. Only the event or the referee can end a turn or offer.
export function useCountdown(deadline: number, onElapsed?: () => void) {
    const elapsed = useEffectEvent(() => onElapsed?.());
    const [now, setNow] = useState(() => rallar.deadlineAfter(0));
    useEffect(() => {
        const stop = startRepeating({
            timers: createDefaultTimers(),
            firstRun: 'after-interval',
            intervalMs: 1000,
            run: tick
        });
        function tick() {
            const time = rallar.deadlineAfter(0);
            setNow(time);
            if (time !== undefined && time >= deadline) {
                stop();
                elapsed();
            }
        }
        tick();
        return stop;
    }, [deadline]);
    return now === undefined ? undefined : Math.max(0, Math.ceil((deadline - now) / 1000));
}
