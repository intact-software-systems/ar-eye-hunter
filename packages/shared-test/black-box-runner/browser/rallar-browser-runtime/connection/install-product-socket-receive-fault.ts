export interface ProductSocketReceiveFault {
    /**
     * The page is handed no frame its product socket receives that contains `text`, until `receiveAll`; a withheld
     * frame is never handed over. It replaces an earlier text.
     */
    withholdReceived(text: string): void;
    receiveAll(): void;
}

/**
 * Listeners of a socket run in the order they were added, whatever their `capture`, and the product adds its own as it
 * opens one. So the fault takes the place of the page's `WebSocket` and listens first on every socket the page opens
 * from here on. `isProductSocket` keeps the control socket out, whose recipes contain the text of their own faults.
 */
export function installProductSocketReceiveFault(
    isProductSocket: (socket: WebSocket) => boolean
): ProductSocketReceiveFault {
    let withheldText: string | undefined;
    globalThis.WebSocket = class extends globalThis.WebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols);
            this.addEventListener('message', (event) => {
                if (
                    withheldText !== undefined && isProductSocket(this) && typeof event.data === 'string' &&
                    event.data.includes(withheldText)
                ) {
                    event.stopImmediatePropagation();
                }
            });
        }
    };
    return {
        withholdReceived: (text) => {
            withheldText = text;
        },
        receiveAll: () => {
            withheldText = undefined;
        }
    };
}
