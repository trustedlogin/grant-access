/**
 * Which attempt a reply belongs to: replies from tabs the page has no handle
 * to, an address that changed during an attempt, and an element that was
 * removed and put back.
 */
import { GrantFlow, forgetAbandonedFallbacks } from '../src/flow.js';
import '../src/index.js';

const SITE   = 'https://customer.example';
const OPENER = window.location.origin;
const SEP    = '\u{1F517}';

let opened;

function fakePopup() {
	return {
		closed: false,
		focus() {},
		close() {
			this.closed = true;
		},
		location: { replace: jest.fn() },
	};
}

function mockOpen( { blocked = false } = {} ) {
	window.open = jest.fn( ( url, name ) => {
		const popup = blocked ? null : fakePopup();

		opened.push( { url, name, popup } );

		return popup;
	} );
}

function mount() {
	document.body.innerHTML = '<form id="f"><trustedlogin-grant namespace="acme"></trustedlogin-grant></form>';

	return document.querySelector( 'trustedlogin-grant' );
}

function mountTwo() {
	document.body.innerHTML = `
		<form><trustedlogin-grant namespace="acme" name="one"></trustedlogin-grant></form>
		<form><trustedlogin-grant namespace="acme" name="two"></trustedlogin-grant></form>`;

	return [ ...document.querySelectorAll( 'trustedlogin-grant' ) ];
}

const part = ( el, name ) => el.shadowRoot.querySelector( `[part="${ name }"]` );

function typeUrl( el, value ) {
	const input = part( el, 'input' );

	input.value = value;
	input.dispatchEvent( new Event( 'input' ) );
}

const clickGrant = ( el ) => part( el, 'button' ).click();

function reply( data, { origin = SITE, source } = {} ) {
	window.dispatchEvent( new MessageEvent( 'message', { data, origin, source } ) );
}

function record( el, type ) {
	const seen = [];

	el.addEventListener( type, ( event ) => seen.push( event ) );

	return seen;
}

const login = ( base, revoke = false ) => `${ base }/wp-login.php?action=trustedlogin&ns=acme&origin=${ encodeURIComponent( OPENER ) }` + ( revoke ? '&revoking=true' : '' );

// Lets promise chains finish under fake timers.
async function flushMicrotasks() {
	for ( let i = 0; i < 20; i++ ) {
		await Promise.resolve();
	}
}

const realFetch = window.fetch;

beforeEach( () => {
	opened = [];
	mockOpen();

	// Each test stands for a fresh page load.
	forgetAbandonedFallbacks();
} );

afterEach( () => {
	document.body.innerHTML = '';
	window.fetch = realFetch;
	jest.useRealTimers();
} );

describe( 'a revoke reply no field can place', () => {
	test( 'two blocked revokes for /one and /two: after a revoke reply nobody can place, the revoke times out and the keys are cleared', () => {
		jest.useFakeTimers();
		mockOpen( { blocked: true } );

		const [ one, two ] = mountTwo();
		const errors       = [ record( one, 'grant-error' ), record( two, 'grant-error' ) ];
		const revoked      = [ record( one, 'revoked' ), record( two, 'revoked' ) ];

		one.value = SITE + '/one ' + SEP + ' KEY-ONE';
		two.value = SITE + '/two ' + SEP + ' KEY-TWO';
		clickGrant( one );
		clickGrant( two );

		expect( opened.map( ( entry ) => entry.url ) ).toEqual( [ login( SITE + '/one', true ), login( SITE + '/two', true ) ] );

		// The customer opens one of the two revoke links; that tab starts the revoke.
		reply( { type: 'revoking' }, { source: { closed: false } } );

		jest.advanceTimersByTime( 16000 );

		[ one, two ].forEach( ( el, i ) => {
			expect( errors[ i ].map( ( e ) => e.detail.code ) ).toContain( 'revoke-timeout' );
			expect( el.grantKey ).toBe( '' );
		} );
	} );
} );

