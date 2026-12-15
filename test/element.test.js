/**
 * <trustedlogin-grant> in jsdom. Popups are fake window objects, and replies
 * are MessageEvents dispatched on window with the origin and source the
 * browser would set.
 */
import { defineTrustedLoginGrant } from '../src/index.js';
import { forgetAbandonedFallbacks } from '../src/flow.js';

const SITE   = 'https://customer.example';
const OPENER = window.location.origin;

let opened;

function fakePopup() {
	const popup = {
		closed: false,
		focused: 0,
		focus() {
			this.focused++;
		},
		close() {
			this.closed = true;
		},
	};

	return popup;
}

/**
 * window.open stand-in. Pass `blocked: true` to simulate a popup blocker.
 */
function mockOpen( { blocked = false } = {} ) {
	window.open = jest.fn( ( url, name, features ) => {
		const popup = blocked ? null : fakePopup();

		opened.push( { url, name, features, popup } );

		return popup;
	} );
}

function mount( attrs = 'namespace="acme"', { inForm = true } = {} ) {
	const markup = `<trustedlogin-grant ${ attrs }></trustedlogin-grant>`;

	document.body.innerHTML = inForm ? `<form id="f">${ markup }</form>` : markup;

	return document.querySelector( 'trustedlogin-grant' );
}

function part( el, name ) {
	return el.shadowRoot.querySelector( `[part="${ name }"]` );
}

function typeUrl( el, value ) {
	const input = part( el, 'input' );

	input.value = value;
	input.dispatchEvent( new Event( 'input' ) );
}

function clickGrant( el ) {
	part( el, 'button' ).click();
}

// Enter in the URL box runs the same handler as the button, even while the
// button is disabled.
function pressEnter( el ) {
	part( el, 'input' ).dispatchEvent( new KeyboardEvent( 'keydown', { key: 'Enter' } ) );
}

function reply( data, { origin = SITE, source } = {} ) {
	window.dispatchEvent( new MessageEvent( 'message', { data, origin, source } ) );
}

function record( el, type ) {
	const seen = [];

	el.addEventListener( type, ( event ) => seen.push( event ) );

	return seen;
}

beforeEach( () => {
	opened = [];
	mockOpen();

	// Each test stands for a fresh page load.
	forgetAbandonedFallbacks();
} );

afterEach( () => {
	document.body.innerHTML = '';
	jest.useRealTimers();
} );

describe( 'rendering', () => {
	test( 'is registered and renders a URL box and a Grant Access button', () => {
		const el = mount();

		expect( customElements.get( 'trustedlogin-grant' ) ).toBeDefined();
		expect( part( el, 'input' ).type ).toBe( 'url' );
		expect( part( el, 'button' ).textContent ).toBe( 'Grant Access' );
		expect( el.getAttribute( 'state' ) ).toBe( 'idle' );
	} );

	test( 'enables the button only once the URL looks like a site', () => {
		const el = mount();

		expect( part( el, 'button' ).disabled ).toBe( true );

		typeUrl( el, 'a' );
		expect( part( el, 'button' ).disabled ).toBe( true );

		typeUrl( el, 'customer.example' );
		expect( part( el, 'button' ).disabled ).toBe( false );
	} );

	test( 'exposes every documented ::part', () => {
		const el    = mount();
		const parts = [ ...el.shadowRoot.querySelectorAll( '[part]' ) ].map( ( node ) => node.getAttribute( 'part' ) );

		expect( parts ).toEqual( expect.arrayContaining( [
			'container', 'label', 'row', 'input', 'button', 'status', 'error',
			'fallback', 'fallback-link', 'manual', 'manual-label', 'manual-hint',
			'manual-input', 'manual-button',
		] ) );
	} );
} );

