import { rallar } from '@shared-web/browser/rallar.ts';
import { TemporaryRoomCreation } from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import {
    disableCourtReadyNotifications,
    enableCourtReadyNotifications
} from '@shared-web/browser/rooms/events/court-ready-notifications.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { bind } from './bind.ts';
import { followPickupAlert } from './follow-pickup-alert.ts';
import { preparePickupAlerts, showInstalledAlertSupport } from './pickup-alerts.ts';
import { controls, renderPickupEvent } from './pickup-event-view.ts';
import { offerGatheringCreation, offerGatheringReturn, openGathering } from './pickup-gathering.ts';
import { pickupHostControls } from './pickup-host-controls.ts';
import {
    joinPickupLobby,
    openPickupInvitation,
    pickupInvitationLink,
    type PickupInvitation
} from './pickup-invitation.ts';
import { offerNearbySearch, pickupAdvertisement } from './pickup-nearby.ts';
import { PickupTransferRecovery } from './pickup-transfer-recovery.ts';

const { queue, leave, enter, notify, disable, status, notice, error, retry, join, source, target, code, entered } =
    controls;
const lifetime = new AbortController();
const { signal } = lifetime;
let event: RallarRoomEvent | undefined;

async function open(): Promise<void> {
    const { scope, destination, nearby, gatherings } = await openPickupInvitation(signal);
    if (destination?.kind === 'gathering') {
        await openGathering(destination, nearby, signal);
        return;
    }
    if (gatherings !== 'off') {
        await offerGatheringReturn(scope);
    }
    if (destination) {
        await mountEvent(destination, nearby);
        return;
    }
    if (gatherings === 'host') {
        offerGatheringCreation(scope, signal);
    }
    showLanding(scope, nearby);
}

function showLanding(scope: StateScope, nearby: boolean): void {
    const form = document.querySelector<HTMLElement>('#landing')!;
    const landing = new AbortController();
    if (nearby) {
        offerNearbySearch(scope, AbortSignal.any([signal, landing.signal]));
    }
    const count = document.querySelector<HTMLInputElement>('#court-count')!;
    const seats = document.querySelector<HTMLInputElement>('#court-capacity')!;
    const button = document.querySelector<HTMLButtonElement>('#create')!;
    const creation = new TemporaryRoomCreation(scope);
    status.textContent = 'Choose the courts for your event.';
    form.hidden = false;
    bind(button, async () => {
        if (!count.reportValidity() || !seats.reportValidity()) {
            return;
        }
        const created = await creation.startEvent({
            courtCapacities: Array(count.valueAsNumber).fill(seats.valueAsNumber)
        }, signal);
        history.replaceState(null, '', pickupInvitationLink(created.room, created.invitationSecret));
        await creation.clear();
        landing.abort();
        form.hidden = true;
        await mountEvent({ lobby: created.room, invitationSecret: created.invitationSecret }, nearby);
    });
}

function showTransferred(): void {
    event?.stop();
    for (const control of [join, queue, enter, leave, notify, disable, retry, source]) {
        control.hidden = true;
    }
    code.value = '';
    code.hidden = true;
    notice.textContent = error.textContent = '';
    status.textContent = 'Your place moved to another browser.';
    target.hidden = false;
}

function bindTransfer(
    transfer: GuestEventTransfer,
    recovery: PickupTransferRecovery,
    joinEvent: () => Promise<void>
): void {
    bind(controls.issue, async () => {
        code.value = await transfer.issue(signal);
        code.hidden = false;
    });
    bind(controls.cancel, async () => {
        await transfer.cancel(signal);
        code.value = '';
        code.hidden = true;
    });
    bind(controls.redeem, async () => {
        await transfer.redeem(entered.value, signal);
        entered.value = '';
        if (recovery.moved) {
            // Release listeners for the former admission and mount the newly saved grant.
            location.reload();
        }
        else if (event) {
            await event.refresh();
        }
        else {
            await joinEvent();
        }
    });
}

