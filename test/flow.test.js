/**
 * Helpers that define the stored value and the grant URL. Other forms and the
 * connector's PHP depend on these exact shapes.
 */
import {
	KEY_SEPARATOR,
	GrantFlow,
	buildAccessUrl,
	discoverSiteUrl,
	forgetAbandonedFallbacks,
	formatValue,
	lookupSiteUrl,
	isPlausibleSiteUrl,
	isValidSiteUrl,
	normalizeSiteUrl,
	parseValue,
	toOrigin,
	toSiteBase,
} from '../src/flow.js';

// Each test stands for a fresh page load.
beforeEach( () => {
	forgetAbandonedFallbacks();
} );

describe( 'stored value format', () => {
	test( 'is the site URL, a space, U+1F517, a space, then the key', () => {
		expect( KEY_SEPARATOR ).toBe( '\u{1F517}' );
		expect( formatValue( 'https://example.com', 'abc123' ) ).toBe( 'https://example.com \u{1F517} abc123' );
	} );

	test( 'is the site URL alone when there is no key', () => {
		expect( formatValue( 'https://example.com', '' ) ).toBe( 'https://example.com' );
	} );

	test( 'parses the way the connector PHP does', () => {
		expect( parseValue( 'https://example.com \u{1F517} abc123' ) ).toEqual( { siteUrl: 'https://example.com', accessKey: 'abc123' } );
		expect( parseValue( ' https://example.com ' ) ).toEqual( { siteUrl: 'https://example.com', accessKey: '' } );
		expect( parseValue( '' ) ).toEqual( { siteUrl: '', accessKey: '' } );
		expect( parseValue( null ) ).toEqual( { siteUrl: '', accessKey: '' } );
		// Splits on the first separator only, like explode( ..., 2 ).
		expect( parseValue( 'a \u{1F517} b \u{1F517} c' ) ).toEqual( { siteUrl: 'a', accessKey: 'b \u{1F517} c' } );
	} );
} );

describe( 'site URL checks', () => {
	test.each( [
		[ 'https://example.com', true ],
		[ 'http://localhost:8080/wp', true ],
		[ '  https://example.com/  ', true ],
		[ 'example.com', false ],
		[ 'ftp://example.com', false ],
		[ 'javascript:alert(1)', false ],
		[ '', false ],
		[ null, false ],
	] )( 'isValidSiteUrl( %p ) is %p', ( input, expected ) => {
		expect( isValidSiteUrl( input ) ).toBe( expected );
	} );

	test.each( [
		[ 'example.com', true ],
		[ 'localhost:8080', true ],
		[ 'mysite.local', true ],
		[ 'https://example.com', true ],
		[ 'a', false ],
		[ '', false ],
	] )( 'isPlausibleSiteUrl( %p ) is %p', ( input, expected ) => {
		expect( isPlausibleSiteUrl( input ) ).toBe( expected );
	} );

	test( 'toOrigin keeps scheme, host and port only', () => {
		expect( toOrigin( 'https://example.com:8443/sub/dir/?x=1' ) ).toBe( 'https://example.com:8443' );
	} );
} );

describe( 'grant URL', () => {
	test( 'matches what the client SDK expects', () => {
		expect( buildAccessUrl( {
			siteOrigin:   'https://customer.example',
			namespace:    'acme',
			openerOrigin: 'https://support.vendor.example',
		} ) ).toBe( 'https://customer.example/wp-login.php?action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example' );
	} );

	test( 'adds revoking=true for a revoke', () => {
		expect( buildAccessUrl( {
			siteOrigin:   'https://customer.example',
			namespace:    'acme',
			openerOrigin: 'https://support.vendor.example',
			revoke:       true,
		} ) ).toBe( 'https://customer.example/wp-login.php?action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example&revoking=true' );
	} );
} );

describe( 'site URL input', () => {
	test( 'normalizeSiteUrl adds https:// to a bare host and leaves schemes alone', () => {
		expect( normalizeSiteUrl( ' customer.example ' ) ).toBe( 'https://customer.example' );
		expect( normalizeSiteUrl( 'localhost:8080/wp' ) ).toBe( 'https://localhost:8080/wp' );
		expect( normalizeSiteUrl( 'http://customer.example' ) ).toBe( 'http://customer.example' );
		expect( normalizeSiteUrl( 'ftp://customer.example' ) ).toBe( 'ftp://customer.example' );
		expect( normalizeSiteUrl( 'javascript:alert(1)' ) ).toBe( 'javascript:alert(1)' );
		expect( normalizeSiteUrl( 'a' ) ).toBe( 'a' );
		expect( normalizeSiteUrl( '' ) ).toBe( '' );
	} );

	test( 'a URL with the key separator in it is never valid', () => {
		const url = 'https://customer.example/\u{1F517}';

		expect( isValidSiteUrl( url ) ).toBe( false );
		expect( isPlausibleSiteUrl( url ) ).toBe( false );
		expect( normalizeSiteUrl( 'customer.example/\u{1F517}' ) ).toBe( 'customer.example/\u{1F517}' );
	} );
} );

