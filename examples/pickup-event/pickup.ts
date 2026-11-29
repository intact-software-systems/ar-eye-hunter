import { PickupTransferRecovery } from './pickup-transfer-recovery.ts';
import { controls, renderPickupEvent } from './pickup-event-view.ts';
import { followPickupAlert } from './follow-pickup-alert.ts';
import { openPickupInvitation, joinPickupLobby } from './pickup-invitation.ts';
import { preparePickupAlerts, showInstalledAlertSupport } from './pickup-alerts.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import { disableCourtReadyNotifications, enableCourtReadyNotifications } from '@shared-web/browser/rooms/events/court-ready-notifications.ts';

const { queue, leave, enter, notify, disable, status, notice, error, retry, join, source, target, code, entered } = controls;
const lifetime = new AbortController();
let event: RallarRoomEvent | undefined;
let busy = false;

function bind(control: HTMLButtonElement, action: () => Promise<void>): void {
    control.onclick = async () => {
        if (busy) return;
        busy = true;
        error.textContent = '';
        try { await action(); }
        catch (failure) { error.textContent = failure instanceof Error ? failure.message : 'Could not complete the action.'; }
        finally { busy = false; }
    };
}

async function open(): Promise<void> {
    const { lobby, invitationSecret } = await openPickupInvitation(lifetime.signal);
    const alerts = await preparePickupAlerts(notice, lifetime.signal);

    const transfer = new GuestEventTransfer(lobby);
    const recovery = new PickupTransferRecovery(transfer, lifetime.signal, () => {
        event?.stop();
        for (const control of [join, queue, enter, leave, notify, disable, retry, source]) control.hidden = true;
        code.value = ''; code.hidden = true;
        notice.textContent = error.textContent = '';
        status.textContent = 'Your place moved to another browser.';
        target.hidden = false;
    });
    bind(controls.issue, async () => { code.value = await transfer.issue(lifetime.signal); code.hidden = false; });
    bind(controls.cancel, async () => { await transfer.cancel(lifetime.signal); code.value = ''; code.hidden = true; });
    bind(controls.redeem, async () => {
        await transfer.redeem(entered.value, lifetime.signal);
        entered.value = '';
        if (recovery.moved) {
            // Release listeners for the former admission and mount the newly saved grant.
            location.reload();
        } else if (event) {
            await event.refresh();
        } else await joinEvent();
    });

    async function joinEvent(): Promise<void> {
        const access = await joinPickupLobby({ lobby, transfer, invitationSecret, signal: lifetime.signal });
        const resource = new RallarRoomEvent(rallar, lobby);
        event = resource;
        join.hidden = target.hidden = true;
        recovery.watch();
        let inCourt = false;
        const clicked = followPickupAlert({ lobby, event: resource, signal: lifetime.signal, reportError: message => { error.textContent = message; } });
        function render(): void {
            if (recovery.moved) return;
            renderPickupEvent({ state: resource.getState(), opened: clicked.current(), serverTime: rallar.deadlineAfter(0), alerts: !!alerts, inCourt });
        }
        resource.onChange(render);
        await resource.start();
        await clicked.refresh();
        render();
        if (alerts) showInstalledAlertSupport(notice, lifetime.signal);
        bind(retry, () => resource.retry());
        bind(queue, async () => {
            await resource.act({ action:'propose', partyId:crypto.randomUUID(), players:[access.clientId] });
            inCourt = false;
            await clicked.dismiss(); render();
        });
        bind(leave, () => resource.act({action:'leave-queue'}));
        bind(enter, async () => { await resource.enterCourt(); await clicked.dismiss(); render(); inCourt = true; enter.hidden = true; });
        bind(notify, async () => {
            const result = await enableCourtReadyNotifications(resource, alerts!.registration.pushManager, alerts!.publicKey);
            notice.textContent = result === 'enabled' ? 'Court alerts are on for this event.' : 'Permission was declined. You can still join the queue.';
            disable.hidden = result !== 'enabled';
        });
        bind(disable, async () => {
            await disableCourtReadyNotifications(resource, alerts!.registration.pushManager);
            notice.textContent = 'Court alerts are off for this event.';
        });
    }
    if (await transfer.savedAccess()) {
        if (!await recovery.restore(controls.recover)) {
            try { await joinEvent(); }
            catch (failure) { if (!await recovery.check()) throw failure; }
        }
    }
    else {
        status.textContent = 'Join this pickup event to queue for a court.';
        join.hidden = target.hidden = false;
        bind(join, joinEvent);
    }
}

window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    lifetime.abort();
    void rallar.disconnect();
}, {once:true});
lifetime.signal.addEventListener('abort', () => event?.stop(), {once:true});
void open().catch(failure => { error.textContent = failure instanceof Error ? failure.message : 'Event unavailable.'; });