describe( 'grant', () => {
	test( 'opens the client grant page for the site and namespace', () => {
		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		expect( opened ).toHaveLength( 1 );
		expect( opened[ 0 ].url ).toBe( `${ SITE }/wp-login.php?action=trustedlogin&ns=acme&origin=${ encodeURIComponent( OPENER ) }` );
		expect( el.state ).toBe( 'granting' );
		expect( part( el, 'button' ).disabled ).toBe( true );
	} );

	test( 'stores "<site URL> 🔗 <key>" and fires granted and change', () => {
		const el      = mount( 'namespace="acme" name="support_access"' );
		const granted = record( el, 'granted' );
		const changed = record( el, 'change' );

		typeUrl( el, SITE );
		clickGrant( el );

		const popup = opened[ 0 ].popup;

		reply( { type: 'granting' }, { source: popup } );
		reply( { type: 'granted', key: 'KEY123', expiration: 0 }, { source: popup } );

		const expected = SITE + ' \u{1F517} KEY123';

		expect( el.value ).toBe( expected );
		expect( el.grantKey ).toBe( 'KEY123' );
		expect( el.state ).toBe( 'granted' );
		expect( part( el, 'button' ).textContent ).toBe( 'Revoke Access' );
		expect( popup.closed ).toBe( true );

		expect( granted ).toHaveLength( 1 );
		expect( granted[ 0 ].detail ).toEqual( { siteUrl: SITE, key: 'KEY123', value: expected, source: 'popup' } );
		expect( granted[ 0 ].bubbles ).toBe( true );
		expect( granted[ 0 ].composed ).toBe( true );
		expect( changed ).toHaveLength( 1 );

		const hidden = el.querySelector( 'input[type="hidden"]' );

		expect( hidden.name ).toBe( 'support_access' );
		expect( hidden.value ).toBe( expected );
	} );

	test( 'adds https:// to a bare host name', () => {
		const el      = mount();
		const granted = record( el, 'granted' );

		typeUrl( el, 'customer.example' );
		clickGrant( el );

		expect( part( el, 'input' ).value ).toBe( SITE );
		expect( opened[ 0 ].url ).toBe( `${ SITE }/wp-login.php?action=trustedlogin&ns=acme&origin=${ encodeURIComponent( OPENER ) }` );

		reply( { type: 'granted', key: 'K' }, { source: opened[ 0 ].popup } );

		expect( granted[ 0 ].detail.siteUrl ).toBe( SITE );
		expect( el.value ).toBe( SITE + ' \u{1F517} K' );
	} );

	test.each( [
		[ 'a non-http scheme', 'javascript:alert(1)' ],
		[ 'an ftp URL', 'ftp://customer.example' ],
		[ 'a URL with the key separator in it', SITE + '/\u{1F517}' ],
	] )( 'rejects %s with an invalid-url error and opens nothing', ( label, url ) => {
		const el     = mount();
		const errors = record( el, 'grant-error' );

		typeUrl( el, url );
		pressEnter( el );

		expect( opened ).toHaveLength( 0 );
		expect( errors.map( ( e ) => e.detail.code ) ).toEqual( [ 'invalid-url' ] );
		expect( part( el, 'error' ).hidden ).toBe( false );
		expect( part( el, 'input' ).getAttribute( 'aria-invalid' ) ).toBe( 'true' );
	} );

	test( 'a second click focuses the open popup instead of opening another', () => {
		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		const input = part( el, 'input' );

		input.dispatchEvent( new KeyboardEvent( 'keydown', { key: 'Enter' } ) );

		expect( opened ).toHaveLength( 1 );
		expect( opened[ 0 ].popup.focused ).toBe( 1 );
	} );

	test( 'shows the client message on grant_error and offers manual entry', () => {
		const el     = mount();
		const errors = record( el, 'grant-error' );

		typeUrl( el, SITE );
		clickGrant( el );
		reply( { type: 'grant_error', code: 'user_exists', message: 'A support user already exists.' }, { source: opened[ 0 ].popup } );

		expect( errors[ 0 ].detail ).toEqual( { code: 'grant-failed', message: 'A support user already exists.', clientCode: 'user_exists' } );
		expect( part( el, 'error' ).textContent ).toBe( 'A support user already exists.' );
		expect( part( el, 'manual' ).hidden ).toBe( false );
		expect( el.state ).toBe( 'idle' );
		expect( el.value ).toBe( '' );
	} );

	test( 'a granted reply without a key fires an error and stores nothing', () => {
		const el      = mount();
		const errors  = record( el, 'grant-error' );
		const granted = record( el, 'granted' );

		typeUrl( el, SITE );
		clickGrant( el );
		reply( { type: 'granted', key: '' }, { source: opened[ 0 ].popup } );

		expect( granted ).toHaveLength( 0 );
		expect( errors[ 0 ].detail.code ).toBe( 'key-missing' );
		expect( part( el, 'manual' ).hidden ).toBe( false );
	} );
} );

describe( 'message checks', () => {
	function startGrant( url = SITE ) {
		const el = mount();

		typeUrl( el, url );
		clickGrant( el );

		return { el, popup: opened[ 0 ].popup };
	}

	test.each( [
		[ 'a different host', 'https://evil.example' ],
		[ 'a different scheme', 'http://customer.example' ],
		[ 'a different port', 'https://customer.example:8443' ],
		[ 'an unparseable origin', 'null' ],
		[ 'an empty origin', '' ],
	] )( 'ignores a reply from %s', ( label, origin ) => {
		const { el, popup } = startGrant();

		reply( { type: 'granted', key: 'FORGED' }, { origin, source: popup } );

		expect( el.value ).toBe( '' );
		expect( el.state ).toBe( 'granting' );
	} );

	test( 'ignores a same-origin reply from a window it did not open', () => {
		const { el } = startGrant();

		reply( { type: 'granted', key: 'FORGED' }, { source: fakePopup() } );

		expect( el.value ).toBe( '' );
	} );

	test( 'ignores a reply with no source while its popup is open', () => {
		const { el } = startGrant();

		reply( { type: 'granted', key: 'FORGED' }, { source: null } );

		expect( el.value ).toBe( '' );
		expect( el.state ).toBe( 'granting' );
	} );

	test( 'names each popup window uniquely', () => {
		document.body.innerHTML = '<trustedlogin-grant namespace="acme"></trustedlogin-grant><trustedlogin-grant namespace="acme"></trustedlogin-grant>';

		const [ one, two ] = document.querySelectorAll( 'trustedlogin-grant' );

		typeUrl( one, SITE );
		clickGrant( one );
		typeUrl( two, SITE );
		clickGrant( two );

		expect( opened[ 0 ].name ).toMatch( /^TrustedLoginGrant_[a-z0-9]+_\d+$/ );
		expect( opened[ 0 ].name ).not.toBe( opened[ 1 ].name );
	} );

	test( 'ignores replies before any grant starts', () => {
		const el = mount();

		typeUrl( el, SITE );
		reply( { type: 'granted', key: 'EARLY' } );

		expect( el.value ).toBe( '' );
	} );

	test( 'ignores replies once the flow has finished', () => {
		const { el, popup } = startGrant();

		reply( { type: 'grant_error', message: 'no' }, { source: popup } );
		reply( { type: 'granted', key: 'LATE' }, { source: popup } );

		expect( el.value ).toBe( '' );
	} );

	test( 'ignores replies with no type or an unknown type', () => {
		const { el, popup } = startGrant();

		reply( null, { source: popup } );
		reply( { type: 'something_else', key: 'X' }, { source: popup } );

		expect( el.value ).toBe( '' );
		expect( el.state ).toBe( 'granting' );
	} );
} );

describe( 'blocked popup', () => {
	test( 'shows a fallback link and the manual key box', () => {
		mockOpen( { blocked: true } );

		const el     = mount();
		const errors = record( el, 'grant-error' );

		typeUrl( el, SITE );
		clickGrant( el );

		const link = part( el, 'fallback-link' );

		expect( errors[ 0 ].detail.code ).toBe( 'popup-blocked' );
		expect( part( el, 'fallback' ).hidden ).toBe( false );
		expect( link.getAttribute( 'href' ) ).toBe( opened[ 0 ].url );
		expect( link.getAttribute( 'target' ) ).toBe( '_blank' );
		expect( link.getAttribute( 'rel' ) ).toBe( 'opener' );
		expect( part( el, 'manual' ).hidden ).toBe( false );
		expect( el.state ).toBe( 'idle' );
	} );

	test( 'still accepts the reply from the tab opened by the fallback link', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		const fallbackTab = { closed: false };

		reply( { type: 'granted', key: 'FROM-TAB' }, { source: fallbackTab } );

		expect( el.grantKey ).toBe( 'FROM-TAB' );
		expect( part( el, 'error' ).hidden ).toBe( true );
	} );
} );