describe( 'WordPress in a subfolder', () => {
	test.each( [
		[ 'a root URL', 'https://example.com', 'https://example.com' ],
		[ 'a root URL with a slash', 'https://example.com/', 'https://example.com' ],
		[ 'a subfolder', 'https://example.com/blog', 'https://example.com/blog' ],
		[ 'a subfolder with a slash', 'https://example.com/blog/', 'https://example.com/blog' ],
		[ 'a query and hash', 'https://example.com/blog/?p=1#top', 'https://example.com/blog' ],
		[ 'a pasted wp-admin URL', 'https://example.com/blog/wp-admin/options-general.php?x=1', 'https://example.com/blog' ],
		[ 'a pasted wp-admin folder', 'https://example.com/blog/wp-admin', 'https://example.com/blog' ],
		[ 'a pasted wp-login.php URL', 'https://example.com/blog/wp-login.php?action=trustedlogin&ns=acme', 'https://example.com/blog' ],
		[ 'a pasted root wp-login.php URL', 'https://example.com/wp-login.php', 'https://example.com' ],
		[ 'a pasted REST URL', 'https://example.com/wp-json/wp/v2/posts', 'https://example.com' ],
		[ 'a port', 'http://localhost:8080/site/', 'http://localhost:8080/site' ],
		[ 'a dashboard address', 'https://example.com/wp/wp-admin/', 'https://example.com/wp' ],
		[ 'a dashboard address with index.php', 'https://example.com/wp/wp-admin/index.php', 'https://example.com/wp' ],
		[ 'a plugin page address', 'https://example.com/wp/wp-admin/admin.php?page=x', 'https://example.com/wp' ],
		[ 'a list page address with a hash', 'https://example.com/wp/wp-admin/edit.php?post_type=page#foo', 'https://example.com/wp' ],
		[ 'a subfolder dashboard address', 'https://example.com/blog/wp-admin/', 'https://example.com/blog' ],
	] )( 'toSiteBase keeps the site address from %s', ( label, input, expected ) => {
		expect( toSiteBase( input ) ).toBe( expected );
	} );

	test( 'does not cut a folder that only starts like a WordPress one', () => {
		expect( toSiteBase( 'https://example.com/wp-admins-blog/' ) ).toBe( 'https://example.com/wp-admins-blog' );
	} );

	// The URL box runs this on every keystroke, so half-typed input must not throw.
	test.each( [ '', '   ', 'https://', 'http://', 'https:///', 'example', null, undefined ] )( 'toSiteBase( normalizeSiteUrl( %p ) ) is an empty string or an address, and does not throw', ( typed ) => {
		let base;

		expect( () => {
			base = toSiteBase( normalizeSiteUrl( typed ) );
		} ).not.toThrow();
		expect( typeof base ).toBe( 'string' );
	} );

	test.each( [ '', 'https://', 'http://' ] )( 'toSiteBase( %p ) is an empty string', ( typed ) => {
		expect( toSiteBase( typed ) ).toBe( '' );
	} );

	test( 'buildAccessUrl uses the WordPress address when given', () => {
		expect( buildAccessUrl( {
			siteUrl:      'https://example.com/blog/',
			siteOrigin:   'https://example.com',
			namespace:    'acme',
			openerOrigin: 'https://support.vendor.example',
		} ) ).toBe( 'https://example.com/blog/wp-login.php?action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example' );
	} );
} );

function jsonResponse( body, ok = true ) {
	return Promise.resolve( { ok, json: () => Promise.resolve( body ) } );
}

describe( 'discoverSiteUrl', () => {
	test( 'asks the REST index at the site address and returns its siteurl', async () => {
		const fetch = jest.fn( () => jsonResponse( { url: 'https://example.com/wp', home: 'https://example.com' } ) );

		await expect( discoverSiteUrl( 'https://example.com', { fetch } ) ).resolves.toBe( 'https://example.com/wp' );
		expect( fetch.mock.calls[ 0 ][ 0 ] ).toBe( 'https://example.com/?rest_route=/&_fields=url,home' );
		expect( fetch.mock.calls[ 0 ][ 1 ].credentials ).toBe( 'omit' );
	} );

	test.each( [
		[ 'another origin', () => jsonResponse( { url: 'https://elsewhere.example/wp' } ) ],
		[ 'a non-URL', () => jsonResponse( { url: 'javascript:alert(1)' } ) ],
		[ 'no url field', () => jsonResponse( { name: 'Site' } ) ],
		[ 'an error status', () => jsonResponse( { url: 'https://example.com/wp' }, false ) ],
		[ 'a network error', () => Promise.reject( new TypeError( 'Failed to fetch' ) ) ],
		[ 'a body that is not JSON', () => Promise.resolve( { ok: true, json: () => Promise.reject( new SyntaxError( 'x' ) ) } ) ],
	] )( 'falls back to the typed address on %s', async ( label, reply ) => {
		await expect( discoverSiteUrl( 'https://example.com/blog', { fetch: jest.fn( reply ) } ) ).resolves.toBe( 'https://example.com/blog' );
	} );

	test( 'falls back when the site does not answer in time', async () => {
		jest.useFakeTimers();

		try {
			const pending = discoverSiteUrl( 'https://example.com', { fetch: () => new Promise( () => {} ), timeout: 3000 } );

			jest.advanceTimersByTime( 3000 );

			await expect( pending ).resolves.toBe( 'https://example.com' );
		} finally {
			jest.useRealTimers();
		}
	} );
} );

