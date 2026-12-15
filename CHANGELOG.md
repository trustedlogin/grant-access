# Changelog

All notable changes to `@trustedlogin/grant-access`. Versions follow [Semantic Versioning](https://semver.org).

## 1.0.4 on December 15, 2026

- Fixed: with the popup blocked, a tab opened for one address that replied after its attempt ended (the address was edited, `reset()` was called, the field left the page, or Grant Access was clicked again) could have its key saved with a different address on the same domain. Each tab now stays with the address its link opened.
- Fixed: after the site address was edited, a late error from the old address's tab showed the box to paste a key again, so a key for the old address could be saved with the new one.
- Fixed: setting `value` to a different address left the box to paste a key for the old address on screen. Setting a value with a key now hides the box.
- Fixed: when the site address changed without the customer typing (autofill or page code), a key pasted into the box could be saved with the new address. The box now takes a key only for the address it was shown for.

## 1.0.3 on December 14, 2026

- Fixed: when the popup was blocked and the customer edited or cleared the site address while the grant tab was open, the key could be saved with the wrong address, or Revoke Access could fail. The key is now saved with the address its tab was opened for, and that address shows in the box.
- Fixed: editing the site address now hides the box to paste a key, so a key from the old address cannot be saved with the new one. Click Grant Access again for the new address.
- Fixed: a reply from a tab opened by an earlier link (one replaced by the next click, cancelled, or from a field that left the page) could be taken by another attempt for a different address on the same domain. The field now asks for the key instead.
- Fixed: a page that calls `reset()` or sets `value` from a `grant-error` or `revoked` listener no longer has its change undone by the element.
- Docs: the React example logs the site address, not the access key, and the error table describes grant and revoke separately.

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
