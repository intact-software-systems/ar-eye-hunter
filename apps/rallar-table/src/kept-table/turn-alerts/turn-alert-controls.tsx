import type { TurnAlerts } from './use-turn-alerts.ts';

/** One button that lets the player put the phone away until the friend has played. */
export function TurnAlertControls({ alerts }: { readonly alerts: TurnAlerts; }) {
    const { state, enable, disable } = alerts;
    if (state === 'unavailable') {
        return null;
    }
    const isOn = state === 'on' || state === 'turning-off' || state === 'disable-failed';
    const isSaving = state === 'turning-on' || state === 'turning-off';
    return (
        <section className="turn-alerts" aria-label="Turn notifications">
            <p role="status">{toStatus(alerts)}</p>
            {state !== 'needs-home-screen' && state !== 'blocked' && (
                // It stays in place while it saves, so that the focus stays on it.
                <button aria-disabled={isSaving} onClick={isSaving ? undefined : isOn ? disable : enable}>
                    {isOn ? 'Stop telling me' : 'Tell me when it’s my turn'}
                </button>
            )}
        </section>
    );
}

function toStatus({ state, isGuest }: TurnAlerts): string {
    switch (state) {
        case 'on':
            return 'You get a notification when your friend has played. You can close this page or lock your phone.';
        case 'turning-on':
        case 'turning-off':
            return 'Saving…';
        case 'enable-failed':
            return 'Could not turn notifications on. Check your connection and try again.';
        case 'disable-failed':
            return 'Could not turn notifications off. Check your connection and try again.';
        case 'too-many-devices':
            return 'This game already notifies eight of your devices. Turn it off on one of them first.';
        case 'blocked':
            return 'Notifications are blocked for Rallar Table. Allow them in the settings of your browser or phone, ' +
                'then come back here.';
        case 'needs-home-screen':
            return isGuest
                ? 'An iPhone or iPad tells you about your turn only in a game opened from the Home Screen, and this ' +
                    'game stays in this browser. For the next one, tap Share and Add to Home Screen first, and open ' +
                    'Rallar Table there.'
                : 'To be told about your turn on an iPhone or iPad, tap Share, then Add to Home Screen. Close this ' +
                    'page. Open Rallar Table there, sign in and continue this game.';
        case 'off':
        case 'unavailable':
            return '';
    }
}
