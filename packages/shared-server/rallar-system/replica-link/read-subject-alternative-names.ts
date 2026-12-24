/** The subject alternative names of a certificate, without their kind: `IP Address:10.0.0.2, DNS:a.test` gives both values. */
export function readSubjectAlternativeNames(subjectAlternativeNames: string | undefined): readonly string[] {
    return (subjectAlternativeNames ?? '')
        .split(', ')
        .map((entry) => entry.slice(entry.indexOf(':') + 1))
        .filter((name) => name.length > 0);
}
