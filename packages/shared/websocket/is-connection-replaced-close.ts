/** Whether a close is the server's replacement of this socket by a later connect of the same session. */
export function isConnectionReplacedClose(close: Pick<CloseEvent, 'code' | 'reason'>): boolean {
    return close.code === 1000 && close.reason === 'connection-replaced';
}
