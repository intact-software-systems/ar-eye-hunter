import type { Page } from '@playwright/test';

export async function failDatabaseOpen(page: Page, database: string, duration: 'once' | 'always' | 'until-restored') {
    await page.evaluate(({ database, duration }) => {
        const open = IDBFactory.prototype.open;
        if (duration === 'until-restored') {
            document.addEventListener('restore-storage', () => {
                IDBFactory.prototype.open = open;
            }, { once: true });
        }
        IDBFactory.prototype.open = function (name, version) {
            if (name !== database) {
                return open.call(this, name, version);
            }
            if (duration === 'once') {
                IDBFactory.prototype.open = open;
            }
            throw new Error('Storage unavailable');
        };
    }, { database, duration });
    // WebKit can collect the indexedDB wrapper before the action. Exercise that boundary.
    await page.requestGC();
}
