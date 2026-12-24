import type { Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { generateVAPIDKeys } from 'web-push';

// Only the browser provider is simulated. Consent is recorded by the local API.
// Never queue a subscribed fixture, so no provider delivery can be scheduled.
export async function prepareDevice(page: Page, permission: NotificationPermission) {
    await page.addInitScript(({ permission, keys }) => {
        if (!location.origin.startsWith('http')) {
            return;
        }
        const saved = sessionStorage.getItem('test-push-device');
        let decision: NotificationPermission = saved ? 'granted' : 'default';
        Object.defineProperty(Notification, 'permission', { get: () => decision });
        Notification.requestPermission = async () => {
            document.body.dataset.prompted = navigator.userActivation.isActive ? 'tap' : 'automatic';
            decision = permission;
            return decision;
        };
        const toDevice = (endpoint: string, key: Uint8Array) => ({
            endpoint,
            options: { applicationServerKey: key.buffer },
            toJSON: () => ({ keys }),
            async unsubscribe() {
                sessionStorage.removeItem('test-push-device');
                return true;
            }
        });
        Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', {
            value: {
                async getSubscription() {
                    const current = sessionStorage.getItem('test-push-device');
                    if (!current) {
                        return null;
                    }
                    const { endpoint, key } = JSON.parse(current);
                    return toDevice(endpoint, new Uint8Array(key));
                },
                async subscribe(options: PushSubscriptionOptionsInit) {
                    const key = options.applicationServerKey;
                    if (!(key instanceof Uint8Array) || key.length !== 65 || !options.userVisibleOnly) {
                        throw new Error('Invalid subscription request');
                    }
                    const endpoint = 'https://web.push.apple.com/table-test-' + crypto.randomUUID();
                    sessionStorage.setItem('test-push-device', JSON.stringify({ endpoint, key: [...key] }));
                    return toDevice(endpoint, key);
                }
            }
        });
    }, {
        permission,
        keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') }
    });
}
