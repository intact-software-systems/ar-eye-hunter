export interface PendingDisplay {
    readonly status: 'pending';
    readonly code: string;
    readonly expiresAt: number;
}
