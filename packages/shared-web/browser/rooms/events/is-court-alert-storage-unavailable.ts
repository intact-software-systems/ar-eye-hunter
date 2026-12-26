export function isCourtAlertStorageUnavailable(error: Error): boolean {
    return error instanceof DOMException && (error.name === 'SecurityError' || error.name === 'QuotaExceededError');
}
