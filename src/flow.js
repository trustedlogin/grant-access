/**
 * The TrustedLogin grant flow, with no user interface.
 *
 * Opens `/wp-login.php?action=trustedlogin&ns=<namespace>&origin=<this page's origin>`
 * on the customer's site in a popup. The client SDK there posts `granting`,
 * then `granted` (with the key) or `grant_error`; a revoke posts `revoking`,
 * then `revoked` or `revoke_error`. A view draws the screen and reacts to the
 * events GrantFlow reports through `onEvent`.
 */

/**
 * Separates the site URL from the access key in a stored value.
 *
 * U+1F517 LINK SYMBOL. The connector's PHP splits stored values on it, so it
 * must not change.
 */
export const KEY_SEPARATOR = '\u{1F517}';

/**
 * How long to wait for `revoked` after the client reports `revoking`.
 */
export const DEFAULT_REVOKE_TIMEOUT = 15000;

/**
 * How often to check whether the popup was closed.
 */
const POPUP_CLOSED_POLL_MS = 500;

/**
 * How long to wait for the customer site's REST index before opening the
 * grant page at the address the customer typed.
 */
export const DEFAULT_DISCOVERY_TIMEOUT = 3000;

// The first path segment of a WordPress URL that is not part of the site's
// address: a customer who pasted `/wp-admin/...` or `/wp-login.php?...` means
// the site above it.
const WORDPRESS_PATH = /\/(?:wp-admin|wp-login\.php|wp-json|wp-signup\.php|xmlrpc\.php|index\.php)(?:[/?#]|$)/i;

/**
 * Message types the client SDK sends.
 */
export const MESSAGE_TYPES = Object.freeze( /** @type {const} */ ( [
	'granting',
	'granted',
	'grant_error',
	'revoking',
	'revoked',
	'revoke_error',
] ) );

function repliesFor( flowType ) {
	return 'revoke' === flowType ? [ 'revoking', 'revoked', 'revoke_error' ] : [ 'granting', 'granted', 'grant_error' ];
}

/**
 * Every live flow on the page. A reply has to be matched to the one flow
 * that opened its window, and flows check each other's claims here.
 *
 * @type {Set<GrantFlow>}
 */
const flows = new Set();

// Tabs whose reply could have belonged to two flows. They stay unclaimed,
// so a later message from one cannot go to whichever flow is left waiting.
const ambiguousSources = new WeakSet();

// Each fallback tab a flow took, with the address its link opened. The tab
// keeps that address after the claim ends with its attempt.
const claimedSources = new WeakMap();

/**
 * Fallback links offered by attempts that ended before any tab replied:
 * cancelled, replaced by the next click, or torn down with their flow. A tab
 * opened from one can still send that attempt's reply, and a reply carries
 * no path. Kept for the life of the page; a later attempt never replaces an
 * earlier one.
 *
 * @type {Array<{origin: string, base: string, flowType: string}>}
 */
const abandonedOffers = [];

/**
 * Forget every abandoned fallback link. For tests, where one window stands
 * for many page loads; not part of the public API.
 */
export function forgetAbandonedFallbacks() {
	abandonedOffers.length = 0;
}

let flowCount = 0;

// Keeps popup names unique even when two copies of this library are on one page.
const instanceId = Math.random().toString( 36 ).slice( 2, 10 );

/**
 * Build the value a form stores: `<site URL> 🔗 <access key>`.
 *
 * With no key (for example, after a revoke) the value is the site URL alone.
 *
 * @param {string} siteUrl   The site URL as the customer entered it.
 * @param {string} [accessKey] The access key. Leave it out, or pass an empty
 *                             string, for the site URL alone.
 *
 * @return {string} The value to submit with the form.
 */
export function formatValue( siteUrl, accessKey ) {
	const url = null == siteUrl ? '' : String( siteUrl );

	return accessKey ? url + ' ' + KEY_SEPARATOR + ' ' + accessKey : url;
}

/**
 * Split a stored value back into its site URL and access key.
 *
 * Matches the connector's PHP `parse_stored_value()`: split on the first
 * separator and trim both halves. A value with no separator is a URL alone.
 *
 * @param {string} value A value built by formatValue().
 *
 * @return {{siteUrl: string, accessKey: string}} The two parts.
 */
export function parseValue( value ) {
	const str = null == value ? '' : String( value );
	const at  = str.indexOf( KEY_SEPARATOR );

	if ( -1 === at ) {
		return { siteUrl: str.trim(), accessKey: '' };
	}

	return {
		siteUrl:   str.slice( 0, at ).trim(),
		accessKey: str.slice( at + KEY_SEPARATOR.length ).trim(),
	};
}

/**
 * Strict check: an absolute http(s) URL with a host name.
 *
 * Run this before opening the popup, so only real, parseable URLs are used.
 *
 * @param {string} raw What the customer typed.
 *
 * @return {boolean} True when the URL can be used.
 */
export function isValidSiteUrl( raw ) {
	const value = ( null == raw ? '' : String( raw ) ).trim();

	// The separator would make the stored value ambiguous.
	if ( ! value || value.includes( KEY_SEPARATOR ) ) {
		return false;
	}

	try {
		const parsed = new URL( value );

		return ( 'http:' === parsed.protocol || 'https:' === parsed.protocol ) && !! parsed.hostname;
	} catch ( e ) {
		return false;
	}
}

/**
 * Loose check used while the customer types, to decide when to enable the
 * button. Accepts any http(s) URL, and a bare host name ("example.com",
 * "localhost:8080") by trying it with `https://` in front.
 *
 * The strict isValidSiteUrl() still runs when the button is pressed.
 *
 * @param {string} raw What the customer typed.
 *
 * @return {boolean} True when the input looks like a site address.
 */
export function isPlausibleSiteUrl( raw ) {
	const value = ( null == raw ? '' : String( raw ) ).trim();

	if ( ! value || value.includes( KEY_SEPARATOR ) ) {
		return false;
	}

	const absolute  = /^https?:\/\//i.test( value );
	const candidate = absolute ? value : 'https://' + value;

	try {
		const parsed = new URL( candidate );

		if ( 'http:' !== parsed.protocol && 'https:' !== parsed.protocol ) {
			return false;
		}

		const host = parsed.hostname;

		if ( ! host ) {
			return false;
		}

		// A full http(s) URL is what the customer meant, including an IPv6
		// address like http://[::1]:8080.
		if ( absolute ) {
			return true;
		}

		// A bare host needs a dot or to be localhost. Stops one-letter typos
		// from enabling the button.
		return host.includes( '.' ) || 'localhost' === host;
	} catch ( e ) {
		return false;
	}
}

/**
 * What the customer typed, with `https://` added in front of a bare host name
 * ("example.com", "localhost:8080"). Input with any other scheme is returned
 * trimmed and unchanged, so isValidSiteUrl() still rejects it.
 *
 * @param {string} raw What the customer typed.
 *
 * @return {string} The site URL to validate and store.
 */
export function normalizeSiteUrl( raw ) {
	const value = ( null == raw ? '' : String( raw ) ).trim();

	if ( ! value || /^[a-z][a-z0-9+.-]*:\/\//i.test( value ) ) {
		return value;
	}

	return isPlausibleSiteUrl( value ) ? 'https://' + value : value;
}

/**
 * The origin (scheme, host and port) of a site URL.
 *
 * @param {string} siteUrl A URL that passed isValidSiteUrl().
 *
 * @return {string} The origin, or the input without a trailing slash when it
 *                  cannot be parsed.
 */
export function toOrigin( siteUrl ) {
	const value = ( null == siteUrl ? '' : String( siteUrl ) ).trim();

	try {
		return new URL( value ).origin;
	} catch ( e ) {
		return value.replace( /\/$/, '' );
	}
}

/**
 * The address of a WordPress site, from a URL the customer typed: the origin
 * and path, without the query, the hash, a trailing slash, or a WordPress
 * file or folder they pasted by mistake (`/wp-admin/...`, `/wp-login.php`).
 *
 * `https://example.com/blog/wp-admin/options.php?x=1` becomes
 * `https://example.com/blog`. A root URL becomes its origin.
 *
 * @param {string} siteUrl A URL that passed isValidSiteUrl().
 *
 * @return {string} The site's address, or '' when it cannot be parsed.
 */
export function toSiteBase( siteUrl ) {
	let parsed;

	try {
		parsed = new URL( ( null == siteUrl ? '' : String( siteUrl ) ).trim() );
	} catch ( e ) {
		return '';
	}

	let path = parsed.pathname;

	const wordpressPath = path.search( WORDPRESS_PATH );

	if ( -1 !== wordpressPath ) {
		path = path.slice( 0, wordpressPath );
	}

	return parsed.origin + path.replace( /\/+$/, '' );
}

/**
 * The URL of the grant page on the customer's site.
 *
 * @param {Object}  args
 * @param {string}  [args.siteUrl]    Where WordPress is installed (its
 *                                    `siteurl`), without a trailing slash.
 * @param {string}  [args.siteOrigin] The site's origin. Used when `siteUrl`
 *                                    is not given (a site at the root).
 * @param {string}  args.namespace    The vendor namespace set in the client SDK.
 * @param {string}  args.openerOrigin The origin of the page with the form.
 * @param {boolean} [args.revoke]     Open the revoke screen instead.
 *
 * @return {string} The URL to open.
 */
export function buildAccessUrl( { siteUrl, siteOrigin, namespace, openerOrigin, revoke = false } ) {
	const base = String( siteUrl || siteOrigin || '' ).replace( /\/+$/, '' );

	let url = base
		+ '/wp-login.php?action=trustedlogin&ns=' + encodeURIComponent( null == namespace ? '' : String( namespace ) )
		+ '&origin=' + encodeURIComponent( openerOrigin );

	if ( revoke ) {
		url += '&revoking=true';
	}

	return url;
}

/**
 * Popup size: large enough to show the client's whole grant screen, centered,
 * and never larger than the available screen.
 *
 * @param {Window} win The window opening the popup.
 *
 * @return {string} The features string for window.open().
 */
function popupFeatures( win ) {
	const screen  = win.screen || {};
	const screenW = screen.availWidth || screen.width || 1024;
	const screenH = screen.availHeight || screen.height || 820;
	const width   = Math.min( 1024, screenW - 40 );
	const height  = Math.min( 820, screenH - 80 );
	const left    = Math.max( 0, ( screenW - width ) / 2 );
	const top     = Math.max( 0, ( screenH - height ) / 2 );

	return `width=${ width },height=${ height },scrollbars=yes,resizable=yes,left=${ left },top=${ top }`;
}

/**
 * Asks the customer's site which folder WordPress is installed in. Some sites
 * keep WordPress in its own folder (site at `example.com`, WordPress at
 * `example.com/wp`), and only that folder has the grant page.
 *
 * It reads the address from the site's public REST API index, the same one
 * any visitor can load. The request sends no cookies, and asks only for the
 * two public addresses (`url` and `home`).
 *
 * Any failure keeps the typed address: an error status (a firewall or a
 * Cloudflare challenge), a blocked or failed request, a reply that is not
 * JSON, no reply in time, or an address on another site.
 *
 * @param {string}   siteBase  From toSiteBase().
 * @param {Object}   [options]
 * @param {Function} [options.fetch]   fetch() to use.
 * @param {number}   [options.timeout] Milliseconds to wait.
 *
 * @return {Promise<{url: string, reason: string, found: boolean}>} The
 *         WordPress address (siteBase when nothing better was found), why, for
 *         the debug log, and whether the reply named a usable address.
 */
export async function lookupSiteUrl( siteBase, { fetch: fetchFn = globalThis.fetch, timeout = DEFAULT_DISCOVERY_TIMEOUT } = {} ) {
	const result = ( url, reason ) => ( { url, reason, found: false } );

	if ( ! siteBase || 'function' !== typeof fetchFn ) {
		return result( siteBase, 'not supported by this browser' );
	}

	const controller = 'function' === typeof AbortController ? new AbortController() : null;
	let timer;

	const timedOut = new Promise( ( resolve ) => {
		timer = setTimeout( () => {
			if ( controller ) {
				controller.abort();
			}
			resolve( result( siteBase, `no reply within ${ timeout / 1000 } seconds` ) );
		}, timeout );
	} );

	let request;

	try {
		request = Promise.resolve( fetchFn( siteBase + '/?rest_route=/&_fields=url,home', {
			credentials: 'omit',
			headers:     { Accept: 'application/json' },
			signal:      controller ? controller.signal : undefined,
		} ) );
	} catch ( e ) {
		request = Promise.reject( e );
	}

	const lookup = request
		.then( ( response ) => {
			if ( ! response || ! response.ok ) {
				return result( siteBase, 'status ' + ( response ? response.status : 'none' ) );
			}

			return response.json().then(
				( index ) => readSiteIndex( siteBase, index ),
				() => result( siteBase, 'the reply was not JSON' )
			);
		} )
		.catch( () => result( siteBase, 'the request was blocked or failed (firewall, missing CORS headers, or network)' ) );

	try {
		return await Promise.race( [ lookup, timedOut ] );
	} finally {
		clearTimeout( timer );
	}
}

/**
 * Picks the WordPress address out of a REST API index reply. Only an http(s)
 * address on the origin the customer typed is used: replies from the popup
 * are checked against that origin.
 *
 * @param {string} siteBase From toSiteBase().
 * @param {*}      index    The parsed reply.
 *
 * @return {{url: string, reason: string, found: boolean}}
 */
function readSiteIndex( siteBase, index ) {
	const reported = index && 'string' === typeof index.url ? index.url : '';

	if ( ! reported ) {
		return { url: siteBase, reason: 'the reply had no address', found: false };
	}

	const found = isValidSiteUrl( reported ) ? toSiteBase( reported ) : '';

	if ( ! found || toOrigin( found ) !== toOrigin( siteBase ) ) {
		return { url: siteBase, reason: 'the reply named another site', found: false };
	}

	return { url: found, reason: found === siteBase ? 'WordPress is at the typed address' : 'found', found: true };
}

/**
 * The WordPress address from lookupSiteUrl(), without the reason.
 *
 * @param {string} siteBase  From toSiteBase().
 * @param {Object} [options] As for lookupSiteUrl().
 *
 * @return {Promise<string>} The WordPress address, without a trailing slash.
 */
export async function discoverSiteUrl( siteBase, options = {} ) {
	return ( await lookupSiteUrl( siteBase, options ) ).url;
}

function closeQuietly( popup ) {
	if ( ! popup ) {
		return;
	}

	try {
		popup.close();
	} catch ( e ) {
		// A cross-origin window can refuse; there is nothing else to do.
	}
}

/**
 * One grant flow. Create one per form field, and destroy() it when the field
 * goes away.
 *
 * Events passed to `onEvent( type, detail )`:
 *
 * - `message`       Any accepted reply arrived. detail: { type }
 * - `granting`      The client started the grant.
 * - `granted`       detail: { key, expiration }
 * - `key-missing`   The client reported a grant with no key.
 * - `grant_error`   detail: { code, message } from the client.
 * - `revoking`      The client started the revoke.
 * - `revoked`       The client finished the revoke.
 * - `revoke_error`  detail: { code, message } from the client.
 * - `revoke-timeout` No `revoked` arrived in time after `revoking`. The
 *                   flow ends; a late `revoked` is ignored. The client only
 *                   posts `revoked` when the form's host is on its allowed
 *                   list (see the README), so this can happen even when the
 *                   revoke worked.
 * - `blocked`       The browser blocked the popup. detail: { url, type }.
 *                   The flow keeps listening, so a reply from a tab opened
 *                   with `url` (with `rel="opener"`) is still accepted.
 * - `popup-closed`  The popup closed before a final reply.
 *                   detail: { type, receivedProgress }
 * - `reply-ambiguous` A tab replied, and a blocked attempt for a different
 *                   address on the same origin could have opened it: another
 *                   flow's, or an earlier one of this flow's (before its
 *                   address changed, or before the next click offered another
 *                   address). The flow does not take it; the customer pastes
 *                   the key the tab shows. A revoke still times out and
 *                   clears the key.
 *                   detail: { type }
 */
export class GrantFlow {
	/**
	 * @param {Object}           options
	 * @param {string}           options.namespace       The vendor namespace.
	 * @param {Function}         [options.onEvent]       Called as onEvent( type, detail ).
	 * @param {Window}           [options.window]        The window to listen on. Defaults to the global window.
	 * @param {number}           [options.revokeTimeout] Milliseconds to wait for `revoked`.
	 * @param {Function|boolean} [options.debug]         Log dropped messages to the console.
	 * @param {boolean}          [options.discover]      Ask the site where WordPress is installed
	 *                                                   before opening the grant page (default true).
	 * @param {number}           [options.discoveryTimeout] Milliseconds to wait for that answer.
	 * @param {Function}         [options.fetch]         fetch() to use for it.
	 */
	constructor( {
		namespace = '',
		onEvent,
		window: win,
		revokeTimeout = DEFAULT_REVOKE_TIMEOUT,
		debug = false,
		discover = true,
		discoveryTimeout = DEFAULT_DISCOVERY_TIMEOUT,
		fetch: fetchFn,
	} = {} ) {
		this.namespace     = namespace;
		this.onEvent       = 'function' === typeof onEvent ? onEvent : () => {};
		this.win           = win || globalThis.window;
		this.revokeTimeout = revokeTimeout;
		this.isDebug       = 'function' === typeof debug ? debug : () => !! debug;
		this.discover      = discover;
		this.discoveryTimeout = discoveryTimeout;
		this.fetch         = fetchFn || ( this.win && this.win.fetch ? this.win.fetch.bind( this.win ) : globalThis.fetch );

		flowCount += 1;

		// Each flow gets its own popup name. Two flows sharing one name would
		// share one window, and their replies could not be told apart.
		this.windowName = 'TrustedLoginGrant_' + instanceId + '_' + flowCount;

		this.siteOrigin        = '';
		this.siteBase          = '';
		this.wordpressUrl      = '';
		this.useRootFallback   = false;
		this.openedSite        = '';
		this.openId            = 0;
		this.popup             = null;
		this.fallbackSource    = null;
		this.flowActive        = false;
		this.flowType          = 'grant';
		this.receivedProgress  = false;
		this.reportedAmbiguous = false;
		this.revokeCompleted   = false;
		this.closeWatch        = null;
		this.revokeTimer       = null;
		this.destroyed         = false;
		this.offeredFallback   = false;

		this.handleMessage = this.handleMessage.bind( this );
		this.win.addEventListener( 'message', this.handleMessage );

		flows.add( this );
	}

	/**
	 * Set the customer site that replies must come from.
	 *
	 * @param {string} siteUrl A URL that passed isValidSiteUrl().
	 *
	 * @return {string} The site's origin.
	 */
	setSite( siteUrl ) {
		// Keeps the path, so a site at example.com/blog opens
		// example.com/blog/wp-login.php. Replies are still checked by origin
		// only, because a message carries no path.
		const base = toSiteBase( siteUrl );

		// A new site forgets the WordPress folder found for the old one, and
		// starts again under the path it was given. An attempt for the old
		// address stops: its reply would be stored under the new one.
		if ( base !== this.siteBase ) {
			if ( this.flowActive || this.popup ) {
				this.cancel();
			}

			this.wordpressUrl    = '';
			this.useRootFallback = false;
			this.openedSite      = '';
		}

		this.siteBase   = base;
		this.siteOrigin = toOrigin( siteUrl );

		return this.siteOrigin;
	}

	/**
	 * @param {string} [type] 'grant' or 'revoke'.
	 *
	 * @return {string} The grant page URL for the current site.
	 */
	accessUrl( type = 'grant' ) {
		return buildAccessUrl( {
			siteUrl:      this.loginBase(),
			siteOrigin:   this.siteOrigin,
			namespace:    this.namespace,
			openerOrigin: this.win.location.origin,
			revoke:       'revoke' === type,
		} );
	}

	/**
	 * The address wp-login.php goes under: the WordPress folder when it is
	 * known, otherwise the address the customer typed, or its origin after a
	 * window there got no reply.
	 *
	 * @return {string} The site base.
	 */
	loginBase() {
		if ( this.wordpressUrl ) {
			return this.wordpressUrl;
		}

		return this.useRootFallback ? this.siteOrigin : this.siteBase;
	}

	/**
	 * A page address (example.com/pricing) and a WordPress folder
	 * (example.com/blog) look alike until a lookup or a reply says which it
	 * is. When a window under the typed path gets no reply, the next try opens
	 * at the site root, and the one after that under the path again. Does
	 * nothing for an address without a path, or once the folder is known.
	 */
	switchRootFallback() {
		const hasPath = !! this.siteBase && this.siteBase !== this.siteOrigin;

		if ( ! hasPath || this.wordpressUrl ) {
			return;
		}

		this.useRootFallback = ! this.useRootFallback;

		if ( this.useRootFallback ) {
			this.log( 'No reply from ' + this.siteBase + '; the next try opens at', this.siteOrigin );
		} else {
			this.log( 'No reply from', this.siteOrigin, 'either; the next try opens at', this.siteBase );
		}
	}

	/**
	 * Keep the address the last window or fallback link opened, because the
	 * site answered there. Later tries, revoke included, use it. A reply
	 * calls this; call it yourself when the customer pastes a key by hand.
	 * Does nothing once the WordPress folder is known, or after setSite()
	 * changed the site.
	 */
	confirmOpenedSite() {
		if ( ! this.wordpressUrl && this.openedSite ) {
			this.wordpressUrl = this.openedSite;
		}
	}

	/**
	 * Open the grant (or revoke) popup for the site set with setSite().
	 *
	 * Call it straight from a click handler, or the browser may block the
	 * popup.
	 *
	 * @param {'grant'|'revoke'} [type] Which page to open.
	 *
	 * @return {'opened'|'blocked'|'focused'} 'focused' when a popup from this
	 *                                         flow is still open.
	 */
	open( type = 'grant' ) {
		if ( this.popup && ! this.popup.closed ) {
			try {
				this.popup.focus();
			} catch ( e ) {
				// Focusing a cross-origin window can throw.
			}

			return 'focused';
		}

		// The link the last attempt offered can still be opened.
		this.abandonFallback();

		this.flowType          = type;
		this.receivedProgress  = false;
		this.reportedAmbiguous = false;
		this.flowActive        = true;
		this.fallbackSource   = null;
		this.offeredFallback  = false;
		this.openId          += 1;

		// A revoke timer from an earlier attempt must not end this one.
		clearTimeout( this.revokeTimer );
		this.revokeTimer = null;

		const needsLookup = this.discover && ! this.wordpressUrl && !! this.siteBase && 'function' === typeof this.fetch;
		const url         = this.accessUrl( type );

		// Open the grant page at the address the customer typed straight
		// from the click (a popup opened later is blocked). Most sites are
		// done here.
		this.popup      = this.win.open( url, this.windowName, popupFeatures( this.win ) ) || null;
		this.openedSite = this.loginBase();

		if ( this.popup ) {
			this.watchPopup( type );
		} else if ( ! needsLookup ) {
			this.offeredFallback = true;
			this.emit( 'blocked', { url, type } );

			// The next click builds the link at the other address.
			this.switchRootFallback();

			return 'blocked';
		}

		if ( needsLookup ) {
			this.followWordPress( type, this.openId, url );
		}

		return this.popup ? 'opened' : 'blocked';
	}

	/**
	 * Ask the site where WordPress is installed. When core lives in its own
	 * folder, send the popup there, since the typed address has no
	 * wp-login.php. A blocked popup is reported after the answer, so the
	 * fallback link points at the right page.
	 *
	 * @param {string} type      'grant' or 'revoke'.
	 * @param {number} openId    The open() call this belongs to.
	 * @param {string} openedUrl The URL the popup was opened with.
	 */
	async followWordPress( type, openId, openedUrl ) {
		const siteBase = this.siteBase;

		this.log( 'Looking up the WordPress folder for', siteBase );

		const found = await lookupSiteUrl( siteBase, { fetch: this.fetch, timeout: this.discoveryTimeout } );

		// cancel(), destroy() or a new open() came first.
		if ( this.destroyed || openId !== this.openId || ! this.flowActive ) {
			this.log( 'WordPress folder lookup finished after the grant window changed; ignored' );
			return;
		}

		// A failed lookup is not remembered, so the next try looks again.
		const keepsFolder = found.found && siteBase === this.siteBase && ! this.wordpressUrl;

		if ( keepsFolder ) {
			this.wordpressUrl = found.url;
		}

		const url = this.accessUrl( type );

		if ( ! this.popup ) {
			this.log( 'The popup was blocked; the fallback link goes to', url, '(' + found.reason + ')' );
			this.offeredFallback = true;
			this.emit( 'blocked', { url, type } );

			// The next click builds the link at the other address.
			this.switchRootFallback();

			return;
		}

		if ( url === openedUrl ) {
			this.log( 'Not moving the grant window:', found.reason );
			return;
		}

		if ( this.popup.closed || this.receivedProgress ) {
			this.log( 'Not moving the grant window: it is closed or already answered. WordPress is at', found.url );
			return;
		}

		try {
			// Allowed across origins for a window this page opened.
			this.popup.location.replace( url );
			this.log( 'Moved the grant window to', url );
		} catch ( e ) {
			// The window stays where it opened, so a reply from it confirms
			// that address, not the folder it could not reach.
			if ( keepsFolder ) {
				this.wordpressUrl = '';
			}

			this.log( 'Could not move the grant window to', url );
		}
	}

	/**
	 * Report `popup-closed` when the customer closes the popup.
	 *
	 * @param {string} type 'grant' or 'revoke'.
	 */
	watchPopup( type ) {
		this.stopWatching();

		this.closeWatch = setInterval( () => {
			if ( ! this.popup || ! this.popup.closed ) {
				return;
			}

			this.stopWatching();

			if ( ! this.receivedProgress ) {
				this.switchRootFallback();
			}

			this.emit( 'popup-closed', { type, receivedProgress: this.receivedProgress } );
		}, POPUP_CLOSED_POLL_MS );
	}

	stopWatching() {
		clearInterval( this.closeWatch );
		this.closeWatch = null;
	}

	/**
	 * Mark the flow finished, so later replies are not accepted.
	 *
	 * `fallbackSource` stays set: it is this flow's claim on a window, and
	 * other flows check it while handling the same event. A new flow resets it.
	 */
	endFlow() {
		this.flowActive = false;
	}

	/**
	 * Whether this flow's popup was blocked, its fallback link was offered,
	 * and no tab has replied to it yet, so a reply from a tab opened with that
	 * link is still expected. While the folder lookup runs, no link is shown.
	 *
	 * @return {boolean}
	 */
	waitsForFallbackTab() {
		return this.flowActive && ! this.popup && this.offeredFallback && ! this.fallbackSource;
	}

	/**
	 * Remember the fallback link of an attempt that is ending before any tab
	 * replied to it, so another attempt does not take that tab's late reply.
	 */
	abandonFallback() {
		if ( ! this.waitsForFallbackTab() ) {
			return;
		}

		const offer = { origin: this.siteOrigin, base: this.fallbackBase(), flowType: this.flowType };
		const known = abandonedOffers.some( ( entry ) => entry.origin === offer.origin && entry.base === offer.base && entry.flowType === offer.flowType );

		if ( ! known ) {
			abandonedOffers.push( offer );
		}
	}

	/**
	 * The address the fallback link opened: the WordPress folder when the
	 * lookup found it, otherwise the address the blocked popup was opened at.
	 *
	 * @return {string}
	 */
	fallbackBase() {
		return this.wordpressUrl || this.openedSite;
	}

	/**
	 * Who a reply from `source` belongs to.
	 *
	 * When the popup was blocked, the customer opens the grant page from a
	 * fallback link. That tab can still reply (`rel="opener"`), but the
	 * browser gives no handle to it, so a window this flow did not open is
	 * adopted once, if no other flow already claims it.
	 *
	 * Two flows whose popups were both blocked are the limit. For the same
	 * address, the first to adopt the window keeps it and the other refuses
	 * it, so the same key is never written to two fields. For two addresses
	 * on one origin (two WordPress folders), the reply could come from either
	 * link and says nothing about which, so neither flow takes it.
	 *
	 * @param {Window|null|undefined} source The window that sent the reply.
	 *
	 * @return {'mine'|'other'|'ambiguous'} 'ambiguous' when another blocked
	 *                                      flow on this origin waits for a
	 *                                      different address.
	 */
	replyOwner( source, type ) {
		if ( ! this.flowActive ) {
			return 'other';
		}

		if ( this.popup ) {
			return source === this.popup ? 'mine' : 'other';
		}

		// With no popup handle (the popup was blocked), a reply with no source
		// can only be checked by its origin.
		if ( ! source ) {
			return 'mine';
		}

		for ( const flow of flows ) {
			if ( flow !== this && ( flow.popup === source || flow.fallbackSource === source ) ) {
				return 'other';
			}
		}

		if ( this.fallbackSource ) {
			return this.fallbackSource === source ? 'mine' : 'other';
		}

		// A tab with no handle is only taken by a reply for this action.
		if ( type && ! repliesFor( this.flowType ).includes( type ) ) {
			return 'other';
		}

		// A tab an ended attempt took was opened for that attempt's address.
		const claimedFor = claimedSources.get( source );

		if ( undefined !== claimedFor && claimedFor !== this.fallbackBase() ) {
			return 'other';
		}

		if ( ambiguousSources.has( source ) ) {
			return 'ambiguous';
		}

		for ( const flow of flows ) {
			const rival = flow !== this
				&& flow.waitsForFallbackTab()
				&& ( ! type || repliesFor( flow.flowType ).includes( type ) )
				&& flow.siteOrigin === this.siteOrigin
				&& flow.fallbackBase() !== this.fallbackBase();

			if ( rival ) {
				ambiguousSources.add( source );

				return 'ambiguous';
			}
		}

		// A tab opened for an attempt that ended, this flow's or another's,
		// can still send that attempt's reply.
		for ( const abandoned of abandonedOffers ) {
			const couldHaveSent = ( ! type || repliesFor( abandoned.flowType ).includes( type ) )
				&& abandoned.origin === this.siteOrigin
				&& abandoned.base !== this.fallbackBase();

			if ( couldHaveSent ) {
				ambiguousSources.add( source );

				return 'ambiguous';
			}
		}

		this.fallbackSource = source;
		claimedSources.set( source, this.fallbackBase() );

		return 'mine';
	}

	log( message, ...args ) {
		if ( this.isDebug() ) {
			// eslint-disable-next-line no-console
			console.info( '[trustedlogin-grant] ' + message, ...args );
		}
	}

	/**
	 * Accept a reply only when its origin matches the customer site's origin
	 * (scheme, host and port) and it came from the window this flow opened.
	 *
	 * @param {MessageEvent} event The message event.
	 */
	handleMessage( event ) {
		if ( ! this.siteOrigin ) {
			return;
		}

		let messageOrigin;
		let expectedOrigin;

		try {
			messageOrigin  = new URL( event.origin ).origin;
			expectedOrigin = new URL( this.siteOrigin ).origin;
		} catch ( e ) {
			return;
		}

		if ( messageOrigin !== expectedOrigin ) {
			this.log( 'Dropped a message from', event.origin, 'expected', expectedOrigin );

			return;
		}

		const data = event.data;

		// Only the client SDK's messages count. Anything else must not claim
		// the fallback tab or count as progress.
		if ( ! data || ! MESSAGE_TYPES.includes( data.type ) ) {
			return;
		}

		const owner = this.replyOwner( event.source, data.type );

		if ( 'ambiguous' === owner ) {
			this.log( 'Dropped a message: a tab for a different address on', this.siteOrigin, 'could have sent it' );

			const ambiguousOpenId = this.openId;

			// Once per attempt: the tab sends a message at each step.
			if ( ! this.reportedAmbiguous ) {
				this.reportedAmbiguous = true;
				this.emit( 'reply-ambiguous', { type: this.flowType } );
			}

			// A revoke ran for one of the fields, and this one cannot confirm
			// its own: end it the way an unconfirmed revoke ends.
			const revokeStarted = 'revoking' === data.type || 'revoked' === data.type;

			if ( revokeStarted && 'revoke' === this.flowType && ambiguousOpenId === this.openId && this.flowActive && ! this.revokeTimer ) {
				this.startRevokeTimer( ambiguousOpenId );
			}

			return;
		}

		if ( 'other' === owner ) {
			this.log( 'Dropped a message from a window this flow did not open' );

			return;
		}

		const openId = this.openId;

		this.receivedProgress = true;

		this.confirmOpenedSite();

		this.emit( 'message', { type: data.type } );

		// The callback cancelled or started another attempt.
		if ( openId !== this.openId || ! this.flowActive ) {
			return;
		}

		switch ( data.type ) {
			case 'granting':
				this.emit( 'granting', {} );
				break;

			case 'granted':
				this.finish();

				if ( data.key ) {
					this.emit( 'granted', { key: String( data.key ), expiration: data.expiration } );
				} else {
					this.emit( 'key-missing', {} );
				}
				break;

			case 'grant_error':
				this.finish();
				this.emit( 'grant_error', { code: data.code || '', message: data.message || '' } );
				break;

			case 'revoking':
				this.emit( 'revoking', {} );
				this.startRevokeTimer( openId );
				break;

			case 'revoked':
				this.revokeCompleted = true;
				this.finish();
				this.emit( 'revoked', {} );
				break;

			case 'revoke_error':
				this.finish();
				this.emit( 'revoke_error', { code: data.code || '', message: data.message || '' } );
				break;
		}
	}

	startRevokeTimer( openId ) {
		clearTimeout( this.revokeTimer );
		this.revokeCompleted = false;

		this.revokeTimer = setTimeout( () => {
			if ( this.revokeCompleted || openId !== this.openId ) {
				return;
			}

			this.finish();
			this.emit( 'revoke-timeout', {} );
		}, this.revokeTimeout );
	}

	/**
	 * End the current attempt and close its popup. Runs before the final
	 * event, so a callback that starts a new attempt is not undone here.
	 */
	finish() {
		clearTimeout( this.revokeTimer );
		this.revokeTimer = null;
		this.stopWatching();
		this.endFlow();
		closeQuietly( this.popup );
	}

	/**
	 * Stop the current grant or revoke: close the popup, clear the timers,
	 * and accept no more replies until open() is called again.
	 */
	cancel() {
		// A tab opened from this attempt's link can still reply, and a reply
		// carries no path.
		this.abandonFallback();

		this.openId += 1;
		this.stopWatching();
		clearTimeout( this.revokeTimer );
		this.revokeTimer = null;

		if ( this.popup && ! this.popup.closed ) {
			closeQuietly( this.popup );
		}

		this.popup          = null;
		this.fallbackSource = null;
		this.endFlow();
	}

	emit( type, detail ) {
		if ( this.destroyed ) {
			return;
		}

		this.onEvent( type, detail || {} );
	}

	/**
	 * Stop listening, clear timers and close an open popup. Nothing would hear
	 * its reply, so leaving it open would strand the customer.
	 */
	destroy() {
		// Other flows still hear a reply from this attempt's fallback tab.
		this.abandonFallback();

		this.win.removeEventListener( 'message', this.handleMessage );
		this.stopWatching();
		clearTimeout( this.revokeTimer );
		this.revokeTimer = null;

		if ( this.popup && ! this.popup.closed ) {
			closeQuietly( this.popup );
		}

		this.popup          = null;
		this.fallbackSource = null;
		this.flowActive     = false;
		this.destroyed      = true;

		flows.delete( this );
	}
}