describe( 'popup closed early', () => {
	test( 'reports popup-closed and offers manual entry', () => {
		jest.useFakeTimers();

		const el     = mount();
		const errors = record( el, 'grant-error' );

		typeUrl( el, SITE );
		clickGrant( el );

		opened[ 0 ].popup.closed = true;
		jest.advanceTimersByTime( 600 );

		expect( errors.map( ( e ) => e.detail.code ) ).toEqual( [ 'popup-closed' ] );
		expect( part( el, 'error' ).textContent ).toBe( 'The window closed before access was granted. If it showed "Page not found", log in to your site in this browser and click Grant Access again. Still not found? Open your WordPress dashboard and enter its address as your site URL.' );
		expect( part( el, 'manual' ).hidden ).toBe( false );
		expect( el.state ).toBe( 'idle' );
		expect( part( el, 'button' ).disabled ).toBe( false );
	} );

	test( 'a revoke window closed early says revoke, not grant', () => {
		jest.useFakeTimers();

		const el = mount();

		el.value = SITE + ' \u{1F517} KEY';
		clickGrant( el );

		opened[ 0 ].popup.closed = true;
		jest.advanceTimersByTime( 600 );

		expect( part( el, 'error' ).textContent ).toBe( 'The window closed before access was revoked. Click Revoke Access to try again.' );
		expect( part( el, 'manual' ).hidden ).toBe( true );
		expect( el.grantKey ).toBe( 'KEY' );
	} );

	test( 'is quiet when the popup closes after reporting progress', () => {
		jest.useFakeTimers();

		const el     = mount();
		const errors = record( el, 'grant-error' );

		typeUrl( el, SITE );
		clickGrant( el );
		reply( { type: 'granting' }, { source: opened[ 0 ].popup } );

		opened[ 0 ].popup.closed = true;
		jest.advanceTimersByTime( 600 );

		expect( errors ).toHaveLength( 0 );
		expect( el.state ).toBe( 'idle' );
	} );

	const login = ( base, revoke = false ) => `${ base }/wp-login.php?action=trustedlogin&ns=acme&origin=${ encodeURIComponent( OPENER ) }` + ( revoke ? '&revoking=true' : '' );

	test( 'on an address with a path, the next click opens at the site root', () => {
		jest.useFakeTimers();

		const el = mount();

		typeUrl( el, SITE + '/pricing' );
		clickGrant( el );

		opened[ 0 ].popup.closed = true;
		jest.advanceTimersByTime( 600 );
		clickGrant( el );

		expect( opened.map( ( entry ) => entry.url ) ).toEqual( [ login( SITE + '/pricing' ), login( SITE ) ] );
	} );

	test( 'a key pasted from a window on a subfolder keeps that folder for the revoke', () => {
		jest.useFakeTimers();

		const el = mount();

		typeUrl( el, SITE + '/blog' );
		clickGrant( el );

		// The grant worked, but its reply never arrived; the customer copies the key.
		opened[ 0 ].popup.closed = true;
		jest.advanceTimersByTime( 600 );

		part( el, 'manual-input' ).value = 'MANUAL';
		part( el, 'manual-button' ).click();

		expect( el.value ).toBe( SITE + '/blog \u{1F517} MANUAL' );

		clickGrant( el );

		expect( opened[ 1 ].url ).toBe( login( SITE + '/blog', true ) );
	} );
} );

describe( 'manual key entry', () => {
	function blockedGrant() {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		return el;
	}

	test( 'a pasted key is stored like a popup grant', () => {
		const el      = blockedGrant();
		const granted = record( el, 'granted' );

		part( el, 'manual-input' ).value = '  PASTED-KEY  ';
		part( el, 'manual-button' ).click();

		expect( el.value ).toBe( SITE + ' \u{1F517} PASTED-KEY' );
		expect( granted[ 0 ].detail.source ).toBe( 'manual' );
		expect( part( el, 'manual' ).hidden ).toBe( true );
		expect( el.state ).toBe( 'granted' );
	} );

	test( 'Enter in the key box applies it and does not submit the form', () => {
		const el     = blockedGrant();
		const submit = jest.fn( ( e ) => e.preventDefault() );

		document.getElementById( 'f' ).addEventListener( 'submit', submit );

		const input = part( el, 'manual-input' );
		const enter = new KeyboardEvent( 'keydown', { key: 'Enter', cancelable: true } );

		input.value = 'ENTER-KEY';
		input.dispatchEvent( enter );

		expect( enter.defaultPrevented ).toBe( true );
		expect( el.grantKey ).toBe( 'ENTER-KEY' );
		expect( submit ).not.toHaveBeenCalled();
	} );

	test( 'an empty key is refused', () => {
		const el     = blockedGrant();
		const errors = record( el, 'grant-error' );

		part( el, 'manual-button' ).click();

		expect( errors[ 0 ].detail.code ).toBe( 'manual-key-missing' );
		expect( el.value ).toBe( '' );
	} );
} );