describe( 'lookupSiteUrl when the site blocks or garbles the lookup', () => {
	const html = ( status ) => () => Promise.resolve( { ok: status < 400, status, json: () => Promise.reject( new SyntaxError( 'Unexpected token <' ) ) } );
	const json = ( status, body ) => () => Promise.resolve( { ok: status < 400, status, json: () => Promise.resolve( body ) } );
	const rejects = () => () => Promise.reject( new TypeError( 'Failed to fetch' ) );
	const blocked = 'the request was blocked or failed (firewall, missing CORS headers, or network)';

	test.each( [
		[ 'a Cloudflare challenge (403 with HTML)', html( 403 ), 'status 403' ],
		[ 'a Cloudflare challenge (503 with HTML)', html( 503 ), 'status 503' ],
		[ 'a firewall 403 with HTML', html( 403 ), 'status 403' ],
		[ 'a reply without CORS headers', rejects(), blocked ],
		[ 'HTML with a 200 status', html( 200 ), 'the reply was not JSON' ],
		[ 'a redirect to a login page', html( 200 ), 'the reply was not JSON' ],
		[ 'a redirect to another site', rejects(), blocked ],
		[ 'a redirect to another site that allows CORS', json( 200, { url: 'https://login.other.example' } ), 'the reply named another site' ],
		[ 'a 404 when rest_route is turned off', json( 404, { code: 'rest_no_route' } ), 'status 404' ],
		[ 'a 401 from a plugin that blocks the REST API', json( 401, { code: 'rest_login_required' } ), 'status 401' ],
		[ 'a network error', rejects(), blocked ],
		[ 'a fetch that throws straight away', () => {
			throw new TypeError( 'Failed to fetch' );
		}, blocked ],
		[ 'a reply without an address', json( 200, { name: 'Site' } ), 'the reply had no address' ],
		[ 'a javascript: address', json( 200, { url: 'javascript:alert(document.domain)' } ), 'the reply named another site' ],
		[ 'a data: address', json( 200, { url: 'data:text/html,<script>alert(1)</script>' } ), 'the reply named another site' ],
		[ 'the same host with another scheme', json( 200, { url: 'http://example.com/wp' } ), 'the reply named another site' ],
		[ 'the same host with another port', json( 200, { url: 'https://example.com:8443/wp' } ), 'the reply named another site' ],
	] )( 'keeps the typed address after %s', async ( label, reply, reason ) => {
		await expect( lookupSiteUrl( 'https://example.com', { fetch: jest.fn( reply ) } ) ).resolves.toEqual( { url: 'https://example.com', reason, found: false } );
	} );

	test( 'gives up and aborts the request after the timeout', async () => {
		jest.useFakeTimers();

		try {
			let aborted = false;
			const pending = lookupSiteUrl( 'https://example.com', {
				timeout: 3000,
				fetch:   ( url, options ) => new Promise( ( resolve, reject ) => {
					options.signal.addEventListener( 'abort', () => {
						aborted = true;
						reject( new DOMException( 'Aborted', 'AbortError' ) );
					} );
				} ),
			} );

			await Promise.resolve();
			jest.advanceTimersByTime( 2999 );
			expect( aborted ).toBe( false );
			jest.advanceTimersByTime( 1 );

			await expect( pending ).resolves.toEqual( { url: 'https://example.com', reason: 'no reply within 3 seconds', found: false } );
			expect( aborted ).toBe( true );
		} finally {
			jest.useRealTimers();
		}
	} );

	test( 'reports a folder it found', async () => {
		await expect( lookupSiteUrl( 'https://example.com', { fetch: json( 200, { url: 'https://example.com/wp/' } ) } ) ).resolves.toEqual( { url: 'https://example.com/wp', reason: 'found', found: true } );
	} );

	test( 'reads the WordPress dashboard address back to the WordPress folder', async () => {
		const fetch = jest.fn( json( 200, { url: 'https://example.com/wp' } ) );

		await expect( lookupSiteUrl( toSiteBase( 'https://example.com/wp/wp-admin/' ), { fetch } ) ).resolves.toEqual( { url: 'https://example.com/wp', reason: 'WordPress is at the typed address', found: true } );
		expect( fetch.mock.calls[ 0 ][ 0 ] ).toBe( 'https://example.com/wp/?rest_route=/&_fields=url,home' );
	} );
} );

