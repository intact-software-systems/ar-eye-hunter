import {
    useEffect,
    useRef,
    useState
} from 'react';

import { tableRollout } from '../game-night/table-rollout.ts';
import {
    equipmentLabel,
    type AssignmentView,
    type CupAttempt
} from './cup.ts';
import type { TournamentView } from './roster.ts';

interface CallDevice {
    readonly registration: ServiceWorkerRegistration;
    readonly clientId: string;
}

function focusTable(table: number) {
    document.getElementById('match-table-' + table)?.focus();
}

async function enableCalls(): Promise<CallDevice | undefined> {
    if (await Notification.requestPermission() !== 'granted') {
        return;
    }
    const registration = await navigator.serviceWorker.getRegistration();
    const worker = registration?.active;
    if (!worker) {
        return;
    }
    const channel = new MessageChannel();
    const reply = Promise.withResolvers<string | undefined>();
    const deadline = AbortSignal.timeout(2000);
    deadline.onabort = () => reply.resolve(undefined);
    channel.port1.onmessage = (event) => reply.resolve(event.data);
    try {
        worker.postMessage('table:match-calls', [channel.port2]);
        const clientId = await reply.promise;
        if (typeof clientId === 'string' && clientId) {
            return { registration, clientId };
        }
    }
    finally {
        channel.port1.close();
        deadline.onabort = null;
    }
}

async function closeCall(registration: ServiceWorkerRegistration, tag: string, pending: Promise<void>) {
    try {
        await pending;
        for (const notice of await registration.getNotifications({ tag })) {
            notice.close();
        }
    }
    catch {
        // Permission may have changed since opt-in. Any stale tap still needs the current tag.
    }
}

function useCallNotice(
    device: CallDevice | undefined,
    assignment: AssignmentView | undefined,
    fail: (failed: boolean) => void
) {
    const lastCall = useRef<CupAttempt | undefined>(undefined);
    const [expired, reportExpired] = useState(false);
    const table = assignment?.table;
    const slot = assignment?.slot;
    const attempt = assignment?.attempt;
    useEffect(() => {
        reportExpired(false);
        if (!device) {
            return;
        }
        const { registration, clientId } = device;
        const tag = crypto.randomUUID();
        function open(event: MessageEvent) {
            if (event.data?.kind !== 'table:match-call') {
                return;
            }
            if (table && event.data.tag === tag) {
                focusTable(table);
            }
            else {
                reportExpired(true);
            }
        }
        navigator.serviceWorker.addEventListener('message', open);
        // Losing a poll clears the visible notice, but only a new attempt warrants another call.
        const previous = lastCall.current;
        const fresh = slot !== undefined && attempt !== undefined &&
            (previous?.slot !== slot || previous.attempt !== attempt);
        if (fresh) {
            lastCall.current = { slot, attempt };
        }
        const pending = table && fresh
            ? registration.showNotification('Your match is ready', {
                body: 'Open Tournament Night to check your table.',
                tag,
                data: { kind: 'table:match-call', clientId, tag }
            })
            : undefined;
        let active = true;
        void pending?.catch(() => {
            if (active) {
                fail(true);
            }
        });
        return () => {
            active = false;
            navigator.serviceWorker.removeEventListener('message', open);
            if (pending) {
                void closeCall(registration, tag, pending);
            }
        };
    }, [device, table, slot, attempt, fail]);
    return expired;
}

export function MatchCalls({ view, offline }: { readonly view: TournamentView; readonly offline: boolean; }) {
    const player = view.entrants.find((entry) => entry.mine);
    const assignment = !offline && player
        ? view.cup?.assignments.find((entry) => entry.players.includes(player.id))
        : undefined;
    return player ? <PlayerCalls key={player.id} assignment={assignment} /> : null;
}

function PlayerCalls({ assignment }: { readonly assignment: AssignmentView | undefined; }) {
    const [device, setDevice] = useState<CallDevice>();
    const [failed, report] = useState(false);
    const [busy, request] = useState(false);
    const expired = useCallNotice(device, assignment, report);
    const supported = tableRollout.enrollAlerts && 'Notification' in window && !!navigator.serviceWorker;
    async function enable() {
        request(true);
        try {
            const next = await enableCalls();
            setDevice(next);
            report(!next);
        }
        catch {
            report(true);
        }
        finally {
            request(false);
        }
    }
    return (
        <aside aria-label="Match calls">
            {assignment && (
                <p role="status">
                    Your match · Table {assignment.table} · {equipmentLabel(assignment)}
                    <button onClick={() => focusTable(assignment.table)}>View match</button>
                </p>
            )}
            {supported && (
                <>
                    <button
                        disabled={busy}
                        onClick={() => device ? setDevice(undefined) : enable()}
                    >
                        {device ? 'Turn off match calls' : 'Enable match calls'}
                    </button>
                    <p>Device notifications work only while this Tournament Night screen stays open.</p>
                </>
            )}
            {failed && <p role="status">Device notifications unavailable. Check this screen for match calls.</p>}
            {expired && <p role="status">That match call has ended.</p>}
        </aside>
    );
}