describe( 'revoke', () => {
	function granted() {
		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );
		reply( { type: 'granted', key: 'KEY' }, { source: opened[ 0 ].popup } );

		return el;
	}

	test( 'opens the revoke page and stores the URL alone once revoked', () => {
		const el      = granted();
		const revoked = record( el, 'revoked' );

		clickGrant( el );

		expect( opened[ 1 ].url ).toBe( `${ SITE }/wp-login.php?action=trustedlogin&ns=acme&origin=${ encodeURIComponent( OPENER ) }&revoking=true` );
		expect( el.state ).toBe( 'revoking' );

		reply( { type: 'revoking' }, { source: opened[ 1 ].popup } );
		reply( { type: 'revoked' }, { source: opened[ 1 ].popup } );

		expect( el.value ).toBe( SITE );
		expect( el.grantKey ).toBe( '' );
		expect( el.state ).toBe( 'idle' );
		expect( revoked[ 0 ].detail ).toEqual( { siteUrl: SITE, value: SITE, confirmed: true } );
		expect( part( el, 'status' ).textContent ).toBe( 'Access revoked.' );
	} );

	test( 'on timeout, clears the key and tells the customer to check their site', () => {
		jest.useFakeTimers();

		const el      = granted();
		const errors  = record( el, 'grant-error' );
		const revoked = record( el, 'revoked' );

		clickGrant( el );
		reply( { type: 'revoking' }, { source: opened[ 1 ].popup } );

		jest.advanceTimersByTime( 14999 );
		expect( errors ).toHaveLength( 0 );

		jest.advanceTimersByTime( 1 );
		expect( errors.map( ( e ) => e.detail.code ) ).toEqual( [ 'revoke-timeout' ] );
		expect( part( el, 'error' ).textContent ).toContain( 'Users screen' );
		expect( el.state ).toBe( 'idle' );
		expect( el.grantKey ).toBe( '' );
		expect( el.value ).toBe( SITE );
		expect( revoked[ 0 ].detail ).toEqual( { siteUrl: SITE, value: SITE, confirmed: false } );
		expect( part( el, 'status' ).textContent ).toBe( '' );
		expect( opened[ 1 ].popup.closed ).toBe( true );

		// A late reply changes nothing.
		reply( { type: 'revoked' }, { source: opened[ 1 ].popup } );
		expect( revoked ).toHaveLength( 1 );
	} );

	test( 'honors the revoke-timeout attribute', () => {
		jest.useFakeTimers();

		const el     = granted();
		const errors = record( el, 'grant-error' );

		el.setAttribute( 'revoke-timeout', '2000' );
		clickGrant( el );
		reply( { type: 'revoking' }, { source: opened[ 1 ].popup } );
		jest.advanceTimersByTime( 2000 );

		expect( errors.map( ( e ) => e.detail.code ) ).toEqual( [ 'revoke-timeout' ] );
	} );

	test( 'revoke_error keeps the grant', () => {
		const el     = granted();
		const errors = record( el, 'grant-error' );

		clickGrant( el );
		reply( { type: 'revoke_error', message: 'Could not revoke.' }, { source: opened[ 1 ].popup } );

		expect( errors[ 0 ].detail.code ).toBe( 'revoke-failed' );
		expect( el.state ).toBe( 'granted' );
		expect( el.grantKey ).toBe( 'KEY' );
	} );
} );

describe( 'several elements on one page', () => {
	function mountTwo() {
		document.body.innerHTML = `
			<form><trustedlogin-grant namespace="acme" name="one"></trustedlogin-grant></form>
			<form><trustedlogin-grant namespace="acme" name="two"></trustedlogin-grant></form>`;

		return [ ...document.querySelectorAll( 'trustedlogin-grant' ) ];
	}

	test( 'each reply reaches only the element whose popup sent it', () => {
		const [ one, two ] = mountTwo();

		[ one, two ].forEach( ( el ) => {
			typeUrl( el, SITE );
			clickGrant( el );
		} );

		expect( opened[ 0 ].name ).not.toBe( opened[ 1 ].name );

		reply( { type: 'granted', key: 'KEY-ONE' }, { source: opened[ 0 ].popup } );

		expect( one.grantKey ).toBe( 'KEY-ONE' );
		expect( two.grantKey ).toBe( '' );

		reply( { type: 'granted', key: 'KEY-TWO' }, { source: opened[ 1 ].popup } );

		expect( one.grantKey ).toBe( 'KEY-ONE' );
		expect( two.grantKey ).toBe( 'KEY-TWO' );
	} );

	test( 'two blocked elements do not both take one reply', () => {
		mockOpen( { blocked: true } );

		const [ one, two ] = mountTwo();

		[ one, two ].forEach( ( el ) => {
			typeUrl( el, SITE );
			clickGrant( el );
		} );

		reply( { type: 'granted', key: 'ONE-TAB' }, { source: { closed: false } } );

		expect( [ one.grantKey, two.grantKey ].filter( ( k ) => 'ONE-TAB' === k ) ).toHaveLength( 1 );
	} );

	describe( 'two blocked elements for two WordPress folders on one domain', () => {
		function blockedPair() {
			mockOpen( { blocked: true } );

			const [ one, two ] = mountTwo();
			const errors       = [ record( one, 'grant-error' ), record( two, 'grant-error' ) ];

			typeUrl( one, SITE + '/one' );
			clickGrant( one );
			typeUrl( two, SITE + '/two' );
			clickGrant( two );

			return { one, two, errors };
		}

		test( 'a tab reply goes to neither, and both ask for the key', () => {
			const { one, two, errors } = blockedPair();
			const tab                  = { closed: false };

			reply( { type: 'granting' }, { source: tab } );
			reply( { type: 'granted', key: 'WHICH' }, { source: tab } );

			[ one, two ].forEach( ( el, i ) => {
				expect( el.value ).not.toContain( 'WHICH' );
				expect( part( el, 'error' ).textContent ).toBe( 'This field cannot tell which tab sent the reply. Copy the access key shown in the tab and paste it below.' );
				expect( part( el, 'manual' ).hidden ).toBe( false );

				// Once per attempt, not once per message.
				expect( errors[ i ].map( ( e ) => e.detail.code ) ).toEqual( [ 'popup-blocked', 'reply-ambiguous' ] );
			} );
		} );

		test( 'after one field takes a pasted key, the same tab still does not reach the other', () => {
			const { one, two } = blockedPair();
			const tab          = { closed: false };

			reply( { type: 'granting' }, { source: tab } );

			part( one, 'manual-input' ).value = 'PASTED';
			part( one, 'manual-button' ).click();

			reply( { type: 'granted', key: 'WHICH' }, { source: tab } );

			expect( one.value ).toBe( SITE + '/one \u{1F517} PASTED' );
			expect( two.value ).not.toContain( 'WHICH' );
		} );

		test( 'after the first field takes a pasted key, a new tab reply still asks the other field for the key', () => {
			const { one, two } = blockedPair();

			part( one, 'manual-input' ).value = 'PASTED';
			part( one, 'manual-button' ).click();

			// The first field's tab still shows its key, and the client SDK posts
			// `granted` again each time that page loads.
			reply( { type: 'granted', key: 'MAYBE-ONE' }, { source: { closed: false } } );

			expect( one.value ).toBe( SITE + '/one \u{1F517} PASTED' );
			expect( two.value ).not.toContain( 'MAYBE-ONE' );
			expect( part( two, 'manual' ).hidden ).toBe( false );
		} );

		test( 'a blocked revoke says to check the Users screen', () => {
			mockOpen( { blocked: true } );

			const [ one, two ] = mountTwo();

			one.value = SITE + '/one \u{1F517} KEY-ONE';
			two.value = SITE + '/two \u{1F517} KEY-TWO';
			clickGrant( one );
			clickGrant( two );

			reply( { type: 'revoked' }, { source: { closed: false } } );

			[ one, two ].forEach( ( el ) => {
				expect( el.value ).toContain( 'KEY-' );
				expect( part( el, 'error' ).textContent ).toBe( 'This field cannot tell which tab sent the reply. Check the Users screen on your site and delete the support user if it is still there.' );
			} );
		} );
	} );
} );