describe( 'GrantFlow with a WordPress folder lookup', () => {
	function fakeWindow( { blocked = false } = {} ) {
		const opened = [];

		return {
			opened,
			location: { origin: 'https://support.vendor.example' },
			screen: {},
			addEventListener() {},
			removeEventListener() {},
			open( url, name ) {
				if ( blocked ) {
					opened.push( { url, name, popup: null } );

					return null;
				}

				const popup = {
					closed: false,
					focus() {},
					close() {
						this.closed = true;
					},
					location: { replace: jest.fn() },
				};

				opened.push( { url, name, popup } );

				return popup;
			},
		};
	}

	const flush = () => new Promise( ( resolve ) => setTimeout( resolve, 0 ) );

	test( 'opens the typed address, then moves the popup to the WordPress folder', async () => {
		const win  = fakeWindow();
		const flow = new GrantFlow( { namespace: 'acme', window: win, fetch: () => jsonResponse( { url: 'https://example.com/wp' } ) } );

		flow.setSite( 'https://example.com/' );

		expect( flow.open( 'grant' ) ).toBe( 'opened' );
		expect( win.opened[ 0 ].url ).toBe( 'https://example.com/wp-login.php?action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example' );

		await flush();

		expect( win.opened[ 0 ].popup.location.replace ).toHaveBeenCalledWith(
			'https://example.com/wp/wp-login.php?action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example'
		);

		// Replies are still matched by the origin.
		expect( flow.siteOrigin ).toBe( 'https://example.com' );
		flow.destroy();
	} );

	test( 'looks up the folder again on the next try after a failed lookup', async () => {
		const win     = fakeWindow();
		const replies = [ () => Promise.resolve( { ok: false, status: 503 } ), () => jsonResponse( { url: 'https://example.com/wp' } ) ];
		const fetch   = jest.fn( () => replies.shift()() );
		const flow    = new GrantFlow( { namespace: 'acme', window: win, fetch } );

		flow.setSite( 'https://example.com' );
		flow.open( 'grant' );
		await flush();

		expect( win.opened[ 0 ].popup.location.replace ).not.toHaveBeenCalled();

		// The customer closes the "Page not found" window and tries again.
		win.opened[ 0 ].popup.closed = true;
		flow.open( 'grant' );
		await flush();

		expect( fetch ).toHaveBeenCalledTimes( 2 );
		expect( win.opened[ 1 ].popup.location.replace ).toHaveBeenCalledWith(
			'https://example.com/wp/wp-login.php?action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example'
		);
		flow.destroy();
	} );

	test( 'reuses a folder it found on the next try', async () => {
		const win   = fakeWindow();
		const fetch = jest.fn( () => jsonResponse( { url: 'https://example.com/wp' } ) );
		const flow  = new GrantFlow( { namespace: 'acme', window: win, fetch } );

		flow.setSite( 'https://example.com' );
		flow.open( 'grant' );
		await flush();

		win.opened[ 0 ].popup.closed = true;
		flow.open( 'grant' );
		await flush();

		expect( fetch ).toHaveBeenCalledTimes( 1 );
		expect( win.opened[ 1 ].url ).toBe( 'https://example.com/wp/wp-login.php?action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example' );
		flow.destroy();
	} );

	test( 'leaves the popup alone when WordPress is where the customer said', async () => {
		const win  = fakeWindow();
		const flow = new GrantFlow( { namespace: 'acme', window: win, fetch: () => jsonResponse( { url: 'https://example.com/blog/' } ) } );

		flow.setSite( 'https://example.com/blog/wp-admin/' );
		flow.open( 'grant' );

		expect( win.opened[ 0 ].url ).toBe( 'https://example.com/blog/wp-login.php?action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example' );

		await flush();

		expect( win.opened[ 0 ].popup.location.replace ).not.toHaveBeenCalled();
		flow.destroy();
	} );

	test( 'does not move a popup that already replied', async () => {
		let answer;
		const win  = fakeWindow();
		const flow = new GrantFlow( { namespace: 'acme', window: win, fetch: () => new Promise( ( resolve ) => {
			answer = resolve;
		} ) } );

		flow.setSite( 'https://example.com' );
		flow.open( 'grant' );
		flow.receivedProgress = true;
		answer( { ok: true, json: () => Promise.resolve( { url: 'https://example.com/wp' } ) } );
		await flush();

		expect( win.opened[ 0 ].popup.location.replace ).not.toHaveBeenCalled();
		flow.destroy();
	} );

	test( 'uses the found folder straight away next time', async () => {
		const win   = fakeWindow();
		const fetch = jest.fn( () => jsonResponse( { url: 'https://example.com/wp' } ) );
		const flow  = new GrantFlow( { namespace: 'acme', window: win, fetch } );

		flow.setSite( 'https://example.com' );
		flow.open( 'grant' );
		await flush();
		flow.cancel();

		flow.open( 'revoke' );

		expect( win.opened[ 1 ].url ).toBe( 'https://example.com/wp/wp-login.php?action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example&revoking=true' );
		expect( fetch ).toHaveBeenCalledTimes( 1 );
		flow.destroy();
	} );

	test( 'reports a blocked popup with the found URL', async () => {
		const events = [];
		const win    = fakeWindow( { blocked: true } );
		const flow   = new GrantFlow( {
			namespace: 'acme',
			window:    win,
			fetch:     () => jsonResponse( { url: 'https://example.com/blog' } ),
			onEvent:   ( type, detail ) => events.push( { type, detail } ),
		} );

		flow.setSite( 'https://example.com/' );

		expect( flow.open( 'grant' ) ).toBe( 'blocked' );
		expect( events ).toEqual( [] );

		await flush();

		expect( events ).toEqual( [ {
			type:   'blocked',
			detail: { type: 'grant', url: 'https://example.com/blog/wp-login.php?action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example' },
		} ] );
		flow.destroy();
	} );

	test( 'cancel() during the lookup leaves the popup alone', async () => {
		const win  = fakeWindow();
		const flow = new GrantFlow( { namespace: 'acme', window: win, fetch: () => jsonResponse( { url: 'https://example.com/wp' } ) } );

		flow.setSite( 'https://example.com' );
		flow.open( 'grant' );
		flow.cancel();
		await flush();

		expect( win.opened[ 0 ].popup.location.replace ).not.toHaveBeenCalled();
		expect( win.opened[ 0 ].popup.closed ).toBe( true );
		flow.destroy();
	} );

	test( 'a new site forgets the folder found for the old one', async () => {
		const win  = fakeWindow();
		const flow = new GrantFlow( { namespace: 'acme', window: win, fetch: () => jsonResponse( {} ) } );

		flow.wordpressUrl = 'https://example.com/wp';
		flow.siteBase     = 'https://example.com';
		flow.setSite( 'https://other.example/blog' );

		expect( flow.wordpressUrl ).toBe( '' );
		expect( flow.siteBase ).toBe( 'https://other.example/blog' );
		flow.destroy();
	} );
} );

