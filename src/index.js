import { TrustedLoginGrantElement } from './element.js';

export {
	DEFAULT_DISCOVERY_TIMEOUT,
	DEFAULT_REVOKE_TIMEOUT,
	GrantFlow,
	KEY_SEPARATOR,
	MESSAGE_TYPES,
	buildAccessUrl,
	discoverSiteUrl,
	lookupSiteUrl,
	formatValue,
	isPlausibleSiteUrl,
	isValidSiteUrl,
	normalizeSiteUrl,
	parseValue,
	toOrigin,
	toSiteBase,
} from './flow.js';
export { DEFAULT_STRINGS } from './strings.js';
export { TrustedLoginGrantElement };

export const TAG_NAME = 'trustedlogin-grant';

/**
 * Register the element. Importing this module already registers it as
 * `<trustedlogin-grant>`; call this to register it under another name too.
 *
 * @param {string} [tagName] The custom element name.
 *
 * @return {boolean} True when the name is registered after the call.
 */
export function defineTrustedLoginGrant( tagName = TAG_NAME ) {
	if ( 'undefined' === typeof customElements ) {
		return false;
	}

	if ( ! customElements.get( tagName ) ) {
		// One class can be registered under only one name.
		const elementClass = TAG_NAME === tagName ? TrustedLoginGrantElement : class extends TrustedLoginGrantElement {};

		customElements.define( tagName, elementClass );
	}

	return true;
}

defineTrustedLoginGrant();