describe( 'an element removed and put back after a grant', () => {
	async function grantAtRootAfterPricingFails() {
		jest.useFakeTimers();

		// The site blocks the folder lookup, so only the root fallback finds WordPress.
		window.fetch = jest.fn( () => Promise.resolve( { ok: false, status: 403 } ) );

		const el = mount();

		typeUrl( el, SITE + '/pricing' );
		clickGrant( el );
		await flushMicrotasks();

		// No reply from /pricing; the customer closes the window.
		opened[ 0 ].popup.closed = true;
		jest.advanceTimersByTime( 600 );

		clickGrant( el );
		await flushMicrotasks();

		expect( opened[ 1 ].url ).toBe( login( SITE ) );

		reply( { type: 'granted', key: 'ROOT-KEY' }, { source: opened[ 1 ].popup } );

		expect( el.value ).toBe( SITE + '/pricing ' + SEP + ' ROOT-KEY' );

		return el;
	}

	test( 'control: without teardown, the revoke opens at the root', async () => {
		const el = await grantAtRootAfterPricingFails();

		clickGrant( el );
		await flushMicrotasks();

		expect( opened[ 2 ].url ).toBe( login( SITE, true ) );
	} );

	test( 'after remove and re-insert, the first revoke still opens at the root', async () => {
		const el   = await grantAtRootAfterPricingFails();
		const form = document.getElementById( 'f' );

		el.remove();
		await flushMicrotasks();
		form.appendChild( el );

		expect( el.value ).toBe( SITE + '/pricing ' + SEP + ' ROOT-KEY' );

		clickGrant( el );
		await flushMicrotasks();


		expect( opened[ 2 ].url ).toBe( login( SITE, true ) );
	} );
} );

describe( 'a folder lookup that finishes after the site replied', () => {
	const ROOT  = 'https://example.com';
	const query = 'action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example';
	const at    = ( base, revoke = false ) => base + '/wp-login.php?' + query + ( revoke ? '&revoking=true' : '' );
	const flush = () => new Promise( ( resolve ) => setTimeout( resolve, 0 ) );

	test( 'a popup at /one sends granting during discovery, discovery then says /two: the revoke still opens /one', async () => {
		const win = {
			opened:   [],
			location: { origin: 'https://support.vendor.example' },
			screen:   {},
			addEventListener() {},
			removeEventListener() {},
			open( url ) {
				const popup = fakePopup();

				this.opened.push( { url, popup } );

				return popup;
			},
		};

		let answer;
		const events = [];
		const flow   = new GrantFlow( {
			namespace: 'acme',
			window:    win,
			fetch:     () => new Promise( ( resolve ) => {
				answer = resolve;
			} ),
			onEvent:   ( type, detail ) => events.push( { type, detail } ),
		} );

		flow.setSite( ROOT + '/one' );
		flow.open( 'grant' );

		const popup = win.opened[ 0 ].popup;

		expect( win.opened[ 0 ].url ).toBe( at( ROOT + '/one' ) );

		flow.handleMessage( { origin: ROOT, data: { type: 'granting' }, source: popup } );

		expect( flow.wordpressUrl ).toBe( ROOT + '/one' );

		answer( { ok: true, json: () => Promise.resolve( { url: ROOT + '/two' } ) } );
		await flush();

		// The popup was not moved: it had already answered at /one.
		expect( popup.location.replace ).not.toHaveBeenCalled();

		flow.handleMessage( { origin: ROOT, data: { type: 'granted', key: 'ONE-KEY' }, source: popup } );

		expect( events ).toContainEqual( { type: 'granted', detail: { key: 'ONE-KEY', expiration: undefined } } );


		flow.open( 'revoke' );


		expect( win.opened[ 1 ].url ).toBe( at( ROOT + '/one', true ) );
		flow.destroy();
	} );
} );

