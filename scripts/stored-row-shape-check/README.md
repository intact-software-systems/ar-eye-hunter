# Stored-row shape check

```repository-navigation-v1
{
  "version": 1,
  "entry": {
    "path": "scripts/stored-row-shape-check/check-stored-row-shapes.ts",
    "symbol": "checkStoredRowShapes"
  },
  "results": [
    {
      "path": "scripts/stored-row-shape-check/read-stored-row-shape-findings.ts",
      "symbol": "readStoredRowShapeFindings"
    },
    {
      "path": "scripts/stored-row-shape-check/compute-stored-row-shapes.ts",
      "symbol": "computeStoredRowShapes"
    }
  ],
  "failures": [
    {
      "path": "scripts/stored-row-shape-check/compute-stored-row-shape-findings.ts",
      "symbol": "computeStoredRowShapeFindings"
    }
  ]
}
```

A review-time check of a pull request's changed range (D1134, D1137). It fails when a decoder of a
stored browser row changes and the store's version constant does not, unless the change carries a
review record that says why rows of the old shape still decode. #1195's `delivery.untilMs` and
#869's `copyCarriers` are the two changes it exists for: each changed the shape a buffered slot
must have, kept `AL_ADMISSION_SCHEMA_ID`, and left rows of the old shape undecodable for their
lifetime.

The review record is the building session's design, not the maintainer's ruling, and awaits one
(D1137): D1134's chosen option fails a decoder change without a version bump, and the record is a
second way to pass. The check also fails a field-level change of a row, for which D974 ruled "No
bump"; whether D1134 narrows D974 so is proposed in D1137 and awaits a ruling too.

```sh
node scripts/stored-row-shape-check/check-stored-row-shapes.ts <base> <head>
npm run check:stored-row-shapes -- origin/main HEAD
```

The check compares `<head>` with the merge base of `<base>` and `<head>`, so a base branch that
moved after the fork charges the head nothing. It reads both revisions from Git, never the working
tree.

## What counts as a stored-row decoder

[`stored-row-shape-registry.json`](./stored-row-shape-registry.json) declares each store: the
source paths that hold its row decoders, the name pattern of its decoding primitives, and its
version constant. Today it declares one store, the browser's ALM IndexedDB database
(`packages/shared/alm/**` and the queue-box entry codec that encodes its `alm-work` rows), versioned
by `AL_ADMISSION_SCHEMA_ID`.

In a store's files, a decoder is a top-level declaration (a function, a `const`, or a class method
or property) that

- is named by the primitive pattern, or calls a function the pattern names
  (`decodeALAdmissionRecord`, `decodeALAdmissionNumber`, …, `decodeStoredResourceEntry…`); or
- is a `const` that some decoder of the store, in any file, passes into `decodeALAdmissionRecord`
  (a field list such as `AL_INBOUND_BUFFERED_SLOT_FIELDS`).

A decoder's shape is the token text of the declaration together with every top-level declaration of
its own file that it reaches by name, transitively: whitespace, comments and trailing commas do not
count. The check compares each decoder's shape at the base and the head of every changed file of the
store; a decoder moved to another changed file keeps its name and is compared there.

## When it fails, and when it passes

- A decoder whose shape changed fails when the store's version constant has the same value at the
  base and the head. A change of the constant passes every decoder of its store: a page's first
  open of a browser database of another schema empties it. It does not empty the server's: the same
  decoders read the server's PostgreSQL ALM rows
  (`packages/shared-server/al-runtime/postgres/p-sql-admission-mutation-collector.ts`, through
  `p-sql-admission-work-backend.ts`), which no browser schema change empties, so a server row of the
  old shape can still be read after a version change.
- The head must declare the version constant in the registry's file. A constant renamed or moved,
  or its file deleted, fails as `stored-row-shape.version-missing`, whatever else changed.
- A file Git cannot read at either revision fails as `stored-row-shape.read-failed`; only a path the
  revision's tree has no entry for reads as absent. A registry at the head that is not JSON, or does
  not decode, fails as `stored-row-shape.registry-invalid`.
- A review record passes one decoder at one shape (as built; awaits a ruling, D1137). It is an entry of `reviews` in the registry:
  `decoder` (`path#name`), `shape` (the head shape the failure prints) and `reason` (why a row of
  the old shape still decodes, or why no such row can exist). A later change of that decoder
  changes its shape and fails again. An entry whose decoder no longer has that shape fails, once
  its file or the registry is in the range, so the next change replaces it.
- A decoder that is added or deleted passes: an added one reads no old row, and a deleted one reads
  none.

## What it cannot see

- Stores the registry does not declare: the browser credential, publication key and string
  persistence stores, every server row (Postgres and memory, which have no version constant), and
  stored AL envelopes, which `AL_MESSAGE_ENVELOPE_VERSION` guards. Among them the CRDT IndexedDB
  store (`packages/shared-web/browser/crdt/browser-crdt-local-store.ts`, database `rallar-crdt` at
  :25), for which neither its database name nor `RALLAR_CRDT_PROTOCOL_VERSION`
  (`packages/shared/crdt/crdt-types.ts`) is declared as a version, and Rallar Data, whose envelope
  decoder (`decodeRallarDataEnvelope`,
  `packages/shared-web/browser/data/rallar-data-persistence-provider.ts:61-80`) no primitive pattern
  names.
- A decoder moved outside its store's paths. Its old file reads as deleting it, and a deleted
  decoder passes.
- A decoder of the store that calls only an in-store decoder the pattern does not name, such as
  `decodeALOutboundMessageVersion` (`al-admission-value-validation.ts`) or `decodeALInboundPlan`
  (`decode-al-inbound-plan.ts`), and is not itself named by it: it is not a decoder, so its change
  is not compared.
- Behaviour outside the decoder's own file. A helper imported from another file and not named by
  the primitive pattern, a shared constant read by value, a type, or a change to the primitives'
  callers is not part of any shape.
- Whether a change is compatible. A reformatting the token text ignores passes; any other change,
  a rename of a local included, fails until a review record or a version change accompanies it.
- The writer side. A new build that writes a shape an old build's decoder refuses, read by an old
  tab of the same session, changes no decoder.
- A decoder renamed in the same change: the old name is deleted and the new one added, so neither
  is compared.
- The deploy path, which has no pull request base.

## Where it runs

On every pull request, draft or ready. The Branch Release Gate's `draft-checks` job runs it on a
draft, from the pull request's base and head, so an author sees a failure before ready. The Release
Gate's `checks` lane runs it on a ready pull request, after the changed style and coupling checks,
under its own condition (`pull_request_base` non-empty): the `skip-changed-gates` label, which
clears `changed_repo_style_base` for the two changed-range checks, does not turn it off. The deploy
path passes no `pull_request_base` and skips it.
`packages/tests/repo/github-actions-runtime-governance.test.ts` pins both steps. Its tests are
`packages/tests/repo/stored-row-shape-check/`, in `npm run test:repo-governance`.
