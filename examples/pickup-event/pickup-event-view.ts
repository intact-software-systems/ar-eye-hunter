import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import { courtAlertStatus } from '@shared-web/browser/rooms/events/court-alert-notification.ts';
import { pickupStatus } from './pickup-status.ts';

const button = (id: string) => document.querySelector<HTMLButtonElement>('#' + id)!;
export const controls = {
    join: button('join'), queue: button('queue'), enter: button('enter'), leave: button('leave'),
    notify: button('notify'), disable: button('disable'), retry: button('retry'), recover: button('recover'),
    issue: button('issue'), cancel: button('cancel'), redeem: button('redeem'),
    status: document.querySelector<HTMLElement>('[role=status]')!,
    notice: document.querySelector<HTMLElement>('#notifications')!,
    error: document.querySelector<HTMLElement>('[role=alert]')!,
    source: document.querySelector<HTMLElement>('#transfer-source')!,
    target: document.querySelector<HTMLElement>('#transfer-target')!,
    code: document.querySelector<HTMLInputElement>('#transfer-code')!,
    entered: document.querySelector<HTMLInputElement>('#entered-code')!
};

interface PickupEventFrame {
    readonly state: ReturnType<RallarRoomEvent['getState']>;
    readonly opened: CourtAlertMessage | null;
    readonly serverTime: number | undefined;
    readonly alerts: boolean;
    readonly inCourt: boolean;
    readonly signedIn: boolean;
}

export function renderPickupEvent({ state, opened, serverTime, alerts, inCourt, signedIn }: PickupEventFrame): void {
    const { queue, enter, leave, notify, disable, retry, status, error, source, target, redeem } = controls;
    const { view, busy: working, error: failure, retryPending } = state;
    retry.hidden = !retryPending;
    retry.disabled = working;
    if (failure) error.textContent = failure;
    if (!view || view.closed) {
        target.hidden = source.hidden = queue.hidden = leave.hidden = enter.hidden = notify.hidden = disable.hidden = true;
        status.textContent = view?.closed ? 'Event closed.' : signedIn ? 'Recovering your event…' : 'Event unavailable.';
        return;
    }
    const offered = view.offer;
    target.hidden = !!view.queue || !!offered || view.proposals.length > 0;
    redeem.disabled = working || retryPending;
    source.hidden = !view.queue && (!offered || offered.deadline === null);
    const alertStatus = courtAlertStatus(opened, view, serverTime);
    status.textContent = pickupStatus(view, alertStatus === 'expired');
    queue.hidden = !!offered || !!view.queue;
    leave.hidden = !view.queue;
    enter.hidden = !offered || (inCourt && offered.deadline === null);
    enter.textContent = offered ? 'Enter ' + offered.groupId : 'Enter court';
    notify.hidden = !alerts;
    disable.hidden = !alerts || Notification.permission !== 'granted';
    for (const control of [queue, leave, enter, notify, disable]) control.disabled = working || retryPending;
}