describe( 'form submission', () => {
	test( 'the value submits with the form under the name attribute', () => {
		const el = mount( 'namespace="acme" name="tl_access"' );

		typeUrl( el, SITE );
		clickGrant( el );
		reply( { type: 'granted', key: 'SUBMIT-KEY' }, { source: opened[ 0 ].popup } );

		const data = new FormData( document.getElementById( 'f' ) );

		expect( data.get( 'tl_access' ) ).toBe( SITE + ' \u{1F517} SUBMIT-KEY' );
	} );

	test( 'name defaults to "trustedlogin" and follows attribute changes', () => {
		const el = mount();
		const f  = document.getElementById( 'f' );

		expect( new FormData( f ).has( 'trustedlogin' ) ).toBe( true );

		el.setAttribute( 'name', 'renamed' );

		expect( new FormData( f ).has( 'renamed' ) ).toBe( true );
		expect( new FormData( f ).has( 'trustedlogin' ) ).toBe( false );
	} );

	test( 'Enter in the URL box starts the grant instead of submitting', () => {
		const el     = mount();
		const submit = jest.fn( ( e ) => e.preventDefault() );

		document.getElementById( 'f' ).addEventListener( 'submit', submit );
		typeUrl( el, SITE );

		const enter = new KeyboardEvent( 'keydown', { key: 'Enter', cancelable: true } );

		part( el, 'input' ).dispatchEvent( enter );

		expect( enter.defaultPrevented ).toBe( true );
		expect( opened ).toHaveLength( 1 );
		expect( submit ).not.toHaveBeenCalled();
	} );

	test( 'the value property restores a stored value', () => {
		const el = mount();

		el.value = SITE + ' \u{1F517} RESTORED';

		expect( el.state ).toBe( 'granted' );
		expect( part( el, 'input' ).value ).toBe( SITE );
		expect( new FormData( document.getElementById( 'f' ) ).get( 'trustedlogin' ) ).toBe( SITE + ' \u{1F517} RESTORED' );
	} );

	test( 'the value attribute is read on first connect', () => {
		const el = mount( `namespace="acme" value="${ SITE } \u{1F517} FROM-ATTR"` );

		expect( el.grantKey ).toBe( 'FROM-ATTR' );
		expect( el.siteUrl ).toBe( SITE );
	} );
} );

describe( 'labels', () => {
	test( 'text-* attributes replace the English defaults', () => {
		const el = mount( 'namespace="acme" text-grant-access="Dar acceso" text-site-url-label="URL del sitio"' );

		expect( part( el, 'button' ).textContent ).toBe( 'Dar acceso' );
		expect( part( el, 'label' ).textContent ).toBe( 'URL del sitio' );

		el.setAttribute( 'text-grant-access', 'Conceder acceso' );

		expect( part( el, 'button' ).textContent ).toBe( 'Conceder acceso' );
	} );

	test( 'the strings property wins over attributes', () => {
		const el = mount( 'namespace="acme" text-grant-access="From attribute"' );

		el.strings = { grantAccess: 'From property', invalidUrl: 'URL inválida' };

		expect( part( el, 'button' ).textContent ).toBe( 'From property' );

		typeUrl( el, 'not a url' );
		pressEnter( el );

		expect( part( el, 'error' ).textContent ).toBe( 'URL inválida' );
	} );

	test( 'the granted message names the vendor and the site', () => {
		const el = mount( 'namespace="acme" vendor="Acme Support"' );

		typeUrl( el, SITE );
		clickGrant( el );
		reply( { type: 'granted', key: 'K' }, { source: opened[ 0 ].popup } );

		expect( part( el, 'status' ).textContent ).toBe( 'Acme Support has access to ' + SITE );
	} );
} );

describe( 'lifecycle', () => {
	test( 'removing the element closes its popup and stops listening', async () => {
		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		const popup = opened[ 0 ].popup;

		el.remove();
		await Promise.resolve();

		expect( popup.closed ).toBe( true );

		reply( { type: 'granted', key: 'AFTER' }, { source: popup } );

		expect( el.grantKey ).toBe( '' );
	} );

	test( 'moving the element keeps the popup open', async () => {
		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		const popup = opened[ 0 ].popup;
		const other = document.createElement( 'div' );

		document.body.appendChild( other );
		other.appendChild( el );
		await Promise.resolve();

		expect( popup.closed ).toBe( false );

		reply( { type: 'granted', key: 'MOVED' }, { source: popup } );

		expect( el.grantKey ).toBe( 'MOVED' );
	} );

	test( 'the disabled attribute turns off the controls', () => {
		const el = mount( 'namespace="acme" disabled' );

		typeUrl( el, SITE );
		clickGrant( el );

		expect( part( el, 'input' ).disabled ).toBe( true );
		expect( part( el, 'button' ).disabled ).toBe( true );
		expect( opened ).toHaveLength( 0 );
	} );
} );