describe( 'a late reply from a tab opened for an earlier address', () => {
	test( 'blocked /one, link opened, address changed to /two, blocked again: the /one tab\'s key is not stored with /two', () => {
		mockOpen( { blocked: true } );

		const el      = mount();
		const granted = record( el, 'granted' );

		typeUrl( el, SITE + '/one' );
		clickGrant( el );

		expect( el.state ).toBe( 'idle' );

		// The customer opens the /one fallback link: a tab the page has no handle to.
		const tabOne = { closed: false };

		typeUrl( el, SITE + '/two' );
		clickGrant( el );

		expect( opened.map( ( entry ) => entry.url ) ).toEqual( [ login( SITE + '/one' ), login( SITE + '/two' ) ] );

		reply( { type: 'granted', key: 'ONE-KEY' }, { source: tabOne } );


		expect( el.grantKey ).not.toBe( 'ONE-KEY' );
		expect( el.value ).not.toBe( SITE + '/two ' + SEP + ' ONE-KEY' );
	} );

	test( 'the same after reset(): blocked /one, reset(), blocked /two, then the /one tab replies', () => {
		mockOpen( { blocked: true } );
		const el = mount();

		typeUrl( el, SITE + '/one' );
		clickGrant( el );

		const tabOne = { closed: false };

		el.reset();
		typeUrl( el, SITE + '/two' );
		clickGrant( el );

		reply( { type: 'granted', key: 'ONE-KEY' }, { source: tabOne } );

		expect( el.value ).not.toBe( SITE + '/two \u{1F517} ONE-KEY' );
	} );
} );

describe( 'a grant tab that replies during a blocked revoke', () => {
	test( 'pasted key, blocked revoke, then the old grant tab sends granted: the pasted key stays and the revoke keeps waiting', () => {
		mockOpen( { blocked: true } );

		const el      = mount();
		const revoked = record( el, 'revoked' );

		typeUrl( el, SITE );
		clickGrant( el );

		// The customer opened the grant link (no handle), then pasted a key.
		const oldGrantTab = { closed: false };

		part( el, 'manual-input' ).value = 'PASTED';
		part( el, 'manual-button' ).click();

		expect( el.value ).toBe( SITE + ' ' + SEP + ' PASTED' );

		// Revoke; the popup is blocked again.
		clickGrant( el );

		expect( opened[ 1 ].url ).toBe( login( SITE, true ) );
		expect( el.state ).toBe( 'granted' );

		reply( { type: 'granted', key: 'TAB-KEY', expiration: 0 }, { source: oldGrantTab } );


		expect( el.value ).toBe( SITE + ' ' + SEP + ' PASTED' );

		// The revoke tab answers; the revoke must still be taken.
		const revokeTab = { closed: false };

		reply( { type: 'revoking' }, { source: revokeTab } );
		reply( { type: 'revoked' }, { source: revokeTab } );

		expect( revoked ).toHaveLength( 1 );
		expect( el.grantKey ).toBe( '' );
	} );

	test( 'no paste: grant through the fallback tab, blocked revoke, then the old grant tab reloads and sends granted again', () => {
		mockOpen( { blocked: true } );

		const el      = mount();
		const revoked = record( el, 'revoked' );

		typeUrl( el, SITE );
		clickGrant( el );

		const oldGrantTab = { closed: false };

		reply( { type: 'granting' }, { source: oldGrantTab } );
		reply( { type: 'granted', key: 'KEY', expiration: 0 }, { source: oldGrantTab } );

		expect( el.value ).toBe( SITE + ' ' + SEP + ' KEY' );

		clickGrant( el );

		expect( opened[ 1 ].url ).toBe( login( SITE, true ) );

		// The client SDK posts `granted` on every load of a page that shows a
		// key without `revoking` in its URL (tl-client src/assets/trustedlogin.js).
		reply( { type: 'granted', key: 'KEY', expiration: 0 }, { source: oldGrantTab } );


		const revokeTab = { closed: false };

		reply( { type: 'revoking' }, { source: revokeTab } );
		reply( { type: 'revoked' }, { source: revokeTab } );


		expect( revoked ).toHaveLength( 1 );
		expect( el.grantKey ).toBe( '' );
	} );
} );

