/** The account an administrator blocks or unblocks: exactly one of the two. */
export type AdminAccountTargetRequest =
    | Readonly<{ username: string; }>
    | Readonly<{ clientId: string; }>;

export interface AdminAccountAccessResponse {
    readonly clientId: string;
    readonly username: string;
    readonly blocked: boolean;
    /** How many signed-in sessions this request ended. */
    readonly endedSessionCount: number;
}
