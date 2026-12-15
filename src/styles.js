/**
 * Shadow DOM styles for `<trustedlogin-grant>`.
 *
 * Restyle it from outside with the `--tl-grant-*` custom properties, or with
 * `trustedlogin-grant::part( <name> )` for the parts listed in the README.
 */
export const STYLES = `
:host {
	display: block;
	font: var(--tl-grant-font, inherit);
	color: var(--tl-grant-text, inherit);
}
:host([hidden]) {
	display: none;
}
* {
	box-sizing: border-box;
}
.box {
	display: grid;
	gap: var(--tl-grant-gap, 0.5rem);
}
.row {
	display: flex;
	flex-wrap: wrap;
	gap: var(--tl-grant-gap, 0.5rem);
	align-items: stretch;
}
label {
	font-weight: var(--tl-grant-label-weight, 600);
}
input {
	flex: 1 1 14rem;
	min-width: 0;
	padding: var(--tl-grant-input-padding, 0.5rem 0.75rem);
	font: inherit;
	color: inherit;
	background: var(--tl-grant-input-bg, #fff);
	border: 1px solid var(--tl-grant-border, #8c8f94);
	border-radius: var(--tl-grant-radius, 4px);
}
input:focus-visible,
button:focus-visible,
a:focus-visible {
	outline: 2px solid var(--tl-grant-focus, #2271b1);
	outline-offset: 2px;
}
input[aria-invalid="true"] {
	border-color: var(--tl-grant-error, #b32d2e);
}
input[readonly] {
	background: var(--tl-grant-input-readonly-bg, #f6f7f7);
}
button {
	flex: 0 0 auto;
	padding: var(--tl-grant-button-padding, 0.5rem 1rem);
	font: inherit;
	font-weight: 600;
	color: var(--tl-grant-button-text, #fff);
	background: var(--tl-grant-button-bg, #1b2b59);
	border: 1px solid transparent;
	border-radius: var(--tl-grant-radius, 4px);
	cursor: pointer;
}
button:disabled {
	opacity: 0.6;
	cursor: not-allowed;
}
:host([state="granting"]) .grant,
:host([state="revoking"]) .grant {
	cursor: progress;
}
:host([state="granted"]) .grant {
	color: var(--tl-grant-revoke-text, #b32d2e);
	background: var(--tl-grant-revoke-bg, #fff);
	border-color: currentColor;
}
.status {
	margin: 0;
	color: var(--tl-grant-success, #00703c);
}
.status:empty {
	display: none;
}
.error {
	margin: 0;
	color: var(--tl-grant-error, #b32d2e);
}
.fallback,
.hint {
	margin: 0;
}
.manual {
	display: grid;
	gap: var(--tl-grant-gap, 0.5rem);
	padding: var(--tl-grant-manual-padding, 0.75rem);
	border: 1px dashed var(--tl-grant-border, #8c8f94);
	border-radius: var(--tl-grant-radius, 4px);
}
.manual .secondary {
	color: var(--tl-grant-secondary-text, #1b2b59);
	background: var(--tl-grant-secondary-bg, #f0f0f1);
	border-color: var(--tl-grant-border, #8c8f94);
}
[hidden] {
	display: none !important;
}
`;