describe( 'a tab from another field\'s cancelled attempt', () => {
	test( 'A\'s blocked grant for /one is cancelled by a stored value, A starts a blocked revoke, B starts a blocked grant for /two: A\'s old tab is not taken by B', () => {
		mockOpen( { blocked: true } );

		const [ a, b ]  = mountTwo();
		const errors    = record( b, 'grant-error' );

		typeUrl( a, SITE + '/one' );
		clickGrant( a );

		// The customer opens A's fallback link: a tab the page has no handle to.
		const tabOne = { closed: false };

		// The page restores a stored value, which cancels A's grant.
		a.value = SITE + '/one ' + SEP + ' OLD';
		clickGrant( a );

		typeUrl( b, SITE + '/two' );
		clickGrant( b );

		// After a blocked try at an unconfirmed folder, A's revoke opens at the root.
		expect( opened.map( ( entry ) => entry.url ) ).toEqual( [ login( SITE + '/one' ), login( SITE, true ), login( SITE + '/two' ) ] );

		reply( { type: 'granting' }, { source: tabOne } );
		reply( { type: 'granted', key: 'ONE-KEY', expiration: 0 }, { source: tabOne } );

		expect( b.value ).not.toContain( 'ONE-KEY' );
		expect( errors.map( ( e ) => e.detail.code ) ).toEqual( [ 'popup-blocked', 'reply-ambiguous' ] );
		expect( part( b, 'manual' ).hidden ).toBe( false );
	} );

	test( 'A\'s blocked grant for /one is reset, then B starts a blocked grant for /two: A\'s old tab is not taken by B', () => {
		mockOpen( { blocked: true } );

		const [ a, b ] = mountTwo();

		typeUrl( a, SITE + '/one' );
		clickGrant( a );

		const tabOne = { closed: false };

		a.reset();

		typeUrl( b, SITE + '/two' );
		clickGrant( b );

		reply( { type: 'granted', key: 'ONE-KEY', expiration: 0 }, { source: tabOne } );

		expect( b.value ).not.toContain( 'ONE-KEY' );
	} );

	test( 'control: an abandoned revoke tab does not stop B taking its own grant reply', () => {
		mockOpen( { blocked: true } );

		const [ a, b ] = mountTwo();

		a.value = SITE + '/one ' + SEP + ' OLD';
		clickGrant( a );
		a.reset();

		typeUrl( b, SITE + '/two' );
		clickGrant( b );

		const tabTwo = { closed: false };

		reply( { type: 'granting' }, { source: tabTwo } );
		reply( { type: 'granted', key: 'TWO-KEY', expiration: 0 }, { source: tabTwo } );

		expect( b.value ).toBe( SITE + '/two ' + SEP + ' TWO-KEY' );
	} );
} );

describe( 'a fallback link offered by an attempt that a new click replaced', () => {
	test( 'blocked /pricing, then blocked at the root: a reply either tab could have sent is not taken, and the key box asks for the key', async () => {
		jest.useFakeTimers();

		// The site blocks the folder lookup, so the next click offers the root.
		window.fetch = jest.fn( () => Promise.resolve( { ok: false, status: 403 } ) );
		mockOpen( { blocked: true } );

		const el     = mount();
		const errors = record( el, 'grant-error' );

		typeUrl( el, SITE + '/pricing' );
		clickGrant( el );
		await flushMicrotasks();

		const firstLink = part( el, 'fallback-link' ).getAttribute( 'href' );

		clickGrant( el );
		await flushMicrotasks();

		expect( [ firstLink, part( el, 'fallback-link' ).getAttribute( 'href' ) ] ).toEqual( [ login( SITE + '/pricing' ), login( SITE ) ] );

		// The /pricing tab, opened from the first link, replies.
		reply( { type: 'granted', key: 'PRICING-KEY', expiration: 0 }, { source: { closed: false } } );

		expect( el.grantKey ).toBe( '' );
		expect( errors.map( ( e ) => e.detail.code ) ).toContain( 'reply-ambiguous' );
		expect( part( el, 'manual' ).hidden ).toBe( false );
	} );

	test( 'control: two blocked tries at the same address still take the tab\'s reply', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );
		clickGrant( el );

		reply( { type: 'granted', key: 'KEY', expiration: 0 }, { source: { closed: false } } );

		expect( el.value ).toBe( SITE + ' ' + SEP + ' KEY' );
	} );
} );