describe( 'GrantFlow folder lookup logging', () => {
	function popupWindow() {
		return {
			opened:   [],
			location: { origin: 'https://support.vendor.example' },
			screen:   {},
			addEventListener() {},
			removeEventListener() {},
			open( url ) {
				const popup = { closed: false, focus() {}, close() {}, location: { replace: jest.fn() } };

				this.opened.push( { url, popup } );

				return popup;
			},
		};
	}

	const flush = () => new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
	const query = 'action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example';
	let info;

	beforeEach( () => {
		info = jest.spyOn( console, 'info' ).mockImplementation( () => {} );
	} );

	afterEach( () => {
		info.mockRestore();
	} );

	const lines = () => info.mock.calls.map( ( args ) => args.join( ' ' ) );

	test( 'logs nothing when debug is off', async () => {
		const flow = new GrantFlow( { namespace: 'acme', window: popupWindow(), fetch: () => Promise.reject( new TypeError( 'Failed to fetch' ) ) } );

		flow.setSite( 'https://example.com' );
		flow.open( 'grant' );
		await flush();

		expect( info ).not.toHaveBeenCalled();
		flow.destroy();
	} );

	test( 'logs the lookup and why it did not move', async () => {
		const flow = new GrantFlow( { namespace: 'acme', debug: true, window: popupWindow(), fetch: () => Promise.resolve( { ok: false, status: 403 } ) } );

		flow.setSite( 'https://example.com' );
		flow.open( 'grant' );
		await flush();

		expect( lines() ).toEqual( [
			'[trustedlogin-grant] Looking up the WordPress folder for https://example.com',
			'[trustedlogin-grant] Not moving the grant window: status 403',
		] );
		flow.destroy();
	} );

	test( 'logs where it moved the popup, and never the key', async () => {
		const win  = popupWindow();
		const flow = new GrantFlow( {
			namespace: 'acme',
			debug:     true,
			window:    win,
			fetch:     () => Promise.resolve( { ok: true, status: 200, json: () => Promise.resolve( { url: 'https://example.com/wp' } ) } ),
		} );

		flow.setSite( 'https://example.com' );
		flow.open( 'grant' );
		await flush();

		expect( lines() ).toContain( '[trustedlogin-grant] Moved the grant window to https://example.com/wp/wp-login.php?' + query );
		expect( lines().join( '\n' ) ).not.toContain( 'TL.' );
		flow.destroy();
	} );
} );

