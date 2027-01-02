import type { TurnAlerts } from './use-turn-alerts.ts';

interface TurnAlertControlsProps {
    readonly alerts: TurnAlerts;
    readonly isStarted: boolean;
}

/** One button that lets the player put the phone away until the friend has played. */
export function TurnAlertControls({ alerts, isStarted }: TurnAlertControlsProps) {
    const { state, enable, disable } = alerts;
    if (state === 'unavailable') {
        return null;
    }
    return (
        <section className="turn-alerts" aria-label="Turn notifications">
            <p role="status">{toStatus(alerts, isStarted)}</p>
            {state !== 'needs-home-screen' && state !== 'blocked' && state !== 'on' && state !== 'disable-failed' && (
                <button disabled={state === 'saving'} onClick={enable}>Tell me when it’s my turn</button>
            )}
            {(state === 'on' || state === 'disable-failed') && <button onClick={disable}>Stop telling me</button>}
        </section>
    );
}

function toStatus({ state, isGuest }: TurnAlerts, isStarted: boolean): string {
    switch (state) {
        case 'on':
            return isStarted
                ? 'You get a notification when your friend has played. You can close this page or lock your phone.'
                : 'You get a notification when it is your turn. The game first starts when you are both here.';
        case 'saving':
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
                : 'To be told about your turn on an iPhone or iPad, tap Share, then Add to Home Screen. Open Rallar ' +
                    'Table there, sign in and continue this game.';
        case 'off':
        case 'unavailable':
            return '';
    }
}
