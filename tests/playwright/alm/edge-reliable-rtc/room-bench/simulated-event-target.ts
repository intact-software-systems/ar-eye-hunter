/** A browser object that tells of its events both ways: by its `on...` attribute and by its listeners. */
export class SimulatedEventTarget extends EventTarget {
    tell(event: Event): void {
        const handler = Reflect.get(this, `on${event.type}`);
        if (typeof handler === 'function') {
            Reflect.apply(handler, this, [event]);
        }
        this.dispatchEvent(event);
    }
}
