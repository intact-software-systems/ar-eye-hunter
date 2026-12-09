export interface InitDropButtonInput {
    readonly button: HTMLButtonElement;
    readonly activate: () => void;
    /** Ends every listener the button registers. */
    readonly signal: AbortSignal;
}

const TAP_SLOP = 12;

/** Activates on click, and on a touch tap that Chromium completes without a compatibility click. */
export function initDropButton(input: InitDropButtonInput): void {
    const { button, activate, signal } = input;
    // Consume only a tap that stays on this button. Mouse and keyboard still use click.
    let dropTouch: Touch | undefined;
    function staysNearTouchStart(touch: Touch): boolean {
        return dropTouch?.identifier === touch.identifier &&
            Math.hypot(touch.clientX - dropTouch.clientX, touch.clientY - dropTouch.clientY) <= TAP_SLOP;
    }
    button.addEventListener('touchstart', (event) => {
        dropTouch = !button.disabled && event.touches.length === 1 ? event.touches[0] : undefined;
    }, { signal, passive: true });
    button.addEventListener('touchmove', (event) => {
        if (event.touches.length !== 1 || !staysNearTouchStart(event.touches[0])) {
            dropTouch = undefined;
        }
    }, { signal, passive: true });
    button.addEventListener('touchcancel', () => {
        dropTouch = undefined;
    }, { signal });
    button.addEventListener('touchend', (event) => {
        const touch = event.changedTouches[0];
        const isTap = event.touches.length === 0 && event.changedTouches.length === 1 && staysNearTouchStart(touch);
        dropTouch = undefined;
        if (
            !isTap || button.disabled || !event.cancelable ||
            !button.contains(document.elementFromPoint(touch.clientX, touch.clientY))
        ) {
            return;
        }
        event.preventDefault();
        activate();
    }, { signal, passive: false });
    button.addEventListener('click', activate, { signal });
}