describe( 'GrantFlow on an address with a path the lookup cannot confirm', () => {
	const query = 'action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example';
	const at    = ( base, revoke = false ) => base + '/wp-login.php?' + query + ( revoke ? '&revoking=true' : '' );

	const root    = 'https://example.com';
	const pricing = 'https://example.com/pricing';
	const blog    = 'https://example.com/blog';

	const blockedLookup = () => Promise.resolve( { ok: false, status: 403 } );
	const neverAnswers  = () => new Promise( () => {} );
	const restIndex     = ( url ) => () => jsonResponse( { url } );

	// Lets the lookup's promise chain finish under fake timers.
	const flush = async () => {
		for ( let i = 0; i < 20; i++ ) {
			await Promise.resolve();
		}
	};

	let win;
	let flow;
	let events;
	let typed;

	function setup( { fetch = blockedLookup, blocked = false, discover = true, debug = false } = {} ) {
		win = {
			opened:   [],
			blocked,
			location: { origin: 'https://support.vendor.example' },
			screen:   {},
			addEventListener() {},
			removeEventListener() {},
			open( url ) {
				if ( this.blocked ) {
					this.opened.push( { url, popup: null } );

					return null;
				}

				const popup = {
					closed: false,
					focus() {},
					close() {
						this.closed = true;
					},
					location: { replace: jest.fn() },
				};

				this.opened.push( { url, popup } );

				return popup;
			},
		};

		events = [];
		flow   = new GrantFlow( {
			namespace: 'acme',
			window:    win,
			fetch:     jest.fn( fetch ),
			discover,
			debug,
			onEvent:   ( type, detail ) => events.push( { type, detail } ),
		} );
	}

	const urls      = () => win.opened.map( ( entry ) => entry.url );
	const lastPopup = () => win.opened[ win.opened.length - 1 ].popup;

	// What the element does on each click: set the typed site, then open.
	async function click( type = 'grant', address = typed ) {
		typed = address;
		flow.setSite( address );

		const result = flow.open( type );

		await flush();

		return result;
	}

	// The customer closes the window without acting, the close watch notices, and they try again.
	async function closeAndRetry( type = 'grant' ) {
		lastPopup().closed = true;
		jest.advanceTimersByTime( 600 );

		return click( type );
	}

	function reply( data, source = lastPopup() ) {
		flow.handleMessage( { origin: root, data, source } );
	}

	beforeEach( () => {
		jest.useFakeTimers();
	} );

	afterEach( () => {
		flow.destroy();
		jest.useRealTimers();
	} );

	test( 'a page address opens at the site root on the next try', async () => {
		setup();
		await click( 'grant', 'https://example.com/pricing/' );

		expect( urls() ).toEqual( [ at( pricing ) ] );

		await closeAndRetry();

		expect( urls() ).toEqual( [ at( pricing ), at( root ) ] );
		expect( events ).toContainEqual( { type: 'popup-closed', detail: { type: 'grant', receivedProgress: false } } );

		reply( { type: 'granted', key: 'TL.page', expiration: 0 } );

		expect( events ).toContainEqual( { type: 'granted', detail: { key: 'TL.page', expiration: 0 } } );
	} );

	test( 'a subfolder site opens under its folder first, then alternates with the root while windows get no reply', async () => {
		setup();
		await click( 'grant', blog );
		await closeAndRetry();
		await closeAndRetry();

		expect( urls() ).toEqual( [ at( blog ), at( root ), at( blog ) ] );
	} );

	test( 'after a reply at the site root, revoke windows stay at the root even when closed unanswered', async () => {
		setup();
		await click( 'grant', pricing );
		await closeAndRetry();

		reply( { type: 'granted', key: 'TL.root', expiration: 0 } );

		await click( 'revoke' );
		await closeAndRetry( 'revoke' );

		expect( urls().slice( 2 ) ).toEqual( [ at( root, true ), at( root, true ) ] );
		expect( flow.wordpressUrl ).toBe( root );

		// The reply settled the address, so the later tries did not look it up.
		expect( flow.fetch ).toHaveBeenCalledTimes( 2 );
	} );

	test( 'a window the site answered does not send the next try to the root', async () => {
		setup();
		await click( 'grant', blog );
		reply( { type: 'granting' } );

		await closeAndRetry();

		expect( urls() ).toEqual( [ at( blog ), at( blog ) ] );
	} );

	test( 'a folder found by the lookup survives a reply from the grant window', async () => {
		setup( { fetch: restIndex( 'https://example.com/wp' ) } );
		await click( 'grant', root );

		expect( lastPopup().location.replace ).toHaveBeenCalledWith( at( 'https://example.com/wp' ) );

		reply( { type: 'granting' } );
		flow.fetch = jest.fn( blockedLookup );
		await closeAndRetry();

		expect( urls()[ 1 ] ).toBe( at( 'https://example.com/wp' ) );
		expect( flow.fetch ).not.toHaveBeenCalled();
	} );

	test( 'a site root stays at the root', async () => {
		setup();
		await click( 'grant', root );
		await closeAndRetry();

		expect( urls() ).toEqual( [ at( root ), at( root ) ] );
	} );

	test( 'a close watch left from a window closed just before a new try cannot switch the address twice', async () => {
		setup();
		await click( 'grant', pricing );

		// Closed, and Grant clicked again before the 500 ms watch noticed.
		lastPopup().closed = true;
		jest.advanceTimersByTime( 100 );
		await click();

		expect( urls() ).toEqual( [ at( pricing ), at( pricing ) ] );

		// The second window closes unanswered and the page stays quiet for a while.
		lastPopup().closed = true;
		jest.advanceTimersByTime( 3000 );
		await click();

		expect( urls()[ 2 ] ).toBe( at( root ) );
	} );

	test( 'typing another address starts over under that address', async () => {
		setup();
		await click( 'grant', pricing );
		await closeAndRetry();

		expect( urls()[ 1 ] ).toBe( at( root ) );

		lastPopup().closed = true;
		jest.advanceTimersByTime( 600 );
		await click( 'grant', 'https://example.com/contact' );

		expect( urls()[ 2 ] ).toBe( at( 'https://example.com/contact' ) );
	} );

	test( 'typing another address and then the first one again starts under the first address\'s path', async () => {
		setup();
		await click( 'grant', pricing );

		// The window closes unanswered: the root is next for this address.
		lastPopup().closed = true;
		jest.advanceTimersByTime( 600 );

		await click( 'grant', 'https://other.example' );
		lastPopup().closed = true;
		jest.advanceTimersByTime( 600 );

		await click( 'grant', pricing );

		expect( urls() ).toEqual( [ at( pricing ), at( 'https://other.example' ), at( pricing ) ] );
	} );

	test( 'a window closed before a slow lookup gives up still opens the next try at the root', async () => {
		setup( { fetch: neverAnswers } );
		await click( 'grant', pricing );
		jest.advanceTimersByTime( 1000 );
		await flush();

		await closeAndRetry();

		expect( urls()[ 1 ] ).toBe( at( root ) );

		// The first lookup's late answer belongs to the earlier window.
		jest.advanceTimersByTime( 3000 );
		await flush();

		expect( win.opened[ 1 ].popup.location.replace ).not.toHaveBeenCalled();
	} );

	test( 'a page address whose lookup timed out opens at the root on the next try', async () => {
		setup( { fetch: neverAnswers } );
		await click( 'grant', pricing );
		jest.advanceTimersByTime( 3000 );
		await flush();

		expect( lastPopup().location.replace ).not.toHaveBeenCalled();

		await closeAndRetry();

		expect( urls()[ 1 ] ).toBe( at( root ) );
	} );

	describe( 'when the popup is blocked', () => {
		const blockedUrls = () => events.filter( ( event ) => 'blocked' === event.type ).map( ( event ) => event.detail.url );

		test( 'the fallback link on a page address goes to the site root on the next click, then back', async () => {
			setup( { blocked: true } );

			expect( await click( 'grant', pricing ) ).toBe( 'blocked' );
			await click();
			await click();

			expect( blockedUrls() ).toEqual( [ at( pricing ), at( root ), at( pricing ) ] );
		} );

		test( 'the same happens with the folder lookup turned off', async () => {
			setup( { blocked: true, discover: false } );

			await click( 'grant', pricing );
			await click();

			expect( blockedUrls() ).toEqual( [ at( pricing ), at( root ) ] );
			expect( flow.fetch ).not.toHaveBeenCalled();
		} );

		test( 'the fallback link goes to the folder the lookup found, and stays there', async () => {
			setup( { blocked: true, fetch: restIndex( 'https://example.com/wp' ) } );

			await click( 'grant', pricing );
			await click();

			expect( blockedUrls() ).toEqual( [ at( 'https://example.com/wp' ), at( 'https://example.com/wp' ) ] );
		} );

		test( 'a reply from the fallback tab keeps the address that link opened', async () => {
			setup( { blocked: true } );
			await click( 'grant', pricing );

			// The link opened the typed address, and that tab answered.
			reply( { type: 'granted', key: 'TL.tab', expiration: 0 }, {} );

			expect( events ).toContainEqual( { type: 'granted', detail: { key: 'TL.tab', expiration: 0 } } );

			win.blocked = false;
			await click( 'revoke' );

			expect( urls()[ 1 ] ).toBe( at( pricing, true ) );
		} );

		test( 'a key pasted by hand keeps the address the link opened', async () => {
			setup( { blocked: true } );
			await click( 'grant', blog );

			// The element's manual key entry.
			flow.cancel();
			flow.setSite( blog );
			flow.confirmOpenedSite();

			win.blocked = false;
			await click( 'revoke' );

			expect( urls()[ 1 ] ).toBe( at( blog, true ) );
		} );

		test( 'a key pasted by hand after the site changed does not keep the old address', async () => {
			setup( { blocked: true } );
			await click( 'grant', blog );

			flow.cancel();
			flow.setSite( pricing );
			flow.confirmOpenedSite();

			expect( flow.wordpressUrl ).toBe( '' );
		} );
	} );

	describe( 'debug log of the switch', () => {
		let info;

		const switchLines = () => info.mock.calls.map( ( args ) => args.join( ' ' ) ).filter( ( line ) => line.includes( 'the next try opens at' ) );

		beforeEach( () => {
			info = jest.spyOn( console, 'info' ).mockImplementation( () => {} );
		} );

		afterEach( () => {
			info.mockRestore();
		} );

		test( 'names each direction of the switch for a page address', async () => {
			setup( { debug: true } );
			await click( 'grant', pricing );
			await closeAndRetry();
			await closeAndRetry();

			expect( switchLines() ).toEqual( [
				'[trustedlogin-grant] No reply from https://example.com/pricing; the next try opens at https://example.com',
				'[trustedlogin-grant] No reply from https://example.com either; the next try opens at https://example.com/pricing',
			] );
		} );

		test( 'says nothing for a site root', async () => {
			setup( { debug: true } );
			await click( 'grant', root );
			await closeAndRetry();

			expect( switchLines() ).toEqual( [] );
		} );

		test( 'says nothing once the WordPress folder is known', async () => {
			setup( { debug: true, fetch: restIndex( pricing ) } );
			await click( 'grant', pricing );
			await closeAndRetry();

			expect( switchLines() ).toEqual( [] );
		} );
	} );
} );

