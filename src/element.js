import {
	DEFAULT_REVOKE_TIMEOUT,
	GrantFlow,
	formatValue,
	isPlausibleSiteUrl,
	isValidSiteUrl,
	normalizeSiteUrl,
	parseValue,
	toSiteBase,
} from './flow.js';
import { DEFAULT_STRINGS, stringAttribute } from './strings.js';
import { STYLES } from './styles.js';

// Lets the module load where HTMLElement does not exist (server rendering);
// the element is only defined in a browser.
const BaseElement = /** @type {typeof HTMLElement} */ ( 'undefined' === typeof HTMLElement ? class {} : HTMLElement );

const STRING_ATTRIBUTES = Object.keys( DEFAULT_STRINGS ).map( stringAttribute );

// One shared stylesheet for every element, where the browser supports it.
// Pages with a strict Content Security Policy (no 'unsafe-inline' styles)
// allow constructed stylesheets but block <style> elements.
let sharedSheet = null;

function adoptStyles( root ) {
	const canAdopt = 'undefined' !== typeof CSSStyleSheet
		&& 'adoptedStyleSheets' in root
		&& 'function' === typeof CSSStyleSheet.prototype.replaceSync;

	if ( canAdopt ) {
		try {
			if ( ! sharedSheet ) {
				sharedSheet = new CSSStyleSheet();
				sharedSheet.replaceSync( STYLES );
			}

			root.adoptedStyleSheets = [ sharedSheet ];

			return;
		} catch ( e ) {
			// Fall through to a <style> element.
		}
	}

	const style = document.createElement( 'style' );

	style.textContent = STYLES;
	root.append( style );
}

/**
 * Create an element.
 *
 * @param {string}                         tag        The tag name.
 * @param {Object<string, string|boolean>} [attrs]    Attributes; `true` adds one with no value.
 * @param {Array<Node>}                    [children] Child nodes.
 *
 * @return {HTMLElement}
 */
function h( tag, attrs = {}, children = [] ) {
	const el = document.createElement( tag );

	Object.keys( attrs ).forEach( ( name ) => {
		el.setAttribute( name, true === attrs[ name ] ? '' : attrs[ name ] );
	} );

	el.append( ...children );

	return el;
}

/**
 * Whether a boolean attribute is on. Present means on, except the literal
 * value "false": some frameworks write `disabled="false"` for a false prop.
 *
 * @param {Element} el   The element.
 * @param {string}  name The attribute.
 *
 * @return {boolean}
 */
function booleanAttribute( el, name ) {
	const value = el.getAttribute( name );

	return null !== value && 'false' !== value.trim().toLowerCase();
}

// Properties a framework may set before the element is defined. They land
// on the plain element and hide the class's accessors, so they are read back
// in connectedCallback().
const UPGRADE_PROPERTIES = [ 'strings', 'value', 'disabled', 'debug', 'name', 'namespace', 'vendor' ];

// Access keys are 64 lowercase hex characters in every language.
const KEY_PLACEHOLDER = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

/**
 * The element's controls, built with DOM calls rather than an HTML string:
 * a page that enforces Trusted Types rejects any string written to
 * innerHTML, even a fixed one.
 *
 * @return {HTMLElement}
 */
function buildTemplate() {
	return h( 'div', { class: 'box', part: 'container' }, [
		h( 'label', { part: 'label', for: 'site-url' } ),
		h( 'div', { class: 'row', part: 'row' }, [
			h( 'input', { part: 'input', id: 'site-url', type: 'url', inputmode: 'url', autocomplete: 'url', spellcheck: 'false' } ),
			h( 'button', { part: 'button', class: 'grant', type: 'button', disabled: true } ),
		] ),
		h( 'p', { part: 'status', class: 'status', role: 'status', 'aria-live': 'polite' } ),
		h( 'p', { part: 'error', class: 'error', role: 'alert', hidden: true } ),
		h( 'p', { part: 'fallback', class: 'fallback', hidden: true }, [
			h( 'a', { part: 'fallback-link', target: '_blank', rel: 'opener' } ),
		] ),
		h( 'div', { part: 'manual', class: 'manual', hidden: true }, [
			h( 'label', { part: 'manual-label', for: 'manual-key' } ),
			h( 'p', { part: 'manual-hint', class: 'hint', id: 'manual-hint' } ),
			h( 'div', { class: 'row' }, [
				h( 'input', { part: 'manual-input', id: 'manual-key', type: 'text', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'manual-hint', placeholder: KEY_PLACEHOLDER } ),
				h( 'button', { part: 'manual-button', class: 'secondary', type: 'button' } ),
			] ),
		] ),
	] );
}

