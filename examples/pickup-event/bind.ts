import { controls } from './pickup-event-view.ts';

const surface = document.querySelector('main')!;

export function bind(control: HTMLButtonElement, action: () => Promise<void>): void {
    control.onclick = async () => {
        if (surface.inert) {
            return;
        }
        surface.inert = true;
        controls.error.textContent = '';
        try {
            await action();
        }
        catch (failure) {
            controls.error.textContent = failure instanceof Error ? failure.message : 'Could not complete the action.';
        }
        finally {
            surface.inert = false;
        }
    };
}