async function mountEvent(invitation: PickupInvitation, nearby: boolean): Promise<void> {
    const { lobby, invitationSecret } = invitation;
    const alerts = await preparePickupAlerts(notice, signal);
    const transfer = new GuestEventTransfer(lobby);
    const advertise = nearby ? pickupAdvertisement(lobby, signal) : undefined;
    const resource = new RallarRoomEvent(rallar, lobby);
    const renderHost = pickupHostControls(resource, bind, signal);
    const share = document.querySelector<HTMLElement>('#share-event')!;
    const recovery = new PickupTransferRecovery(transfer, signal, () => {
        renderHost(null);
        advertise?.(false);
        share.hidden = true;
        showTransferred();
    });
    const joinEvent = async () => {
        const access = await joinPickupLobby({ ...invitation, transfer, signal });
        event = resource;
        join.hidden = target.hidden = true;
        recovery.watch();
        await startPickupEvent({
            resource,
            invitation,
            alerts,
            recovery,
            clientId: access.clientId,
            renderHost,
            advertise
        });
    };
    bindTransfer(transfer, recovery, joinEvent);
    if (!await transfer.savedAccess()) {
        status.textContent = 'Join this pickup event to queue for a court.';
        if (!invitationSecret) {
            throw new Error('Open the participant invitation in this browser first.');
        }
        join.hidden = target.hidden = false;
        bind(join, joinEvent);
        return;
    }
    if (!await recovery.restore(controls.recover)) {
        try {
            await joinEvent();
        }
        catch (failure) {
            if (!await recovery.check()) {
                throw failure;
            }
        }
    }
}

interface PickupEvent {
    readonly resource: RallarRoomEvent;
    readonly invitation: PickupInvitation;
    readonly alerts: Awaited<ReturnType<typeof preparePickupAlerts>>;
    readonly recovery: PickupTransferRecovery;
    readonly clientId: string;
    readonly renderHost: ReturnType<typeof pickupHostControls>;
    readonly advertise: ReturnType<typeof pickupAdvertisement> | undefined;
}

function renderOrganizer({ resource, invitation, renderHost, advertise }: PickupEvent): void {
    const { lobby, invitationSecret } = invitation;
    const view = resource.getState().view;
    const organizer = !!view?.isOrganizer && !view.closed;
    const share = document.querySelector<HTMLElement>('#share-event')!;
    share.hidden = !organizer || !invitationSecret;
    if (!share.hidden && invitationSecret) {
        document.querySelector<HTMLInputElement>('#invitation')!.value =
            pickupInvitationLink(lobby, invitationSecret).href;
    }
    const active = rallar.session()?.guestRoom;
    advertise?.(organizer && !!active && isSameGroupRef(active, lobby));
    renderHost(view);
}

async function startPickupEvent(pickup: PickupEvent): Promise<void> {
    const { invitation, resource, clientId, alerts, recovery } = pickup;
    let inCourt = false;
    let queueRetryPending = false;
    const clicked = followPickupAlert({
        lobby: invitation.lobby,
        event: resource,
        signal,
        reportError: (message) => {
            error.textContent = message;
        }
    });
    const render = () => {
        if (recovery.moved) {
            return;
        }
        const { busy, retryPending } = resource.getState();
        // A refused view read or a changed session gives up the request, and a later retry is another action's.
        queueRetryPending &&= busy || retryPending;
        renderOrganizer(pickup);
        renderPickupEvent({
            state: resource.getState(),
            opened: clicked.current(),
            serverTime: rallar.deadlineAfter(0),
            alerts: !!alerts,
            inCourt,
            signedIn: rallar.session() !== undefined
        });
    };
    const finishQueueing = async () => {
        queueRetryPending = resource.getState().retryPending;
        inCourt = false;
        await clicked.dismiss();
        render();
    };
    bind(retry, async () => {
        const queueing = queueRetryPending;
        await resource.retry();
        if (queueing) {
            await finishQueueing();
        }
    });
    bind(queue, async () => {
        await resource.act({ action: 'propose', partyId: crypto.randomUUID(), players: [clientId] });
        await finishQueueing();
    });
    bind(leave, () => resource.act({ action: 'leave-queue' }));
    bind(enter, async () => {
        await resource.enterCourt();
        await clicked.dismiss();
        inCourt = true;
        render();
    });
    if (alerts) {
        bindAlerts(resource, alerts);
    }
    resource.onChange(render);
    await resource.start();
    await clicked.refresh();
    render();
}

function bindAlerts(resource: RallarRoomEvent, alerts: NonNullable<PickupEvent['alerts']>): void {
    bind(notify, async () => {
        const result = await enableCourtReadyNotifications(resource, alerts.registration.pushManager, alerts.publicKey);
        notice.textContent = result === 'enabled'
            ? 'Court alerts are on for this event.'
            : 'Permission was declined. You can still join the queue.';
        disable.hidden = result !== 'enabled';
    });
    bind(disable, async () => {
        await disableCourtReadyNotifications(resource, alerts.registration.pushManager);
        notice.textContent = 'Court alerts are off for this event.';
    });
    showInstalledAlertSupport(notice, signal);
}

window.addEventListener('pagehide', (event) => {
    if (!event.persisted) {
        lifetime.abort();
        void rallar.disconnect();
    }
});
signal.addEventListener('abort', () => event?.stop(), { once: true });
void open().catch((failure) => {
    status.textContent = 'Pickup unavailable.';
    error.textContent = failure instanceof Error ? failure.message : 'Event unavailable.';
});
