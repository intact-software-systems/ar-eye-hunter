import { pickupHostControls } from './pickup-host-controls.ts';
import { PickupTransferRecovery } from './pickup-transfer-recovery.ts';
import { controls, renderPickupEvent } from './pickup-event-view.ts';
import { followPickupAlert } from './follow-pickup-alert.ts';
import { openPickupInvitation, joinPickupLobby, pickupInvitationLink, type PickupInvitation } from './pickup-invitation.ts';
import { preparePickupAlerts, showInstalledAlertSupport } from './pickup-alerts.ts';
import { TemporaryRoomCreation } from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import { disableCourtReadyNotifications, enableCourtReadyNotifications } from '@shared-web/browser/rooms/events/court-ready-notifications.ts';

const { queue, leave, enter, notify, disable, status, notice, error, retry, join, source, target, code, entered } = controls;
const lifetime = new AbortController();
let event: RallarRoomEvent | undefined;
const surface = document.querySelector('main')!;

function bind(control: HTMLButtonElement, action: () => Promise<void>): void {
    control.onclick = async () => {
        if (surface.inert) return;
        surface.inert = true;
        error.textContent = '';
        try { await action(); }
        catch (failure) { error.textContent = failure instanceof Error ? failure.message : 'Could not complete the action.'; }
        finally { surface.inert = false; }
    };
}

async function open(): Promise<void> {
    const invitation = await openPickupInvitation(lifetime.signal);
    if ('lobby' in invitation) {
        await mountEvent(invitation);
        return;
    }
    const form = document.querySelector<HTMLFieldSetElement>('#create-event')!;
    const count = document.querySelector<HTMLInputElement>('#court-count')!;
    const seats = document.querySelector<HTMLInputElement>('#court-capacity')!;
    const button = document.querySelector<HTMLButtonElement>('#create')!;
    const creation = new TemporaryRoomCreation(invitation.scope);
    status.textContent = 'Choose the courts for your event.';
    form.hidden = false;
    bind(button, async () => {
        if (!count.reportValidity() || !seats.reportValidity()) return;
        const created = await creation.startEvent({ courtCapacities: Array(count.valueAsNumber).fill(seats.valueAsNumber) }, lifetime.signal);
        history.replaceState(null, '', pickupInvitationLink(created.room, created.invitationSecret));
        await creation.clear();
        form.hidden = true;
        await mountEvent({ lobby: created.room, invitationSecret: created.invitationSecret });
    });
}

async function mountEvent({ lobby, invitationSecret }: PickupInvitation): Promise<void> {
    const alerts = await preparePickupAlerts(notice, lifetime.signal);

    const transfer = new GuestEventTransfer(lobby);
    let hideHost = () => {};
    const recovery = new PickupTransferRecovery(transfer, lifetime.signal, () => {
        hideHost();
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
        const renderHost = pickupHostControls(resource, bind, lifetime.signal);
        hideHost = () => { renderHost(null); document.querySelector<HTMLElement>('#share-event')!.hidden = true; };
        join.hidden = target.hidden = true;
        recovery.watch();
        let inCourt = false;
        const clicked = followPickupAlert({ lobby, event: resource, signal: lifetime.signal, reportError: message => { error.textContent = message; } });
        function render(): void {
            if (recovery.moved) return;
            const view = resource.getState().view;
            const share = document.querySelector<HTMLElement>('#share-event')!;
            share.hidden = !view?.isOrganizer || !invitationSecret || view.closed;
            if (!share.hidden && invitationSecret) document.querySelector<HTMLInputElement>('#invitation')!.value = pickupInvitationLink(lobby, invitationSecret).href;
            renderHost(view);
            renderPickupEvent({ state: resource.getState(), opened: clicked.current(), serverTime: rallar.deadlineAfter(0), alerts: !!alerts, inCourt, signedIn: rallar.session() !== undefined });
        }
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
        resource.onChange(render);
        await resource.start();
        await clicked.refresh();
        render();
        if (alerts) showInstalledAlertSupport(notice, lifetime.signal);
    }
    if (await transfer.savedAccess()) {
        if (!await recovery.restore(controls.recover)) {
            try { await joinEvent(); }
            catch (failure) { if (!await recovery.check()) throw failure; }
        }
    }
    else {
        status.textContent = 'Join this pickup event to queue for a court.';
        if (!invitationSecret) throw new Error('Open the participant invitation in this browser first.');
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
