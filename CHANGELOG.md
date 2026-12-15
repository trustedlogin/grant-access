# Changelog

All notable changes to `@trustedlogin/grant-access`. Versions follow [Semantic Versioning](https://semver.org).

## 1.0.2 on December 14, 2026

- Published from GitHub Actions with provenance, so npm shows which commit and workflow built each file. No code changes.

## 1.0.1 on December 14, 2026

- Fixed: with two fields on one page for two WordPress installs on the same domain, both with their popups blocked, a reply from a tab one field had stopped waiting for could be stored with the other field's address. The other field now shows the box to paste the key.

## 1.0.0 on December 14, 2026

First release.

- `<trustedlogin-grant>`: a Grant Access button for any support form. The customer types their site address, approves access in a popup on their own site, and the form gets the access key in a hidden input.
- `GrantFlow`, for forms that draw their own fields.
- Works in plain HTML and in React, Svelte, Vue and other frameworks.
- Finds the WordPress folder when WordPress is installed in a subfolder or in its own folder.
- On an address with a path that could be a page (`example.com/pricing`), tries the site root next when the window there gets no reply.
- Works on pages with a strict Content Security Policy, including pages that enforce Trusted Types.
- Types for TypeScript, and a source map for each built file.
