import type { Locator } from '@playwright/test';

export async function pasteInvitation(input: Locator, link: string) {
    // A navigation or fill action would record the full invitation in failure logs.
    await input.evaluate((field, value) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (!setter || !(field instanceof HTMLInputElement)) {
            throw new Error('Could not paste invitation.');
        }
        setter.call(field, value);
        field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
    }, link);
}
