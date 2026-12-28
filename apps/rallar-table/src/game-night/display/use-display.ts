import { useEffect, useRef, useState } from 'react';

import { Try } from '@shared/resilience/Either.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import { exchangeTableMessage } from '../../party/request-table.ts';
import type { CupCommand } from '../../tournament/cup.ts';
import type { StationView } from '../../tournament/station-view.ts';
import type { DisplayView } from './display-view.ts';

function displayKey(storageKey: string) {
    const existing = Try.compute(() => sessionStorage.getItem(storageKey)).right;
    if (existing) {
        return existing;
    }
    const key = crypto.randomUUID();
    Try.compute(() => sessionStorage.setItem(storageKey, key));
    return key;
}

function useScreenState(key: string) {
    const [view, update] = useState<DisplayView | StationView>();
    const [offline, setOffline] = useState(false);
    const [busy, setBusy] = useState(false);
    const sequence = useRef(0);
    const sending = useRef(false);
    async function submit(command: CupCommand) {
        if (sending.current) {
            return;
        }
        ++sequence.current;
        sending.current = true;
        setBusy(true);
        try {
            update(await exchangeTableMessage<StationView>('/table-station', { kind: 'station', key, command }));
        }
        catch {
            setOffline(true);
        }
        finally {
            sending.current = false;
            setBusy(false);
        }
    }
    return { view, offline, busy, submit, update, setOffline, sending, sequence };
}

export function useDisplay(station: boolean) {
    const storageKey = station ? 'rallar.table.station' : 'rallar.table.display';
    const [key] = useState(() => displayKey(storageKey));
    const { view, offline, busy, submit, update, setOffline, sending, sequence } = useScreenState(key);
    useEffect(() => {
        const lifetime = new AbortController();
        const stop = startRepeating({
            firstRun: 'now',
            intervalMs: 1000,
            timers: createDefaultTimers(),
            async run() {
                if (sending.current) {
                    return;
                }
                const read = sequence.current;
                try {
                    const next = await exchangeTableMessage<DisplayView | StationView>(
                        station ? '/table-station' : '/table-display',
                        { kind: station ? 'station' : 'display', key },
                        lifetime.signal
                    );
                    if (!lifetime.signal.aborted && sequence.current === read) {
                        update(next);
                        setOffline(false);
                        if (next.status === 'revoked') {
                            stop();
                        }
                    }
                }
                catch {
                    if (!lifetime.signal.aborted && sequence.current === read) {
                        setOffline(true);
                    }
                }
            }
        });
        return () => {
            lifetime.abort();
            stop();
        };
    }, [station, key, sending, sequence, update, setOffline]);
    return { view, offline, busy, submit, storageKey, key };
}

export function leaveDisplay(storageKey: string, path: string) {
    Try.compute(() => sessionStorage.removeItem(storageKey));
    location.replace(path);
}