/**
 * `<trustedlogin-grant>`: a site URL box and a Grant Access button that run
 * the TrustedLogin grant flow and store the result in a hidden form input.
 *
 * Attributes: `namespace` (required), `name`, `value`, `vendor`, `form`,
 * `disabled`, `revoke-timeout`, `debug`, and `text-*` for each label.
 *
 * Events (bubbling, composed): `granted`, `revoked`, `grant-error`, `change`.
 */
export class TrustedLoginGrantElement extends BaseElement {
	static get observedAttributes() {
		return [ 'namespace', 'name', 'form', 'vendor', 'disabled', 'revoke-timeout', 'debug', ...STRING_ATTRIBUTES ];
	}

	constructor() {
		super();

		this._strings      = {};
		this._siteUrl      = '';
		this._accessKey    = '';
		this._state        = 'idle';
		this._flow         = null;
		this._hidden       = null;
		this._started      = false;
		this._errorCode    = '';
		this._errorCount   = 0;
		this._fallbackType = 'grant';

		const root = this.attachShadow( { mode: 'open' } );

		adoptStyles( root );
		root.append( buildTemplate() );

		this._ui = {
			label:        root.querySelector( '[part="label"]' ),
			input:        root.querySelector( '[part="input"]' ),
			button:       root.querySelector( '[part="button"]' ),
			status:       root.querySelector( '[part="status"]' ),
			error:        root.querySelector( '[part="error"]' ),
			fallback:     root.querySelector( '[part="fallback"]' ),
			fallbackLink: root.querySelector( '[part="fallback-link"]' ),
			manual:       root.querySelector( '[part="manual"]' ),
			manualLabel:  root.querySelector( '[part="manual-label"]' ),
			manualHint:   root.querySelector( '[part="manual-hint"]' ),
			manualInput:  root.querySelector( '[part="manual-input"]' ),
			manualButton: root.querySelector( '[part="manual-button"]' ),
		};

		this._ui.input.addEventListener( 'input', () => {
			this._retireManualKeyEntry();
			this._syncButton();
		} );
		this._ui.input.addEventListener( 'blur', () => this._syncButton() );
		this._ui.input.addEventListener( 'keydown', ( event ) => {
			if ( 'Enter' === event.key ) {
				event.preventDefault();
				this._onButton();
			}
		} );
		this._ui.button.addEventListener( 'click', () => this._onButton() );

		this._ui.fallbackLink.addEventListener( 'click', () => {
			// The new tab still reports back through window.opener; hide the
			// warning once the customer has acted on it. Leave a newer
			// error, including a newer blocked notice.
			const shown = this._errorCount;

			setTimeout( () => {
				if ( shown === this._errorCount && 'popup-blocked' === this._errorCode ) {
					this._clearError();
				}
			}, 500 );
		} );

		this._ui.manualButton.addEventListener( 'click', () => this._applyManualKey() );
		this._ui.manualInput.addEventListener( 'keydown', ( event ) => {
			if ( 'Enter' === event.key ) {
				event.preventDefault();
				this._applyManualKey();
			}
		} );

		this._renderStrings();
	}

	connectedCallback() {
		this._upgradeProperties();
		this._ensureHiddenInput();

		if ( ! this._flow ) {
			this._flow = new GrantFlow( {
				namespace:     this.getAttribute( 'namespace' ) || '',
				onEvent:       ( type, detail ) => this._onFlowEvent( type, detail ),
				revokeTimeout: this._revokeTimeout(),
				debug:         () => this.debug,
			} );

			// The address where the site answered, kept from the flow torn
			// down when the element was last removed.
			if ( this._learnedSite && this._accessKey ) {
				this._flow.setSite( this._siteUrl );

				if ( this._flow.siteBase === this._learnedSite.siteBase ) {
					this._flow.wordpressUrl = this._learnedSite.wordpressUrl;
				}
			}

			this._learnedSite = null;
		}

		if ( ! this._started ) {
			this._started = true;

			if ( undefined !== this._pendingValue ) {
				const pending = this._pendingValue;

				this._pendingValue = undefined;
				this.value = pending;
			} else if ( this.hasAttribute( 'value' ) ) {
				this.value = this.getAttribute( 'value' );
			}
		}

		this._setState( this._state );
		this._renderStrings();
		this._syncDisabled();
	}