describe( 'a popup the page cannot move to the WordPress folder', () => {
	const ROOT  = 'https://example.com';
	const query = 'action=trustedlogin&ns=acme&origin=https%3A%2F%2Fsupport.vendor.example';
	const at    = ( base, revoke = false ) => base + '/wp-login.php?' + query + ( revoke ? '&revoking=true' : '' );
	const flush = () => new Promise( ( resolve ) => setTimeout( resolve, 0 ) );

	test( 'the lookup finds /two, moving the /one popup throws: a reply from it keeps /one, and the revoke opens /one', async () => {
		const win = {
			opened:   [],
			location: { origin: 'https://support.vendor.example' },
			screen:   {},
			addEventListener() {},
			removeEventListener() {},
			open( url ) {
				const popup = fakePopup();

				popup.location.replace = jest.fn( () => {
					throw new Error( 'SecurityError' );
				} );

				this.opened.push( { url, popup } );

				return popup;
			},
		};

		const events = [];
		const flow   = new GrantFlow( {
			namespace: 'acme',
			window:    win,
			fetch:     () => Promise.resolve( { ok: true, json: () => Promise.resolve( { url: ROOT + '/two' } ) } ),
			onEvent:   ( type, detail ) => events.push( { type, detail } ),
		} );

		flow.setSite( ROOT + '/one' );
		flow.open( 'grant' );
		await flush();

		const popup = win.opened[ 0 ].popup;

		expect( popup.location.replace ).toHaveBeenCalledWith( at( ROOT + '/two' ) );

		flow.handleMessage( { origin: ROOT, data: { type: 'granted', key: 'ONE-KEY' }, source: popup } );

		expect( events ).toContainEqual( { type: 'granted', detail: { key: 'ONE-KEY', expiration: undefined } } );

		flow.open( 'revoke' );

		expect( win.opened[ 1 ].url ).toBe( at( ROOT + '/one', true ) );
		flow.destroy();
	} );
} );

describe( 'a blocked attempt cancelled before its fallback link was offered', () => {
	test( 'A\'s blocked grant for /one is reset while its folder lookup runs, then B\'s own tab reply for /two is taken', async () => {
		jest.useFakeTimers();

		// The lookup never answers, so each fallback link waits for its timeout.
		window.fetch = jest.fn( () => new Promise( () => {} ) );
		mockOpen( { blocked: true } );

		const [ a, b ] = mountTwo();

		typeUrl( a, SITE + '/one' );
		clickGrant( a );

		// No link yet: the lookup is still running.
		expect( part( a, 'fallback' ).hidden ).toBe( true );

		a.reset();

		typeUrl( b, SITE + '/two' );
		clickGrant( b );
		jest.advanceTimersByTime( 3000 );
		await flushMicrotasks();

		expect( part( b, 'fallback-link' ).getAttribute( 'href' ) ).toBe( login( SITE + '/two' ) );

		const tabTwo = { closed: false };

		reply( { type: 'granting' }, { source: tabTwo } );
		reply( { type: 'granted', key: 'TWO-KEY', expiration: 0 }, { source: tabTwo } );

		expect( b.value ).toBe( SITE + '/two ' + SEP + ' TWO-KEY' );
	} );
} );

