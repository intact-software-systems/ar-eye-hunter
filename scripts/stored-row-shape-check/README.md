# Stored-row shape check

```repository-navigation-v1
{
  "version": 1,
  "entry": {
    "path": "scripts/stored-row-shape-check/check-stored-row-shapes.ts",
    "symbol": "runStoredRowShapeCheck"
  },
  "results": [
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

A review-time check of a pull request's changed range (D1134, D1135). It fails when a decoder of a
stored browser row changes and the store's version constant does not, unless the change carries a
review record that says why rows of the old shape still decode. #1195's `delivery.untilMs` and
#869's `copyCarriers` are the two changes it exists for: each changed the shape a buffered slot
must have, kept `AL_ADMISSION_SCHEMA_ID`, and left rows of the old shape undecodable for their
lifetime.

```sh
node scripts/stored-row-shape-check/check-stored-row-shapes.ts <base> <head>
npm run check:stored-row-shapes -- origin/main HEAD
```

`<base>` is the merge base the Release Gate resolves (`resolve-changed-review-range.mjs`). The check
reads both revisions from Git, never the working tree.

## What counts as a stored-row decoder

[`stored-row-shape-registry.json`](./stored-row-shape-registry.json) declares each store: the
source paths that hold its row decoders, the name pattern of its decoding primitives, and its
version constant. Today it declares one store, the browser's ALM IndexedDB database
(`packages/shared/alm/**` and the queue-box entry codec that encodes its `alm-work` rows), versioned
by `AL_ADMISSION_SCHEMA_ID`.

In a store's files, a decoder is a top-level declaration (a function, a `const`, or a class method)
that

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
  base and the head. A change of the constant passes every decoder of its store: the page's first
  open of a database of another schema empties it, so no row of the old shape is read.
- A review record passes one decoder at one shape. It is an entry of `reviews` in the registry:
  `decoder` (`path#name`), `shape` (the head shape the failure prints) and `reason` (why a row of
  the old shape still decodes, or why no such row can exist). A later change of that decoder
  changes its shape and fails again. An entry whose decoder no longer has that shape fails, once
  its file or the registry is in the range, so the next change replaces it.
- A decoder that is added or deleted passes: an added one reads no old row, and a deleted one reads
  none.

## What it cannot see

- Stores the registry does not declare: the browser credential, publication key and string
  persistence stores, every server row (Postgres and memory, which have no version constant), and
  stored AL envelopes, which `AL_MESSAGE_ENVELOPE_VERSION` guards.
- Behaviour outside the decoder's own file. A helper imported from another file and not named by
  the primitive pattern, a shared constant read by value, a type, or a change to the primitives'
  callers is not part of any shape.
- Whether a change is compatible. A reformatting the token text ignores passes; any other change,
  a rename of a local included, fails until a review record or a version change accompanies it.
- The writer side. A new build that writes a shape an old build's decoder refuses, read by an old
  tab of the same session, changes no decoder.
- A decoder renamed in the same change: the old name is deleted and the new one added, so neither
  is compared.
- A range the Release Gate skips: a draft, the deploy path, and a pull request labelled
  `skip-changed-gates`, as for the other changed-range checks.

## Where it runs

The Release Gate's `checks` lane runs it after the changed style and coupling checks, on the same
immutable range and under the same condition (`changed_repo_style_base` non-empty).
`packages/tests/repo/github-actions-runtime-governance.test.ts` pins the step. Its tests are
`packages/tests/repo/stored-row-shape-check/`, in `npm run test:repo-governance`.