	/**
	 * Read back properties set on the element before it was defined, so the
	 * class's accessors handle them.
	 */
	_upgradeProperties() {
		for ( const prop of UPGRADE_PROPERTIES ) {
			if ( Object.prototype.hasOwnProperty.call( this, prop ) ) {
				const value = this[ prop ];

				delete this[ prop ];
				this[ prop ] = value;
			}
		}
	}

	disconnectedCallback() {
		// Frameworks sometimes move an element (remove, then insert again in
		// the same task). Only tear down when it stays out of the page, so a
		// move does not close the customer's popup.
		Promise.resolve().then( () => {
			if ( ! this.isConnected && this._flow ) {
				this._learnedSite = this._flow.wordpressUrl ? { siteBase: this._flow.siteBase, wordpressUrl: this._flow.wordpressUrl } : null;
				this._flow.destroy();
				this._flow = null;

				// Nothing can finish the grant or revoke now. Put the field
				// back to a usable state for when it is inserted again.
				this._settle();
			}
		} );
	}

	attributeChangedCallback( name ) {
		if ( 'namespace' === name && this._flow ) {
			this._flow.namespace = this.getAttribute( 'namespace' ) || '';
		} else if ( 'name' === name || 'form' === name ) {
			this._syncHiddenInputAttributes();
		} else if ( 'disabled' === name ) {
			this._syncDisabled();
		} else if ( 'revoke-timeout' === name && this._flow ) {
			this._flow.revokeTimeout = this._revokeTimeout();
		} else if ( 'vendor' === name || name.startsWith( 'text-' ) ) {
			this._renderStrings();
		}
	}

	/**
	 * The value the form submits: `<site URL> 🔗 <access key>`, the site URL
	 * alone after a revoke, or an empty string before any grant.
	 *
	 * @return {string}
	 */
	get value() {
		return this._hidden ? this._hidden.value : this._valueFromState();
	}

	/**
	 * Restore a stored value, for example when a form is shown again after a
	 * validation error. A value with a key shows the granted state. Fires no
	 * events.
	 *
	 * @param {string} value A value in the stored format.
	 */
	set value( value ) {
		// Before the first connect, wait: the hidden input and flow do not
		// exist yet, and a `value` attribute must not win over this.
		if ( ! this._started ) {
			this._pendingValue = null == value ? '' : String( value );
		}

		// A new value replaces a grant or revoke in progress: stop it, so a
		// late reply cannot put an old key back.
		if ( this._started && this._flow ) {
			const busy = 'granting' === this._state || 'revoking' === this._state;

			if ( busy || this._flow.flowActive ) {
				this._flow.cancel();
				this._pendingSiteUrl = '';
				this._clearError();
				this._hideManualKeyEntry();
			}
		}

		const { siteUrl, accessKey } = parseValue( value );

		this._siteUrl          = siteUrl;
		this._accessKey        = accessKey;
		this._ui.input.value   = siteUrl;
		this._hasStoredValue   = '' !== siteUrl;

		// A key box left by an ended attempt takes a key for that attempt's
		// address only, and a stored key needs no box at all.
		if ( this._started && accessKey ) {
			this._hideManualKeyEntry();
		} else if ( this._started ) {
			this._retireManualKeyEntry();
		}

		if ( accessKey && this._flow ) {
			this._flow.setSite( siteUrl );
		}

		this._writeValue();
		this._setState( accessKey ? 'granted' : 'idle' );
		this._renderStrings();
		this._syncButton();
	}

	/** @return {boolean} Whether the field is turned off. */
	get disabled() {
		return booleanAttribute( this, 'disabled' );
	}