describe( 'every abandoned fallback link is remembered', () => {
	test( 'A\'s blocked grant for /one is cancelled, then A\'s blocked revoke is cancelled too: B does not take the /one tab\'s grant reply', () => {
		mockOpen( { blocked: true } );

		const [ a, b ] = mountTwo();

		typeUrl( a, SITE + '/one' );
		clickGrant( a );

		// The customer opens A's fallback link: a tab the page has no handle to.
		const tabOne = { closed: false };

		// A stored value cancels A's grant; A's revoke is blocked, then reset.
		a.value = SITE + '/one ' + SEP + ' OLD';
		clickGrant( a );
		expect( part( a, 'fallback' ).hidden ).toBe( false );
		a.reset();

		typeUrl( b, SITE + '/two' );
		clickGrant( b );

		reply( { type: 'granted', key: 'ONE-KEY', expiration: 0 }, { source: tabOne } );

		expect( b.value ).not.toContain( 'ONE-KEY' );
	} );

	test( 'A\'s blocked grant for /one is offered, then A leaves the page: B does not take the /one tab\'s reply', async () => {
		mockOpen( { blocked: true } );

		const [ a, b ] = mountTwo();

		typeUrl( a, SITE + '/one' );
		clickGrant( a );

		const tabOne = { closed: false };

		a.closest( 'form' ).remove();
		await flushMicrotasks();

		typeUrl( b, SITE + '/two' );
		clickGrant( b );

		reply( { type: 'granted', key: 'ONE-KEY', expiration: 0 }, { source: tabOne } );

		expect( b.value ).not.toContain( 'ONE-KEY' );
	} );
} );

describe( 'a key pasted after the address changed', () => {
	test( 'blocked /one, address edited to /two: the key box from /one is retired, so the /one key is not stored with /two', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE + '/one' );
		clickGrant( el );

		expect( part( el, 'manual' ).hidden ).toBe( false );

		// The customer opens the /one link, edits the box, and pastes the /one key.
		typeUrl( el, SITE + '/two' );

		expect( part( el, 'manual' ).hidden ).toBe( true );

		part( el, 'manual-input' ).value = 'ONE-KEY';
		part( el, 'manual-button' ).click();

		expect( el.value ).toBe( '' );
	} );
} );