describe( 'boolean attributes and properties', () => {
	test( 'disabled="false" leaves the field on', () => {
		const el = mount( 'namespace="acme" disabled="false"' );

		typeUrl( el, SITE );

		expect( el.disabled ).toBe( false );
		expect( part( el, 'input' ).disabled ).toBe( false );
		expect( part( el, 'button' ).disabled ).toBe( false );

		clickGrant( el );
		expect( opened ).toHaveLength( 1 );
	} );

	test( 'the disabled property sets and removes the attribute', () => {
		const el = mount();

		el.disabled = true;
		expect( el.hasAttribute( 'disabled' ) ).toBe( true );
		expect( part( el, 'input' ).disabled ).toBe( true );

		el.disabled = false;
		expect( el.hasAttribute( 'disabled' ) ).toBe( false );
		expect( part( el, 'input' ).disabled ).toBe( false );
	} );

	test( 'debug="false" and debug = false keep logging off', () => {
		const info = jest.spyOn( console, 'info' ).mockImplementation( () => {} );

		try {
			const el = mount( 'namespace="acme" debug="false"' );

			expect( el.debug ).toBe( false );

			typeUrl( el, SITE );
			clickGrant( el );
			reply( { type: 'granted', key: 'X' }, { origin: 'https://evil.example', source: opened[ 0 ].popup } );
			expect( info ).not.toHaveBeenCalled();

			el.debug = true;
			expect( el.getAttribute( 'debug' ) ).toBe( '' );
			reply( { type: 'granted', key: 'X' }, { origin: 'https://evil.example', source: opened[ 0 ].popup } );
			expect( info ).toHaveBeenCalled();

			el.debug = false;
			expect( el.hasAttribute( 'debug' ) ).toBe( false );
		} finally {
			info.mockRestore();
		}
	} );

	test( 'the name property renames the submitted field', () => {
		const el = mount();

		el.name = 'support';

		expect( el.getAttribute( 'name' ) ).toBe( 'support' );
		expect( el.querySelector( 'input[type="hidden"]' ).name ).toBe( 'support' );

		el.name = null;
		expect( el.name ).toBe( 'trustedlogin' );
		expect( el.querySelector( 'input[type="hidden"]' ).name ).toBe( 'trustedlogin' );
	} );
} );

describe( 'properties set before the element is defined', () => {
	test( 'value, strings and disabled are applied on upgrade', () => {
		const tag = 'trustedlogin-grant-late';

		document.body.innerHTML = '<form id="f"></form>';

		const el = document.createElement( tag );

		el.setAttribute( 'namespace', 'acme' );
		el.value    = SITE + ' \u{1F517} EARLY';
		el.strings  = { revokeAccess: 'Quitar acceso' };
		el.disabled = false;

		document.getElementById( 'f' ).appendChild( el );
		defineTrustedLoginGrant( tag );

		expect( el.grantKey ).toBe( 'EARLY' );
		expect( el.state ).toBe( 'granted' );
		expect( part( el, 'button' ).textContent ).toBe( 'Quitar acceso' );
		expect( el.hasAttribute( 'disabled' ) ).toBe( false );
		expect( new FormData( document.getElementById( 'f' ) ).get( 'trustedlogin' ) ).toBe( SITE + ' \u{1F517} EARLY' );
	} );

	test( 'a value set after creation but before connecting wins over the attribute', () => {
		const el = document.createElement( 'trustedlogin-grant' );

		el.setAttribute( 'namespace', 'acme' );
		el.setAttribute( 'value', SITE + ' \u{1F517} FROM-ATTR' );
		el.value = SITE + ' \u{1F517} FROM-PROP';

		document.body.innerHTML = '<form id="f"></form>';
		document.getElementById( 'f' ).appendChild( el );

		expect( el.grantKey ).toBe( 'FROM-PROP' );
	} );
} );

describe( 'hidden input', () => {
	test( 'is put back when a page script removes it', () => {
		const el = mount();

		el.querySelector( 'input[type="hidden"]' ).remove();
		expect( el.querySelector( 'input[type="hidden"]' ) ).toBeNull();

		typeUrl( el, SITE );
		clickGrant( el );
		reply( { type: 'granted', key: 'BACK' }, { source: opened[ 0 ].popup } );

		const hidden = el.querySelector( 'input[type="hidden"]' );

		expect( hidden ).not.toBeNull();
		expect( new FormData( document.getElementById( 'f' ) ).get( 'trustedlogin' ) ).toBe( SITE + ' \u{1F517} BACK' );
	} );
} );

describe( 'reset()', () => {
	test( 'closes an open popup and ignores its later reply', () => {
		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		const popup = opened[ 0 ].popup;

		el.reset();

		expect( popup.closed ).toBe( true );
		expect( el.state ).toBe( 'idle' );

		reply( { type: 'granted', key: 'AFTER-RESET' }, { source: popup } );

		expect( el.value ).toBe( '' );
	} );

	test( 'stops listening for the fallback tab after a blocked popup', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );
		el.reset();

		reply( { type: 'granted', key: 'AFTER-RESET' }, { source: fakePopup() } );

		expect( el.value ).toBe( '' );
		expect( part( el, 'fallback' ).hidden ).toBe( true );
	} );

	test( 'stops a revoke timer', () => {
		jest.useFakeTimers();

		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );
		reply( { type: 'granted', key: 'KEY' }, { source: opened[ 0 ].popup } );
		clickGrant( el );
		reply( { type: 'revoking' }, { source: opened[ 1 ].popup } );

		const errors = record( el, 'grant-error' );

		el.reset();
		jest.advanceTimersByTime( 20000 );

		expect( errors ).toHaveLength( 0 );
	} );
} );