	/**
	 * Turn the field off or on. Sets or removes the `disabled` attribute, so
	 * `disabled={false}` in a framework turns it on.
	 *
	 * @param {boolean} disabled
	 */
	set disabled( disabled ) {
		this._setBooleanAttribute( 'disabled', disabled );
	}

	/** @return {boolean} Whether dropped messages are logged. */
	get debug() {
		return booleanAttribute( this, 'debug' );
	}

	/** @param {boolean} debug Log dropped messages to the console. */
	set debug( debug ) {
		this._setBooleanAttribute( 'debug', debug );
	}

	/** @return {string} The name the hidden input submits under. */
	get name() {
		return this.getAttribute( 'name' ) || 'trustedlogin';
	}

	/** @param {string} name The form field name. */
	set name( name ) {
		this._setStringAttribute( 'name', name );
	}

	/** @return {string} The vendor namespace. */
	get namespace() {
		return this.getAttribute( 'namespace' ) || '';
	}

	/** @param {string} namespace The vendor namespace. */
	set namespace( namespace ) {
		this._setStringAttribute( 'namespace', namespace );
	}

	/** @return {string} The vendor name shown in the granted message. */
	get vendor() {
		return this.getAttribute( 'vendor' ) || '';
	}

	/** @param {string} vendor The vendor name. */
	set vendor( vendor ) {
		this._setStringAttribute( 'vendor', vendor );
	}

	// Writes an empty value, so an earlier `="false"` does not keep it off.
	_setBooleanAttribute( attribute, on ) {
		if ( on ) {
			this.setAttribute( attribute, '' );
		} else {
			this.removeAttribute( attribute );
		}
	}

	_setStringAttribute( attribute, value ) {
		if ( null == value || false === value ) {
			this.removeAttribute( attribute );
		} else {
			this.setAttribute( attribute, String( value ) );
		}
	}

	/** @return {string} The site URL the key was granted for. */
	get siteUrl() {
		return this._siteUrl;
	}

	/**
	 * Not named `accessKey`: that is HTMLElement's keyboard shortcut.
	 *
	 * @return {string} The access key, or an empty string.
	 */
	get grantKey() {
		return this._accessKey;
	}

	/** @return {'idle'|'granting'|'granted'|'revoking'} Where the grant is. */
	get state() {
		return this._state;
	}

	/** @return {Object} The label overrides set through this property. */
	get strings() {
		return { ...this._strings };
	}

	/**
	 * Override labels. Takes any DEFAULT_STRINGS keys; others are ignored.
	 * Wins over `text-*` attributes.
	 *
	 * @param {Object} strings Label overrides.
	 */
	set strings( strings ) {
		this._strings = strings && 'object' === typeof strings ? { ...strings } : {};
		this._renderStrings();
	}

	/**
	 * Clear the site URL, key and messages, and stop any grant or revoke in
	 * progress (its popup closes and later replies are ignored). Does not
	 * revoke access on the customer's site.
	 */
	reset() {
		if ( this._flow ) {
			this._flow.cancel();
		}

		this._revoked        = false;
		this._pendingSiteUrl = '';
		this._clearError();
		this._hideManualKeyEntry();
		this.value = '';
	}

	/**
	 * @param {string} key A DEFAULT_STRINGS key.
	 *
	 * @return {string} The label to show.
	 */
	text( key ) {
		if ( 'string' === typeof this._strings[ key ] ) {
			return this._strings[ key ];
		}

		const attribute = this.getAttribute( stringAttribute( key ) );

		if ( null !== attribute ) {
			return attribute;
		}

		return DEFAULT_STRINGS[ key ] || '';
	}

	_revokeTimeout() {
		const ms = parseInt( this.getAttribute( 'revoke-timeout' ), 10 );

		return ms > 0 ? ms : DEFAULT_REVOKE_TIMEOUT;
	}

	_ensureHiddenInput() {
		if ( this._hidden && this._hidden.parentNode === this ) {
			return;
		}

		let hidden = null;

		for ( const child of this.children ) {
			if ( 'INPUT' === child.tagName && child.hasAttribute( 'data-trustedlogin-value' ) ) {
				hidden = child;
				break;
			}
		}

		if ( ! hidden ) {
			hidden = this.ownerDocument.createElement( 'input' );
			hidden.type = 'hidden';
			hidden.setAttribute( 'data-trustedlogin-value', '' );
			this.appendChild( hidden );
		}

		this._hidden = hidden;
		this._syncHiddenInputAttributes();
		this._writeValue();
	}