describe( 'a fallback tab that replied before its attempt ended', () => {
	test( 'cancel(): blocked /one, its tab sends granting, address changed to /two, blocked again: the /one tab\'s key is not stored with /two', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE + '/one' );
		clickGrant( el );

		// The customer opens the /one link; that tab starts the grant.
		const tabOne = { closed: false };

		reply( { type: 'granting' }, { source: tabOne } );

		typeUrl( el, SITE + '/two' );
		clickGrant( el );

		expect( opened.map( ( entry ) => entry.url ) ).toEqual( [ login( SITE + '/one' ), login( SITE + '/two' ) ] );

		reply( { type: 'granted', key: 'ONE-KEY', expiration: 0 }, { source: tabOne } );

		expect( el.value ).not.toContain( 'ONE-KEY' );

		// The /two tab is still taken.
		const tabTwo = { closed: false };

		reply( { type: 'granting' }, { source: tabTwo } );
		reply( { type: 'granted', key: 'TWO-KEY', expiration: 0 }, { source: tabTwo } );

		expect( el.value ).toBe( SITE + '/two ' + SEP + ' TWO-KEY' );
	} );

	test( 'cancel() through reset(): A\'s /one tab sends granting, A is reset, B waits at /two: B does not take the /one tab\'s key, and still takes its own tab', () => {
		mockOpen( { blocked: true } );

		const [ a, b ] = mountTwo();

		typeUrl( a, SITE + '/one' );
		clickGrant( a );

		const tabOne = { closed: false };

		reply( { type: 'granting' }, { source: tabOne } );

		a.reset();

		typeUrl( b, SITE + '/two' );
		clickGrant( b );

		reply( { type: 'granted', key: 'ONE-KEY', expiration: 0 }, { source: tabOne } );

		expect( b.value ).not.toContain( 'ONE-KEY' );

		const tabTwo = { closed: false };

		reply( { type: 'granting' }, { source: tabTwo } );
		reply( { type: 'granted', key: 'TWO-KEY', expiration: 0 }, { source: tabTwo } );

		expect( b.value ).toBe( SITE + '/two ' + SEP + ' TWO-KEY' );
	} );

	test( 'destroy(): A\'s /one tab sends granting, A leaves the page, B waits at /two: B does not take the /one tab\'s key', async () => {
		mockOpen( { blocked: true } );

		const [ a, b ] = mountTwo();

		typeUrl( a, SITE + '/one' );
		clickGrant( a );

		const tabOne = { closed: false };

		reply( { type: 'granting' }, { source: tabOne } );

		a.closest( 'form' ).remove();
		await flushMicrotasks();

		typeUrl( b, SITE + '/two' );
		clickGrant( b );

		reply( { type: 'granted', key: 'ONE-KEY', expiration: 0 }, { source: tabOne } );

		expect( b.value ).not.toContain( 'ONE-KEY' );
	} );

	test( 'open(): the /one tab reports grant_error, the customer types /two and clicks again, then retries in the /one tab: its key is not stored with /two', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE + '/one' );
		clickGrant( el );

		const tabOne = { closed: false };

		reply( { type: 'granting' }, { source: tabOne } );
		reply( { type: 'grant_error', message: 'nope' }, { source: tabOne } );

		// The attempt has ended, so setSite() cancels nothing; open() ends the claim.
		typeUrl( el, SITE + '/two' );
		clickGrant( el );

		expect( opened.map( ( entry ) => entry.url ) ).toEqual( [ login( SITE + '/one' ), login( SITE + '/two' ) ] );

		reply( { type: 'granting' }, { source: tabOne } );
		reply( { type: 'granted', key: 'ONE-KEY', expiration: 0 }, { source: tabOne } );

		expect( el.value ).not.toContain( 'ONE-KEY' );
	} );

	test( 'a revoke tab that replied before its attempt ended does not clear another field\'s key', () => {
		mockOpen( { blocked: true } );

		const [ a, b ] = mountTwo();
		const revoked  = record( b, 'revoked' );

		a.value = SITE + '/one ' + SEP + ' KEY-ONE';
		clickGrant( a );

		const revokeOne = { closed: false };

		reply( { type: 'revoking' }, { source: revokeOne } );

		a.reset();

		b.value = SITE + '/two ' + SEP + ' KEY-TWO';
		clickGrant( b );

		reply( { type: 'revoked' }, { source: revokeOne } );

		expect( revoked ).toHaveLength( 0 );
		expect( b.grantKey ).toBe( 'KEY-TWO' );
	} );

	test( 'control: the same tab is still taken by a new attempt at the same address', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE );
		clickGrant( el );

		const tab = { closed: false };

		reply( { type: 'granting' }, { source: tab } );

		el.reset();
		typeUrl( el, SITE );
		clickGrant( el );

		reply( { type: 'granted', key: 'KEY', expiration: 0 }, { source: tab } );

		expect( el.value ).toBe( SITE + ' ' + SEP + ' KEY' );
	} );
} );

