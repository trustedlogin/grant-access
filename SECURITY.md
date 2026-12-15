# Security

Please report a security problem privately, not in a public issue:

- Use **Report a vulnerability** on this repository's [Security tab](https://github.com/trustedlogin/grant-access/security), or
- Email admin@trustedlogin.com.

Include the version, the steps to reproduce it and what an attacker could do.

## Checking what you install

Each version on npm is published from this repository by GitHub Actions, with [provenance](https://docs.npmjs.com/generating-provenance-statements) that links it to the commit it was built from. `npm audit signatures` checks it.

The `<script>` tag in the README includes an `integrity` hash, so a browser refuses the file if the CDN serves anything else.