	_syncHiddenInputAttributes() {
		if ( ! this._hidden ) {
			return;
		}

		this._hidden.name = this.getAttribute( 'name' ) || 'trustedlogin';

		const form = this.getAttribute( 'form' );

		if ( form ) {
			this._hidden.setAttribute( 'form', form );
		} else {
			this._hidden.removeAttribute( 'form' );
		}
	}

	_valueFromState() {
		if ( this._accessKey ) {
			return formatValue( this._siteUrl, this._accessKey );
		}

		// Before any grant the value is empty; after a revoke it is the URL.
		return this._hasStoredValue ? this._siteUrl : '';
	}

	_writeValue() {
		if ( ! this._hidden ) {
			return;
		}

		// Turbo, htmx, Livewire or a framework's hydration can remove light
		// DOM children. Put the input back so the form still submits it.
		if ( this.isConnected && this._hidden.parentNode !== this ) {
			this.appendChild( this._hidden );
		}

		this._hidden.value = this._valueFromState();
	}

	_setState( state ) {
		this._state = state;

		if ( this.isConnected ) {
			this.setAttribute( 'state', state );
		}

		const busy = 'granting' === state || 'revoking' === state;

		this._ui.input.readOnly = busy || 'granted' === state;
		this._ui.button.disabled = busy || this.disabled;
		this.shadowRoot.querySelector( '.box' ).setAttribute( 'aria-busy', busy ? 'true' : 'false' );

		this._renderStrings();
	}

	/**
	 * Back to a resting state after a flow stops without a final reply.
	 */
	_settle() {
		this._setState( this._accessKey ? 'granted' : 'idle' );
		this._syncButton();
	}

	_syncDisabled() {
		const disabled = this.disabled;

		this._ui.input.disabled        = disabled;
		this._ui.manualInput.disabled  = disabled;
		this._ui.manualButton.disabled = disabled;
		this._syncButton();
	}

	_syncButton() {
		if ( this.disabled ) {
			this._ui.button.disabled = true;

			return;
		}

		if ( 'granting' === this._state || 'revoking' === this._state ) {
			this._ui.button.disabled = true;

			return;
		}

		if ( 'granted' === this._state ) {
			this._ui.button.disabled = false;

			return;
		}

		const raw       = this._ui.input.value;
		const plausible = isPlausibleSiteUrl( raw );

		this._ui.button.disabled = ! plausible;

		// Flag the box only once something was typed.
		const flagged = ! plausible && '' !== raw.trim();

		this._ui.input.setAttribute( 'aria-invalid', flagged ? 'true' : 'false' );
	}

	_renderStrings() {
		const ui = this._ui;

		ui.label.textContent         = this.text( 'siteUrlLabel' );
		ui.input.placeholder         = this.text( 'placeholder' );
		ui.fallbackLink.textContent  = this.text( 'revoke' === this._fallbackType ? 'openManuallyRevoke' : 'openManually' );
		ui.manualLabel.textContent   = this.text( 'manualKeyLabel' );
		ui.manualHint.textContent    = this.text( 'manualKeyHint' );
		ui.manualButton.textContent  = this.text( 'manualKeySubmit' );

		const buttonText = {
			idle:     'grantAccess',
			granting: 'granting',
			granted:  'revokeAccess',
			revoking: 'revoking',
		};

		ui.button.textContent = this.text( buttonText[ this._state ] || 'grantAccess' );

		if ( 'granted' === this._state || 'revoking' === this._state ) {
			const vendor = this.getAttribute( 'vendor' ) || this.text( 'vendorName' );

			ui.status.textContent = this.text( 'hasAccessToSite' )
				.replace( '[vendor]', vendor )
				.replace( '[login_site]', this._flow && this._flow.siteBase ? this._flow.siteBase : this._siteUrl );
		} else if ( 'idle' === this._state && this._revoked ) {
			ui.status.textContent = this.text( 'accessRevoked' );
		} else {
			ui.status.textContent = '';
		}
	}