describe( 'a late reply after the address was typed over', () => {
	test.each( [
		[ 'grant_error', { type: 'grant_error', message: 'nope' } ],
		[ 'granted with no key (key-missing)', { type: 'granted' } ],
	] )( 'blocked /one, address edited to /two, then the /one tab sends %s: no key box, so the /one key is not stored with /two', ( _label, data ) => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE + '/one' );
		clickGrant( el );
		typeUrl( el, SITE + '/two' );

		expect( part( el, 'manual' ).hidden ).toBe( true );

		reply( data, { source: { closed: false } } );

		expect( part( el, 'manual' ).hidden ).toBe( true );

		part( el, 'manual-input' ).value = 'ONE-KEY';
		part( el, 'manual-button' ).click();

		expect( el.value ).toBe( '' );
	} );

	test( 'two blocked fields for /one and /two, /one edited to /shop, then a reply either tab could have sent: the edited field offers no key box', () => {
		mockOpen( { blocked: true } );

		const [ a, b ] = mountTwo();

		typeUrl( a, SITE + '/one' );
		clickGrant( a );
		typeUrl( b, SITE + '/two' );
		clickGrant( b );
		typeUrl( a, SITE + '/shop' );

		reply( { type: 'granted', key: 'WHICH', expiration: 0 }, { source: { closed: false } } );

		expect( part( a, 'manual' ).hidden ).toBe( true );

		part( a, 'manual-input' ).value = 'ONE-KEY';
		part( a, 'manual-button' ).click();

		expect( a.value ).toBe( '' );

		// The field whose address did not change still asks for the key.
		expect( part( b, 'manual' ).hidden ).toBe( false );
	} );

	test( 'control: with the address unchanged, grant_error offers the key box and the pasted key is stored', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE + '/one' );
		clickGrant( el );

		reply( { type: 'grant_error', message: 'nope' }, { source: { closed: false } } );

		expect( part( el, 'manual' ).hidden ).toBe( false );

		part( el, 'manual-input' ).value = 'ONE-KEY';
		part( el, 'manual-button' ).click();

		expect( el.value ).toBe( SITE + '/one ' + SEP + ' ONE-KEY' );
	} );
} );

describe( 'page code sets value while the key box is shown', () => {
	test( 'blocked /one ended by grant_error, then value set to /two: the /one key box goes, so its key is not stored with /two', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE + '/one' );
		clickGrant( el );
		reply( { type: 'grant_error', message: 'nope' }, { source: { closed: false } } );

		expect( part( el, 'manual' ).hidden ).toBe( false );

		el.value = SITE + '/two';

		expect( part( el, 'manual' ).hidden ).toBe( true );

		part( el, 'manual-input' ).value = 'ONE-KEY';
		part( el, 'manual-button' ).click();

		expect( el.value ).toBe( SITE + '/two' );
	} );

	test( 'a stored value with a key hides the key box', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE + '/one' );
		clickGrant( el );
		reply( { type: 'grant_error', message: 'nope' }, { source: { closed: false } } );

		el.value = SITE + '/one ' + SEP + ' STORED-KEY';

		expect( part( el, 'manual' ).hidden ).toBe( true );
		expect( el.value ).toBe( SITE + '/one ' + SEP + ' STORED-KEY' );
	} );

	test( 'address changed with no input event (autofill, page code), then a paste: the /one key is not stored with /two', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE + '/one' );
		clickGrant( el );

		expect( part( el, 'manual' ).hidden ).toBe( false );

		part( el, 'input' ).value = SITE + '/two';
		part( el, 'manual-input' ).value = 'ONE-KEY';
		part( el, 'manual-button' ).click();

		expect( el.value ).toBe( '' );
		expect( part( el, 'manual' ).hidden ).toBe( true );
	} );

	test( 'control: value set to the same address keeps the key box', () => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE + '/one' );
		clickGrant( el );
		reply( { type: 'grant_error', message: 'nope' }, { source: { closed: false } } );

		el.value = SITE + '/one';

		expect( part( el, 'manual' ).hidden ).toBe( false );

		part( el, 'manual-input' ).value = 'ONE-KEY';
		part( el, 'manual-button' ).click();

		expect( el.value ).toBe( SITE + '/one ' + SEP + ' ONE-KEY' );
	} );
} );

describe( 'an incomplete address typed while the key box is shown', () => {
	test.each( [ '', 'https://', 'http://' ] )( 'typing %p retires the key box and disables the button', ( typed ) => {
		mockOpen( { blocked: true } );

		const el = mount();

		typeUrl( el, SITE + '/one' );
		clickGrant( el );

		expect( part( el, 'manual' ).hidden ).toBe( false );
		expect( part( el, 'button' ).disabled ).toBe( false );

		typeUrl( el, typed );

		expect( part( el, 'manual' ).hidden ).toBe( true );
		expect( part( el, 'button' ).disabled ).toBe( true );
	} );
} );