describe( 'review fixes', () => {
	test.each( [
		[ 'http://[::1]:8080/wp', true ],
		[ 'https://[2001:db8::1]/', true ],
		[ 'http://wordpress:8080', true ],
		[ 'a', false ],
		[ 'wordpress', false ],
	] )( 'isPlausibleSiteUrl( %p ) is %p', ( input, expected ) => {
		expect( isPlausibleSiteUrl( input ) ).toBe( expected );
	} );

	describe( 'GrantFlow callbacks', () => {
		const SITE  = 'https://customer.example';
		const OTHER = 'https://other.example';
		let popups;
		let originalOpen;

		function fakePopup() {
			return {
				closed: false,
				focus() {},
				close() {
					this.closed = true;
				},
			};
		}

		function reply( data, origin, source ) {
			window.dispatchEvent( new MessageEvent( 'message', { data, origin, source } ) );
		}

		beforeEach( () => {
			popups       = [];
			originalOpen = window.open;
			window.open  = jest.fn( () => {
				const popup = fakePopup();

				popups.push( popup );

				return popup;
			} );
		} );

		afterEach( () => {
			window.open = originalOpen;
		} );

		test( 'a granted callback that starts a new grant keeps the new popup open', () => {
			const events = [];
			let flow;

			flow = new GrantFlow( {
				namespace: 'acme',
				discover:  false,
				onEvent:   ( type, detail ) => {
					events.push( [ type, detail ] );

					if ( 'granted' === type && 'FIRST' === detail.key ) {
						flow.cancel();
						flow.setSite( OTHER );
						flow.open( 'grant' );
					}
				},
			} );

			flow.setSite( SITE );
			flow.open( 'grant' );
			reply( { type: 'granted', key: 'FIRST' }, SITE, popups[ 0 ] );

			expect( popups ).toHaveLength( 2 );
			expect( popups[ 0 ].closed ).toBe( true );
			expect( popups[ 1 ].closed ).toBe( false );

			reply( { type: 'granted', key: 'SECOND' }, OTHER, popups[ 1 ] );

			expect( events.filter( ( [ type ] ) => 'granted' === type ).map( ( [ , detail ] ) => detail.key ) ).toEqual( [ 'FIRST', 'SECOND' ] );
			flow.destroy();
		} );

		test( 'a message callback that cancels stops the reply it came with', () => {
			const events = [];
			let flow;

			flow = new GrantFlow( {
				namespace: 'acme',
				discover:  false,
				onEvent:   ( type ) => {
					events.push( type );

					if ( 'message' === type ) {
						flow.cancel();
					}
				},
			} );

			flow.setSite( SITE );
			flow.open( 'grant' );
			reply( { type: 'granted', key: 'KEY' }, SITE, popups[ 0 ] );

			expect( events ).toEqual( [ 'message' ] );
			flow.destroy();
		} );
	} );
} );