	_onButton() {
		if ( this.disabled || ! this._flow ) {
			return;
		}

		if ( 'granting' === this._state || 'revoking' === this._state ) {
			// A second click focuses the popup that is already open.
			this._flow.open( 'granting' === this._state ? 'grant' : 'revoke' );

			return;
		}

		this._clearError();
		this._hideManualKeyEntry();

		const raw = this._normalizeInput();

		if ( ! isValidSiteUrl( raw ) ) {
			this._ui.input.setAttribute( 'aria-invalid', 'true' );
			this._showError( 'invalid-url', this.text( 'invalidUrl' ) );

			return;
		}

		this._ui.input.setAttribute( 'aria-invalid', 'false' );

		const revoke = 'granted' === this._state;

		if ( ! revoke ) {
			this._pendingSiteUrl = raw;
		}

		this._revoked = false;
		this._flow.setSite( revoke ? this._siteUrl || raw : raw );
		this._setState( revoke ? 'revoking' : 'granting' );
		this._flow.open( revoke ? 'revoke' : 'grant' );
	}

	/**
	 * Each branch finishes its own writes before it dispatches an event, so
	 * a listener that calls reset() or sets the value has the last word.
	 */
	_onFlowEvent( type, detail ) {
		switch ( type ) {
			case 'message':
				this._clearError();
				break;

			case 'granted':
				this._hideManualKeyEntry();
				this._grant( this._pendingSiteUrl || this._ui.input.value.trim(), detail.key, 'popup' );
				break;

			case 'key-missing':
				this._showManualKeyEntry();
				this._settle();
				this._showError( 'key-missing', this.text( 'keyMissing' ) );
				break;

			case 'grant_error':
				this._showManualKeyEntry();
				this._settle();
				this._showError( 'grant-failed', detail.message || this.text( 'grantFailed' ), { clientCode: detail.code } );
				break;

			case 'revoked':
				this._revoke();
				break;

			case 'revoke_error':
				this._settle();
				this._showError( 'revoke-failed', detail.message || this.text( 'revokeFailed' ), { clientCode: detail.code } );
				break;

			case 'revoke-timeout': {
				// The customer asked to revoke, so the key must not reach
				// support. Clear it as if the revoke finished, and tell the
				// customer to check their site.
				const message = this.text( 'revokeTimeout' );

				this._writeError( 'revoke-timeout', message );
				this._revoke( { confirmed: false } );
				this._dispatch( 'grant-error', { code: 'revoke-timeout', message } );
				break;
			}

			case 'blocked':
				this._fallbackType         = detail.type;
				this._ui.fallbackLink.href = detail.url;
				this._ui.fallback.hidden   = false;

				// A tab opened from the link can lose its link back to this
				// page; pasting the key still works.
				if ( 'grant' === detail.type ) {
					this._showManualKeyEntry();
				}

				this._settle();
				this._showError( 'popup-blocked', this.text( 'revoke' === detail.type ? 'popupBlockedRevoke' : 'popupBlocked' ), { url: detail.url } );
				break;

			case 'reply-ambiguous':
				if ( 'grant' === detail.type ) {
					this._showManualKeyEntry();
				}

				this._showError( 'reply-ambiguous', this.text( 'revoke' === detail.type ? 'replyAmbiguousRevoke' : 'replyAmbiguous' ) );
				break;

			case 'popup-closed':
				// The grant may have finished before the window closed, even
				// after the site reported it started.
				if ( 'grant' === detail.type ) {
					this._showManualKeyEntry();
				}

				this._settle();

				if ( ! detail.receivedProgress ) {
					this._showError( 'popup-closed', this.text( 'revoke' === detail.type ? 'popupClosedEarlyRevoke' : 'popupClosedEarly' ) );
				}
				break;
		}
	}

	_grant( siteUrl, key, source ) {
		this._siteUrl        = siteUrl;
		this._accessKey      = key;
		this._hasStoredValue = true;

		// The box may have been edited or cleared while a fallback tab was
		// open. Revoke Access checks it, so show the address the key is for.
		this._ui.input.value = siteUrl;
		this._writeValue();
		this._setState( 'granted' );
		this._syncButton();

		const detail = { siteUrl, key, value: this.value, source };

		this._dispatch( 'granted', detail );
		this._dispatch( 'change', { value: this.value } );
	}

