export function connectDropButton(button, activate, listen) {
    // A complete touch can arrive without a compatibility click in Chromium.
    // Consume only a tap that stays on this button. Mouse and keyboard still use click.
    let dropTouch;
    const tapSlop = 12;
    function staysNearTouchStart(touch) {
        return dropTouch?.identifier === touch.identifier &&
            Math.hypot(touch.clientX - dropTouch.clientX, touch.clientY - dropTouch.clientY) <= tapSlop;
    }
    button.addEventListener('touchstart', event => {
        dropTouch = !button.disabled && event.touches.length === 1 ? event.touches[0] : undefined;
    }, { ...listen, passive: true });
    button.addEventListener('touchmove', event => {
        if (event.touches.length !== 1 || !staysNearTouchStart(event.touches[0])) dropTouch = undefined;
    }, { ...listen, passive: true });
    button.addEventListener('touchcancel', () => { dropTouch = undefined; }, listen);
    button.addEventListener('touchend', event => {
        const touch = event.changedTouches[0];
        const isTap = event.touches.length === 0 && event.changedTouches.length === 1 && staysNearTouchStart(touch);
        dropTouch = undefined;
        if (!isTap || button.disabled || !event.cancelable ||
            !button.contains(document.elementFromPoint(touch.clientX, touch.clientY))) return;
        event.preventDefault();
        activate();
    }, { ...listen, passive: false });
    button.addEventListener('click', activate, listen);
}
