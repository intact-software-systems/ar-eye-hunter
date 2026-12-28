import {
    createContext,
    useContext,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';
import { fnv1a64 } from '@shared/queuebox/AppQueueIdentity.ts';

import { gameNightNavigation } from '../game-night-navigation.ts';
import { clearAlertClicks, watchAlerts } from './watch-alerts.ts';

interface OpenedAlerts {
    readonly messages: readonly CourtAlertMessage[];
    dismiss(message: CourtAlertMessage): Promise<void>;
}

interface TableAlertsOpenedProps {
    readonly enabled: boolean;
    readonly children: ReactNode;
    readonly library: boolean;
    readonly visits: readonly string[];
    readonly launch: CourtAlertMessage | undefined;
    open(): void;
}

const Alerts = createContext<OpenedAlerts | undefined>(undefined);

export function toGameNightReference(groupId: string) {
    return 'Game Night #' + fnv1a64(groupId).slice(-7).toUpperCase();
}

export function useTableAlert(event: RallarRoomEvent) {
    const opened = useContext(Alerts);
    const view = event.getState().view;
    const alert = view && opened?.messages.find((message) => isSameGroupRef(message.lobby, view.lobby));
    async function dismiss() {
        const current = event.getState();
        if (alert && current.view?.principalId === view?.principalId && !current.error && !current.retryPending) {
            await opened?.dismiss(alert);
        }
    }
    return { alert, dismiss };
}

export function TableAlertsOpened({ enabled, children, visits, launch, library, open }: TableAlertsOpenedProps) {
    const [messages, setMessages] = useState<readonly CourtAlertMessage[]>(launch ? [launch] : []);
    const [failure, report] = useState(false);
    const [attempt, retry] = useState(0);
    const pendingClick = useRef(false);
    useLayoutEffect(() => {
        if (!enabled) {
            return;
        }
        const lifetime = new AbortController();
        watchAlerts({
            visits,
            signal: lifetime.signal,
            report,
            pendingClick,
            receive(next, clicked) {
                setMessages((previous) => mergeMessages(previous, next, clicked));
                const active = next.find((message) => message.lobby.groupId === gameNightNavigation.active);
                if (clicked && active) {
                    gameNightNavigation.openAlert(active);
                }
                else if (library && next.length === 1 && (clicked || !gameNightNavigation.library)) {
                    gameNightNavigation.openAlert(next[0]);
                    open();
                }
            }
        });
        return () => lifetime.abort();
    }, [enabled, visits, library, open, attempt]);

    async function dismiss(message: CourtAlertMessage) {
        try {
            await clearAlertClicks(message);
        }
        catch {
            report(true);
        }
        gameNightNavigation.dismissAlert(message);
        setMessages((current) => current.filter((other) => !sameAlert(other, message)));
    }

    if (!enabled) {
        return children;
    }
    return (
        <Alerts value={{ messages, dismiss }}>
            {failure && (
                <p role="alert">
                    Could not read table alerts. <button onClick={() => retry(attempt + 1)}>Retry alerts</button>
                </p>
            )}
            <AlertChoices messages={messages} dismiss={dismiss} library={library} open={open} />
            {children}
        </Alerts>
    );
}

function AlertChoices(
    { messages, dismiss, library, open }: OpenedAlerts & Pick<TableAlertsOpenedProps, 'library' | 'open'>
) {
    const choices = messages.filter((message) => message.lobby.groupId !== gameNightNavigation.active);
    if (!choices.length) {
        return null;
    }
    function select(message: CourtAlertMessage) {
        gameNightNavigation.openAlert(message);
        if (library) {
            open();
        }
        else {
            location.reload();
        }
    }
    return (
        <aside className="page" aria-label="Table alerts">
            <p>{library ? 'Check your Game Night offers.' : 'Opening a table alert will leave this screen.'}</p>
            {choices.map((message) => {
                const reference = toGameNightReference(message.lobby.groupId);
                return (
                    <div key={message.lobby.groupId}>
                        <button onClick={() => select(message)}>Open table alert for {reference}</button>
                        <button aria-label={'Dismiss ' + reference} onClick={() => dismiss(message)}>Dismiss</button>
                    </div>
                );
            })}
        </aside>
    );
}

function sameAlert(a: CourtAlertMessage, b: CourtAlertMessage) {
    return a.tag === b.tag && a.offerRevision === b.offerRevision && isSameGroupRef(a.lobby, b.lobby);
}

function mergeMessages(previous: readonly CourtAlertMessage[], next: readonly CourtAlertMessage[], clicked: boolean) {
    const messages = [...previous];
    // A URL launch may be the only record of a tap when the worker could not update the cache.
    for (const message of next) {
        const index = messages.findIndex((old) => isSameGroupRef(old.lobby, message.lobby));
        if (index < 0) {
            messages.push(message);
        }
        else if (clicked) {
            messages[index] = message;
        }
    }
    return messages;
}