	_revoke( { confirmed = true } = {} ) {
		const siteUrl = this._siteUrl;

		this._accessKey = '';
		this._revoked   = confirmed;
		this._writeValue();
		this._setState( 'idle' );
		this._syncButton();

		this._dispatch( 'revoked', { siteUrl, value: this.value, confirmed } );
		this._dispatch( 'change', { value: this.value } );
	}

	_applyManualKey() {
		if ( this.disabled || this._ui.manual.hidden ) {
			return;
		}

		const key = this._ui.manualInput.value.trim();

		if ( ! key ) {
			this._showError( 'manual-key-missing', this.text( 'manualKeyMissing' ) );

			return;
		}

		const raw = this._normalizeInput();

		if ( ! isValidSiteUrl( raw ) ) {
			this._showError( 'invalid-url', this.text( 'invalidUrl' ) );

			return;
		}

		// The box takes a key for the address its attempt offered. The
		// address can change with no input event (autofill, page code).
		const offeredHere = toSiteBase( raw ) === this._manualSiteBase;

		if ( ! offeredHere ) {
			this._hideManualKeyEntry();

			return;
		}

		if ( this._flow ) {
			// Stop listening to a blocked attempt's tab, so a late reply
			// cannot replace this key. The site stays set for a revoke, at
			// the address the key came from.
			this._flow.cancel();
			this._flow.setSite( raw );
			this._flow.confirmOpenedSite();
		}

		this._clearError();
		this._hideManualKeyEntry();
		this._grant( raw, key, 'manual' );
	}

	/**
	 * Add `https://` to a bare host name and show the result in the box.
	 *
	 * @return {string} The site URL to use.
	 */
	_normalizeInput() {
		const raw = normalizeSiteUrl( this._ui.input.value );

		if ( raw !== this._ui.input.value ) {
			this._ui.input.value = raw;
		}

		return raw;
	}

	_showManualKeyEntry() {
		// The key the box takes is for the address this attempt offered.
		this._manualSiteBase = this._flow ? this._flow.siteBase : '';

		// A late reply for an address the customer has since typed over: a
		// key pasted here would be stored with the new address.
		const typedBase = toSiteBase( normalizeSiteUrl( this._ui.input.value ) );

		if ( typedBase !== this._manualSiteBase ) {
			return;
		}

		this._ui.manual.hidden = false;

		// Wait a tick: some browsers ignore focus on an element shown in the
		// same task.
		setTimeout( () => this._ui.manualInput.focus(), 0 );
	}

	/**
	 * Hide the key box once the address no longer matches the one its
	 * attempt offered, so a pasted key is never paired with another address.
	 */
	_retireManualKeyEntry() {
		const typedBase = toSiteBase( normalizeSiteUrl( this._ui.input.value ) );
		const retired   = ! this._ui.manual.hidden && typedBase !== this._manualSiteBase;

		if ( retired ) {
			this._hideManualKeyEntry();
		}
	}

	_hideManualKeyEntry() {
		this._ui.manual.hidden      = true;
		this._ui.manualInput.value  = '';
	}

	_showError( code, message, extra = {} ) {
		this._writeError( code, message );
		this._dispatch( 'grant-error', { code, message, ...extra } );
	}

	/**
	 * Show an error without dispatching `grant-error`.
	 *
	 * @param {string} code    The error code.
	 * @param {string} message The message to show.
	 */
	_writeError( code, message ) {
		this._errorCode            = code;
		this._errorCount          += 1;
		this._ui.error.textContent = message;
		this._ui.error.hidden      = false;
	}

	_clearError() {
		this._errorCode            = '';
		this._ui.error.textContent = '';
		this._ui.error.hidden      = true;
		this._ui.fallback.hidden   = true;
		this._ui.fallbackLink.removeAttribute( 'href' );
	}

	_dispatch( type, detail ) {
		this.dispatchEvent( new CustomEvent( type, { detail, bubbles: true, composed: true } ) );
	}
}
