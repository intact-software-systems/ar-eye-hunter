import { createHash } from 'node:crypto';

/** What one game's page uses beyond the policy that every game page shares. */
export interface PageNeeds {
    /** Scanning an invitation's QR code. */
    readonly camera: boolean;
    /** Ajv turns each JSON Schema into a function in the page, which needs `'unsafe-eval'`. */
    readonly compilesSchemas: boolean;
    /** A model file holds its textures, and the loader reads each one back by a `blob:` address. */
    readonly unpacksTextures: boolean;
    /** The API that a page calls directly although its own origin relays the rest. Absent when it makes no such call. */
    readonly directApi?: string;
}

export interface PageHeadersInput {
    readonly needs: PageNeeds;
    /** The finished `index.html`. Its inline scripts and styles are allowed by their hash. */
    readonly html: string;
    /** Undefined when the page reaches the API through its own origin. */
    readonly apiBaseUrl: string | undefined;
}

export type PageHeaders = Readonly<Record<string, string>>;

/** Cloudflare promises to read this many rules of the file and ignores the rest. */
const MAX_RULES = 100;
const EVERY_ADDRESS = '/*';

const DENIED_FEATURES = [
    'accelerometer',
    'camera',
    'display-capture',
    'geolocation',
    'gyroscope',
    'hid',
    'idle-detection',
    'local-fonts',
    'magnetometer',
    'microphone',
    'midi',
    'payment',
    'publickey-credentials-get',
    'screen-wake-lock',
    'serial',
    'usb',
    'window-management',
    'xr-spatial-tracking'
];

export function computePageHeaders({ needs, html, apiBaseUrl }: PageHeadersInput): PageHeaders {
    return {
        'Content-Security-Policy': toContentSecurityPolicy({ needs, html, apiBaseUrl }),
        'Permissions-Policy': DENIED_FEATURES
            .map((feature) => `${feature}=${feature === 'camera' && needs.camera ? '(self)' : '()'}`)
            .join(', '),
        'Referrer-Policy': 'no-referrer',
        'Strict-Transport-Security': 'max-age=31536000',
        'X-Content-Type-Options': 'nosniff'
    };
}

/**
 * The built files that a browser may keep without asking again: those whose name carries a hash of their content. What
 * the page's HTML names comes first, because a build can have more files than Cloudflare reads rules.
 */
export function resolveKeptFiles(html: string, builtFiles: readonly string[]): readonly string[] {
    const hashed = builtFiles.filter((file) => file.startsWith('assets/'));
    return [
        ...hashed.filter((file) => html.includes(file)),
        ...hashed.filter((file) => !html.includes(file))
    ].slice(0, MAX_RULES - 1);
}

/**
 * What the page's host reads from the root of the published files: one rule for every address, then one for each kept
 * file. A wildcard would also keep the page's HTML, with which the host answers an address it does not know (D1511).
 */
export function toHeadersFile(headers: PageHeaders, keptFiles: readonly string[]): string {
    return [
        EVERY_ADDRESS,
        ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`),
        ...keptFiles.flatMap((file) => [`/${file}`, '  Cache-Control: public, max-age=31536000, immutable']),
        ''
    ].join('\n');
}

/** The headers that the file gives the answer to one address. */
export function toAddressHeaders(headersFile: string, address: string): PageHeaders {
    const rules = headersFile.split(/\n(?=\/)/u)
        .filter((rule) => [EVERY_ADDRESS, address].includes(rule.split('\n', 1)[0]));
    const lines = rules.join('\n').matchAll(/^ {2}([\w-]+): (.+)$/gmu);
    return Object.fromEntries(Array.from(lines, ([, name, value]) => [name, value]));
}

function toContentSecurityPolicy({ needs, html, apiBaseUrl }: PageHeadersInput): string {
    const directives = {
        'default-src': ['\'none\''],
        'script-src': [
            '\'self\'',
            ...toInlineHashes(html, 'script'),
            ...(needs.compilesSchemas ? ['\'unsafe-eval\''] : [])
        ],
        'style-src': ['\'self\'', ...toInlineHashes(html, 'style')],
        'img-src': ['\'self\'', 'blob:', 'data:'],
        'connect-src': [
            '\'self\'',
            ...toApiOrigins(apiBaseUrl),
            ...(needs.directApi ? [toHttpOrigin('The direct API', needs.directApi)] : []),
            ...(needs.unpacksTextures ? ['blob:'] : [])
        ],
        'manifest-src': ['\'self\''],
        'worker-src': ['\'self\''],
        'base-uri': ['\'none\''],
        'form-action': ['\'none\''],
        'frame-ancestors': ['\'none\'']
    };
    return Object.entries(directives).map(([name, sources]) => [name, ...sources].join(' ')).join('; ');
}

function toInlineHashes(html: string, tag: 'script' | 'style'): readonly string[] {
    const elements = html.matchAll(new RegExp(`<${tag}(?![^>]*\\ssrc=)[^>]*>([\\s\\S]*?)</${tag}>`, 'giu'));
    return [...elements].map(([, content]) => `'sha256-${createHash('sha256').update(content).digest('base64')}'`);
}

/** A page calls one API over HTTP and WebSocket on the same host. */
function toApiOrigins(apiBaseUrl: string | undefined): readonly string[] {
    if (!apiBaseUrl) {
        return [];
    }
    const origin = toHttpOrigin('VITE_RALLAR_API_BASE_URL', apiBaseUrl);
    return [origin, origin.replace(/^http/u, 'ws')];
}

function toHttpOrigin(name: string, address: string): string {
    const { host, origin, protocol } = new URL(address);
    if (!['http:', 'https:'].includes(protocol) || host.includes('*')) {
        throw new Error(`${name} must name one host over http or https, not ${address}`);
    }
    return origin;
}