describe( 'Trusted Types', () => {
	test( 'builds its controls on a page that rejects HTML strings', () => {
		const descriptor = Object.getOwnPropertyDescriptor( ShadowRoot.prototype, 'innerHTML' );

		// What a page with require-trusted-types-for 'script' and no default
		// policy does with a plain string.
		Object.defineProperty( ShadowRoot.prototype, 'innerHTML', {
			configurable: true,
			get: descriptor.get,
			set() {
				throw new TypeError( "This document requires 'TrustedHTML' assignment." );
			},
		} );

		try {
			const el = mount();

			expect( part( el, 'button' ).textContent ).toBe( 'Grant Access' );
			expect( part( el, 'manual-input' ).placeholder ).toBe( '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' );
			expect( part( el, 'fallback-link' ).rel ).toBe( 'opener' );
			expect( el.shadowRoot.querySelector( 'style' ) ).not.toBeNull();
		} finally {
			Object.defineProperty( ShadowRoot.prototype, 'innerHTML', descriptor );
		}
	} );
} );

describe( 'styles', () => {
	test( 'falls back to a <style> element where adoptedStyleSheets is missing', () => {
		const el = mount();

		// jsdom has no constructable stylesheets.
		expect( el.shadowRoot.querySelector( 'style' ) ).not.toBeNull();
	} );
} );

describe( 'WordPress in a subfolder', () => {
	const login = ( base ) => `${ base }/wp-login.php?action=trustedlogin&ns=acme&origin=${ encodeURIComponent( OPENER ) }`;

	test.each( [
		[ 'a subfolder', SITE + '/blog', SITE + '/blog' ],
		[ 'a subfolder with a trailing slash', SITE + '/blog/', SITE + '/blog' ],
		[ 'a pasted /wp-admin/ URL', SITE + '/blog/wp-admin/index.php', SITE + '/blog' ],
		[ 'a pasted /wp-login.php URL', SITE + '/blog/wp-login.php?redirect_to=x', SITE + '/blog' ],
		[ 'a root URL', SITE + '/', SITE ],
	] )( '%s opens wp-login.php in that folder and stores what was typed', ( label, typed, base ) => {
		const el = mount();

		typeUrl( el, typed );
		clickGrant( el );

		expect( opened[ 0 ].url ).toBe( login( base ) );

		// A reply from the site's origin is accepted; the path is not part of it.
		reply( { type: 'granted', key: 'SUB' }, { source: opened[ 0 ].popup } );

		expect( el.value ).toBe( typed + ' \u{1F517} SUB' );
		expect( part( el, 'status' ).textContent ).toBe( 'Support has access to ' + base );
	} );
} );

