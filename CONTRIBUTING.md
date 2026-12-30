# Contributing to Cloudlake

Start with [the development guide](docs/developing.md). Run tests against a
local Cloudlake and synthetic data. Report the package versions, test case and
expected behaviour with anything that depends on a particular Studio release.

## Sources and tests

Use public specifications, open-source packages with compatible terms and
published test suites. Link to documentation rather than copying its prose.
Cite the exact upstream version, licence, files and changes for borrowed code.
Keep upstream headers and notices, including notices for translations and ports.

Do not use Sanity's hosted service to develop, test, benchmark or record behaviour
for Cloudlake. Do not send customer credentials, private schemas, API responses,
production exports, screenshots of private projects or client assets. For import
tests, create a local dataset with invented records and use a local export.

These are contribution guidelines. They do not add restrictions to the MIT licence.

## Before submitting

- Confirm you can license your original contribution under the project's MIT
  licence. Identify any employer, client or third-party rights that need approval.
- Keep generated code, lockfiles, changed notices and their source together.
  Check the [distribution guide](docs/licensing.md) after dependency changes.
- Run the relevant tests and describe what you verified. Keep reports free of
  tokens, access links, cookies and personal data.
