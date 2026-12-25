import type { X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';

/**
 * Whether a certificate names the host of a `wss:` address: the one name check of a link, made by a process of
 * itself at its start, by the dialing end during TLS and by the verifier of both ends. DNS names compare without
 * regard to letter case and IP addresses by value, so `::1` is `0:0:0:0:0:0:0:1`. Only the subject alternative
 * names count: a wildcard name and the subject's common name do not. A host that starts with a dot is refused:
 * OpenSSL would take it for any host below that domain.
 */
export function isCertificateForAddress(certificate: X509Certificate, address: string): boolean {
    if (!URL.canParse(address)) {
        return false;
    }
    const host = toHost(address);
    if (host.startsWith('.')) {
        return false;
    }
    const name = isIP(host) === 0
        ? certificate.checkHost(host, { subject: 'never', wildcards: false })
        : certificate.checkIP(host);
    return name !== undefined;
}

/** The host of an address, without the brackets a URL puts around an IPv6 address. */
export function toHost(address: string): string {
    return new URL(address).hostname.replace(/^\[(.+)\]$/u, '$1');
}
