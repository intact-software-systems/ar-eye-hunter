import { useEffect, useRef, useState } from 'react';

import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import { requestTable } from '../party/request-table.ts';
import type { TournamentCommand, TournamentReply, TournamentView } from './roster.ts';

export interface TournamentActions {
    readonly organizer: boolean;
    submit(command: TournamentCommand): Promise<boolean>;
}

function useTournamentFeed(lobbyId: string) {
    const [view, show] = useState<TournamentView | null>();
    const [feedError, reportFeedError] = useState<string | null>(null);
    const [offline, setOffline] = useState(false);
    const pending = useRef(false);
    const [lifetime] = useState(() => new AbortController());
    const { signal } = lifetime;

    useEffect(() => {
        const stop = startRepeating({
            firstRun: 'now',
            timers: createDefaultTimers(),
            intervalMs: 1500,
            async run() {
                if (pending.current) {
                    return;
                }
                try {
                    const reply = await requestTable<TournamentReply>(
                        '/table-tournament',
                        { lobbyId, command: { type: 'read' }, revision: 0 },
                        signal
                    );
                    if (!signal.aborted && !pending.current) {
                        setOffline(false);
                        reportFeedError(reply.error);
                        if (reply.error) {
                            show(undefined);
                            return;
                        }
                        show((current) =>
                            current && (reply.view?.revision ?? 0) < current.revision ? current : reply.view
                        );
                    }
                }
                catch {
                    if (!signal.aborted) {
                        setOffline(true);
                    }
                }
            }
        });
        return () => {
            stop();
            lifetime.abort();
        };
    }, [signal, lifetime, lobbyId]);

    return { view, show, feedError, offline, setOffline, pending, signal };
}

export function useTournament(lobbyId: string) {
    const { view, show, feedError, offline, setOffline, pending, signal } = useTournamentFeed(lobbyId);
    const [error, report] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    async function submit(command: TournamentCommand) {
        if (pending.current || offline || view === undefined) {
            return false;
        }
        pending.current = true;
        setBusy(true);
        report(null);
        try {
            const reply = await requestTable<TournamentReply>(
                '/table-tournament',
                { lobbyId, command, revision: view?.revision ?? 0 },
                signal
            );
            if (signal.aborted) {
                return false;
            }
            show(reply.view);
            report(reply.error);
            return !reply.error;
        }
        catch {
            setOffline(true);
            report('Could not confirm the change. Check the updated tournament before trying again.');
            return false;
        }
        finally {
            pending.current = false;
            setBusy(false);
        }
    }

    return { view, error: feedError ?? error, offline, busy, submit };
}
