import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';

export function pickupHostControls(event: RallarRoomEvent, bind: (button: HTMLButtonElement, action: () => Promise<void>) => void, signal: AbortSignal) {
    const panel = document.querySelector<HTMLElement>('#host-courts')!;
    const roster = event.organizerView();
    let watching = false;
    let current: RoomEvent.View | null = null;

    function action(label: string, command: RallarRoomEvent.Action): void {
        const button = document.createElement('button');
        button.textContent = label;
        bind(button, () => event.act(command));
        panel.append(button);
    }

    function render(): void {
        panel.replaceChildren();
        if (!current || current.closed) return;
        if (current.isOrganizer) {
            for (const court of current.courts) {
                if (court.availableSeats < court.capacity) action('Release ' + court.groupId, {
                    action: 'release', groupId: court.groupId, occurrence: court.occurrence, requeue: false
                });
            }
            if (!current.handover) {
                for (const player of roster.getState().view?.players ?? []) {
                    if (player.principalId !== current.principalId) action('Offer hosting to ' + player.displayName, {
                        action: 'offer-handover', recipientId: player.principalId
                    });
                }
            }
        }
        if (current.handover) {
            const incoming = current.handover.recipientId === current.principalId;
            action(incoming ? 'Accept hosting' : 'Cancel hosting offer', {
                action: incoming ? 'accept-handover' : 'cancel-handover', offerId: current.handover.offerId
            });
        }
        if (current.recoveryClaim) action('Claim hosting', { action: 'claim-organizer', lossId: current.recoveryClaim });
    }
    const stop = roster.onChange(render);
    signal.addEventListener('abort', () => { current = null; stop(); roster.stop(); render(); }, { once: true });
    return (view: RoomEvent.View | null) => {
        current = view;
        const shouldWatch = !!view?.isOrganizer && !view.closed;
        if (watching !== shouldWatch) {
            watching = shouldWatch;
            if (watching) void roster.start();
            else roster.stop();
        }
        render();
    };
}