describe( 'GrantFlow when the site changes during an attempt', () => {
	const ORIGIN = 'https://example.com';

	function setup() {
		const popups = [];
		const events = [];
		const win    = {
			location: { origin: 'https://support.vendor.example' },
			screen:   {},
			addEventListener() {},
			removeEventListener() {},
			open() {
				const popup = {
					closed: false,
					focus() {},
					close() {
						this.closed = true;
					},
				};

				popups.push( popup );

				return popup;
			},
		};

		const flow = new GrantFlow( {
			namespace: 'acme',
			window:    win,
			discover:  false,
			onEvent:   ( type, detail ) => events.push( { type, detail } ),
		} );

		const reply = ( data ) => flow.handleMessage( { origin: ORIGIN, data, source: popups[ popups.length - 1 ] } );

		return { flow, popups, events, reply };
	}

	test( 'a reply for the old address is not taken after the site changes', () => {
		const { flow, popups, events, reply } = setup();

		flow.setSite( ORIGIN + '/one' );
		flow.open( 'grant' );
		flow.setSite( ORIGIN + '/two' );

		reply( { type: 'granted', key: 'FROM-ONE' } );

		expect( events.map( ( event ) => event.type ) ).not.toContain( 'granted' );
		expect( popups[ 0 ].closed ).toBe( true );
		flow.destroy();
	} );

	test( 'setting the same address again keeps the attempt', () => {
		const { flow, popups, events, reply } = setup();

		flow.setSite( ORIGIN + '/one' );
		flow.open( 'grant' );
		flow.setSite( ORIGIN + '/one/' );

		reply( { type: 'granted', key: 'FROM-ONE' } );

		expect( events ).toContainEqual( { type: 'granted', detail: { key: 'FROM-ONE', expiration: undefined } } );
		expect( popups ).toHaveLength( 1 );
		flow.destroy();
	} );
} );
