import { toALJsonText } from '@shared-test/shared/to-al-json-text.ts';

export interface ProductSocketReceiveFault {
    /**
     * The page is handed no frame its product socket receives whose JSON text contains `text`, until `receiveAll`; a
     * withheld frame is never handed over. It replaces an earlier text.
     */
    withholdReceived(text: string): void;
    receiveAll(): void;
    isWithheld(socket: WebSocket, data: string | Blob | ArrayBuffer): boolean;
}

/** `isProductSocket` keeps the control socket out, whose recipes contain the text of their own faults. */
export function createProductSocketReceiveFault(
    isProductSocket: (socket: WebSocket) => boolean
): ProductSocketReceiveFault {
    let withheldText: string | undefined;
    return {
        withholdReceived: (text) => {
            withheldText = text;
        },
        receiveAll: () => {
            withheldText = undefined;
        },
        isWithheld: (socket, data) =>
            withheldText !== undefined && typeof data === 'string' && isProductSocket(socket) &&
            toALJsonText(data).includes(withheldText)
    };
}

/**
 * Listeners of a socket run in the order they were added, whatever their `capture`, and the product adds its own as it
 * opens one. So the fault takes the place of the page's `WebSocket` and listens first on every socket the page opens
 * from here on.
 */
export function installProductSocketReceiveFault(fault: Pick<ProductSocketReceiveFault, 'isWithheld'>): void {
    globalThis.WebSocket = class extends globalThis.WebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols);
            this.addEventListener('message', (event) => {
                if (fault.isWithheld(this, event.data)) {
                    event.stopImmediatePropagation();
                }
            });
        }
    };
}
