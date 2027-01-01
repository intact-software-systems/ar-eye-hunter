export interface TableSocket {
    readonly readyState: number;
    send(message: string): void;
    close(code?: number, reason?: string): void;
    terminate(): void;
    on(event: 'message', receive: (frame: string | { toString(): string; }) => void): void;
    on(event: 'error', fail: () => void): void;
    once(event: 'message', receive: (frame: string | { toString(): string; }) => void): void;
    once(event: 'close', close: () => void): void;
}

export const socketOpen = 1;