describe( 'review fixes', () => {
	function startGrant() {
		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		return { el, popup: opened[ 0 ].popup };
	}

	test( 'clicking the fallback link hides only the blocked notice, not a newer error', () => {
		jest.useFakeTimers();
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		const link = part( el, 'fallback-link' );

		link.addEventListener( 'click', ( event ) => event.preventDefault() );
		link.click();

		// An empty key within the 500 ms the link click waits.
		part( el, 'manual-button' ).click();
		jest.advanceTimersByTime( 600 );

		expect( part( el, 'error' ).hidden ).toBe( false );
		expect( part( el, 'error' ).textContent ).toBe( 'Please paste the access key before continuing.' );
	} );

	test( 'clicking the fallback link does not hide a newer blocked notice', () => {
		jest.useFakeTimers();
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		const link = part( el, 'fallback-link' );

		link.addEventListener( 'click', ( event ) => event.preventDefault() );
		link.click();

		// A second blocked attempt within the 500 ms the link click waits.
		clickGrant( el );
		jest.advanceTimersByTime( 600 );

		expect( part( el, 'error' ).hidden ).toBe( false );
		expect( part( el, 'fallback' ).hidden ).toBe( false );
		expect( part( el, 'fallback-link' ).getAttribute( 'href' ) ).toBe( opened[ 1 ].url );
	} );

	test( 'the fallback link click still hides the blocked notice', () => {
		jest.useFakeTimers();
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		const link = part( el, 'fallback-link' );

		link.addEventListener( 'click', ( event ) => event.preventDefault() );
		link.click();
		jest.advanceTimersByTime( 600 );

		expect( part( el, 'error' ).hidden ).toBe( true );
	} );

	test( 'an element put back after its grant was torn down can grant again', async () => {
		const { el, popup } = startGrant();

		el.remove();
		await Promise.resolve();

		expect( popup.closed ).toBe( true );

		document.body.appendChild( el );

		expect( el.state ).toBe( 'idle' );
		expect( part( el, 'input' ).readOnly ).toBe( false );
		expect( part( el, 'button' ).disabled ).toBe( false );

		clickGrant( el );

		expect( opened ).toHaveLength( 2 );
		expect( opened[ 1 ].url ).toBe( `${ SITE }/wp-login.php?action=trustedlogin&ns=acme&origin=${ encodeURIComponent( OPENER ) }` );
	} );

	test( 'setting value during a grant stops it, so a late reply is ignored', () => {
		const { el, popup } = startGrant();
		const granted       = record( el, 'granted' );

		el.value = '';

		expect( popup.closed ).toBe( true );

		reply( { type: 'granted', key: 'LATE' }, { source: popup } );

		expect( el.value ).toBe( '' );
		expect( granted ).toHaveLength( 0 );
	} );

	test( 'setting value when no grant is running keeps the flow ready', () => {
		const el = mount();

		el.value = SITE + ' \u{1F517} STORED';

		typeUrl( el, SITE );
		clickGrant( el );

		expect( opened ).toHaveLength( 1 );
		expect( el.state ).toBe( 'revoking' );
	} );

	test( 'the key is grantKey, and the native accessKey still sets a shortcut', () => {
		const { el, popup } = startGrant();

		reply( { type: 'granted', key: 'KEY' }, { source: popup } );

		expect( el.grantKey ).toBe( 'KEY' );

		el.accessKey = 'g';

		expect( el.getAttribute( 'accesskey' ) ).toBe( 'g' );
		expect( el.grantKey ).toBe( 'KEY' );
	} );

	test( 'offers manual entry when the popup closes after granting but before the key', () => {
		jest.useFakeTimers();

		const { el, popup } = startGrant();
		const errors        = record( el, 'grant-error' );

		reply( { type: 'granting' }, { source: popup } );

		popup.closed = true;
		jest.advanceTimersByTime( 600 );

		expect( part( el, 'manual' ).hidden ).toBe( false );
		expect( errors ).toHaveLength( 0 );
		expect( el.state ).toBe( 'idle' );
	} );

	test( 'a manual key stops the blocked attempt, so a later tab reply is ignored', () => {
		mockOpen( { blocked: true } );

		const el      = mount();
		const granted = record( el, 'granted' );

		typeUrl( el, SITE );
		clickGrant( el );

		part( el, 'manual-input' ).value = 'MANUAL';
		part( el, 'manual-button' ).click();

		reply( { type: 'granted', key: 'FROM-TAB' }, { source: { closed: false } } );

		expect( el.value ).toBe( SITE + ' \u{1F517} MANUAL' );
		expect( granted ).toHaveLength( 1 );
	} );

	test( 'a manual key keeps the site for a later revoke', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE + '/blog' );
		clickGrant( el );

		part( el, 'manual-input' ).value = 'MANUAL';
		part( el, 'manual-button' ).click();

		mockOpen();
		clickGrant( el );

		expect( opened[ 1 ].url ).toBe( `${ SITE }/blog/wp-login.php?action=trustedlogin&ns=acme&origin=${ encodeURIComponent( OPENER ) }&revoking=true` );
	} );

	test( 'a revoke started after an earlier one closed is not cut short by the earlier timer', () => {
		jest.useFakeTimers();

		const { el, popup } = startGrant();

		reply( { type: 'granted', key: 'KEY' }, { source: popup } );

		clickGrant( el );

		const first = opened[ 1 ].popup;

		reply( { type: 'revoking' }, { source: first } );
		first.closed = true;
		jest.advanceTimersByTime( 600 );

		expect( el.state ).toBe( 'granted' );

		clickGrant( el );

		const second = opened[ 2 ].popup;

		jest.advanceTimersByTime( 15000 );

		expect( second.closed ).toBe( false );
		expect( el.grantKey ).toBe( 'KEY' );
		expect( el.state ).toBe( 'revoking' );
	} );

	test( 'a stray same-origin message with no type does not take the fallback tab', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		reply( { hello: 'world' }, { source: { closed: false } } );
		reply( { type: 'granted', key: 'FROM-TAB' }, { source: { closed: false } } );

		expect( el.grantKey ).toBe( 'FROM-TAB' );
	} );

	test( 'an unknown message type from the popup does not count as progress', () => {
		jest.useFakeTimers();

		const { el, popup } = startGrant();
		const errors        = record( el, 'grant-error' );

		reply( { type: 'resize' }, { source: popup } );

		popup.closed = true;
		jest.advanceTimersByTime( 600 );

		expect( errors.map( ( e ) => e.detail.code ) ).toEqual( [ 'popup-closed' ] );
	} );

	test( 'a blocked revoke says revoke, not grant', () => {
		const { el, popup } = startGrant();

		reply( { type: 'granted', key: 'KEY' }, { source: popup } );

		mockOpen( { blocked: true } );
		clickGrant( el );

		expect( part( el, 'error' ).textContent ).toBe( 'Your browser blocked the popup. Click the link below to revoke access in a new tab.' );
		expect( part( el, 'fallback-link' ).textContent ).toBe( 'Open revoke-access page in a new tab' );
	} );

	test( 'a blocked grant keeps the grant wording', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		expect( part( el, 'error' ).textContent ).toBe( 'Your browser blocked the popup. Click the link below to grant access in a new tab.' );
		expect( part( el, 'fallback-link' ).textContent ).toBe( 'Open grant-access page in a new tab' );
	} );
} );

describe( 'a listener that changes the field while an event is dispatched', () => {
	test( 'reset() in the grant-error listener for a blocked popup leaves no fallback link or key box behind', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		el.addEventListener( 'grant-error', ( event ) => {
			if ( 'popup-blocked' === event.detail.code ) {
				el.reset();
			}
		} );

		typeUrl( el, SITE + '/one' );
		clickGrant( el );

		expect( part( el, 'fallback' ).hidden ).toBe( true );
		expect( part( el, 'fallback-link' ).hasAttribute( 'href' ) ).toBe( false );
		expect( part( el, 'manual' ).hidden ).toBe( true );
		expect( el.state ).toBe( 'idle' );
	} );

	test( 'reset() in the revoked listener after a revoke timeout leaves no error behind', () => {
		jest.useFakeTimers();

		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );
		reply( { type: 'granted', key: 'KEY' }, { source: opened[ 0 ].popup } );

		el.addEventListener( 'revoked', () => el.reset() );

		clickGrant( el );
		reply( { type: 'revoking' }, { source: opened[ 1 ].popup } );
		jest.advanceTimersByTime( 15000 );

		expect( el.value ).toBe( '' );
		expect( part( el, 'error' ).hidden ).toBe( true );
	} );
} );

describe( 'the URL box after a grant from the fallback tab', () => {
	const login = ( base, revoke = false ) => `${ base }/wp-login.php?action=trustedlogin&ns=acme&origin=${ encodeURIComponent( OPENER ) }` + ( revoke ? '&revoking=true' : '' );

	test( 'a box cleared while the fallback tab was open shows the granted address, and Revoke Access opens it', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE + '/one' );
		clickGrant( el );

		// The customer opens the fallback link, then clears the box.
		typeUrl( el, '' );
		reply( { type: 'granted', key: 'ONE-KEY' }, { source: { closed: false } } );

		expect( el.value ).toBe( SITE + '/one \u{1F517} ONE-KEY' );
		expect( part( el, 'input' ).value ).toBe( SITE + '/one' );

		const errors = record( el, 'grant-error' );

		mockOpen();
		clickGrant( el );

		expect( errors ).toHaveLength( 0 );
		expect( el.state ).toBe( 'revoking' );
		expect( opened[ opened.length - 1 ].url ).toBe( login( SITE + '/one', true ) );
	} );
} );
