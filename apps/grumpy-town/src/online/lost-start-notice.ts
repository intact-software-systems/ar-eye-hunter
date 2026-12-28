/**
 * Tells the host that a pressed start was lost. The element stays while the controls beside it are drawn anew, because a
 * screen reader reads out a change of its text, not its first appearance.
 */
export class LostStartNotice {
    private readonly element = document.createElement('p');

    constructor() {
        this.element.id = 'lost-start';
        this.element.setAttribute('role', 'status');
    }

    show(controls: HTMLElement, text: string): void {
        if (controls.nextElementSibling !== this.element) {
            controls.after(this.element);
        }
        if (this.element.textContent !== text) {
            this.element.textContent = text;
        }
    }

    remove(): void {
        this.element.remove();
        this.element.textContent = '';
    }
}
