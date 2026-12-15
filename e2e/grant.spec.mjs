/**
 * <trustedlogin-grant> in a real browser, against a fake customer site on
 * another origin that messages the opener the way TrustedLogin client SDK
 * v1.11.0 does (see server.mjs).
 */
import { test, expect } from '@playwright/test';
import { ORIGINS } from './origins.mjs';
import { clickAndWaitForClose, waitForGrantPage } from './helpers.mjs';

const SEPARATOR = ' \u{1F517} ';

async function startGrant( page, siteUrl, id = 'grant-1' ) {
	const element = page.locator( `#${ id }` );

	await element.locator( 'input[part="input"]' ).fill( siteUrl );

	const [ popup ] = await Promise.all( [
		page.waitForEvent( 'popup' ),
		element.locator( 'button[part="button"]' ).click(),
	] );

	await waitForGrantPage( popup );

	return { element, popup };
}

// Waits until this page has received both messages the other origin posts.
// The element's listener runs before the page's recorder, so it has handled them.
async function otherOriginMessagesArrived( page ) {
	await page.waitForFunction( ( origin ) => window.__messages.filter( ( m ) => m.origin === origin ).length >= 2, ORIGINS.other );
}

async function events( page, type ) {
	return page.evaluate( ( t ) => window.__events.filter( ( e ) => e.type === t ), type );
}

test( 'grants access through the popup and submits the value with the form', async ( { page } ) => {
	await page.goto( '/' );

	const { element, popup } = await startGrant( page, ORIGINS.customer );

	expect( popup.url() ).toBe( `${ ORIGINS.customer }/wp-login.php?action=trustedlogin&ns=acme&origin=${ encodeURIComponent( ORIGINS.form ) }` );

	await clickAndWaitForClose( popup, '#grant' );

	await expect( element ).toHaveAttribute( 'state', 'granted' );

	const value = await element.evaluate( ( el ) => el.value );

	expect( value ).toMatch( new RegExp( '^' + ORIGINS.customer + SEPARATOR + 'KEY-acme-[0-9a-f]+$', 'u' ) );
	await expect( element.locator( '[part="status"]' ) ).toHaveText( `Acme Support has access to ${ ORIGINS.customer }` );

	const granted = await events( page, 'granted' );

	expect( granted ).toHaveLength( 1 );
	expect( granted[ 0 ].detail.value ).toBe( value );

	// A normal form post carries the value under the element's name.
	const [ response ] = await Promise.all( [
		page.waitForResponse( ( r ) => r.url().endsWith( '/submit' ) ),
		page.locator( '#send' ).click(),
	] );

	const fields = await response.json();

	expect( fields.trustedlogin ).toBe( value );
	expect( fields.message ).toBe( 'Help, please.' );
} );

test( 'ignores a key posted from another origin by the popup it opened', async ( { page } ) => {
	await page.goto( '/' );

	// The grant page on this site sends the popup on to the other origin,
	// which posts a key with targetOrigin '*'.
	const { element, popup } = await startGrant( page, ORIGINS.hijacked );

	await popup.waitForURL( `${ ORIGINS.other }/post.html` );
	await expect( popup.locator( 'body' ) ).toHaveAttribute( 'data-posted', 'yes' );
	await otherOriginMessagesArrived( page );

	expect( await element.evaluate( ( el ) => el.value ) ).toBe( '' );
	await expect( element ).toHaveAttribute( 'state', 'granting' );
	expect( await events( page, 'granted' ) ).toHaveLength( 0 );

	// Closing that popup reports the grant as unfinished.
	await popup.close();
	await expect( element ).toHaveAttribute( 'state', 'idle' );

	const errors = await events( page, 'grant-error' );

	expect( errors.map( ( e ) => e.detail.code ) ).toEqual( [ 'popup-closed' ] );
	await expect( element.locator( '[part="manual"]' ) ).toBeVisible();
} );

test( 'ignores a key from a frame on another origin while a real grant runs', async ( { page } ) => {
	await page.goto( '/' );

	const { element, popup } = await startGrant( page, ORIGINS.customer );

	await page.evaluate( () => window.addFrame() );
	await expect( page.frameLocator( '#other-frame' ).locator( 'body' ) ).toHaveAttribute( 'data-posted', 'yes' );
	await otherOriginMessagesArrived( page );

	expect( await element.evaluate( ( el ) => el.value ) ).toBe( '' );

	await clickAndWaitForClose( popup, '#grant' );

	const value = await element.evaluate( ( el ) => el.value );

	expect( value.startsWith( ORIGINS.customer + SEPARATOR + 'KEY-acme-' ) ).toBe( true );
	expect( value ).not.toContain( 'KEY-FROM-OTHER-ORIGIN' );
} );

async function grantThenOpenRevoke( page, siteUrl ) {
	const { element, popup } = await startGrant( page, siteUrl );

	await clickAndWaitForClose( popup, '#grant' );
	await expect( element ).toHaveAttribute( 'state', 'granted' );

	const [ revokePopup ] = await Promise.all( [
		page.waitForEvent( 'popup' ),
		element.locator( 'button[part="button"]' ).click(),
	] );

	await waitForGrantPage( revokePopup );

	return { element, revokePopup };
}

test( 'revokes access and stores the site URL alone', async ( { page } ) => {
	await page.goto( '/' );

	const { element, popup } = await startGrant( page, ORIGINS.customer );

	await clickAndWaitForClose( popup, '#grant' );
	await expect( element ).toHaveAttribute( 'state', 'granted' );

	const [ revokePopup ] = await Promise.all( [
		page.waitForEvent( 'popup' ),
		element.locator( 'button[part="button"]' ).click(),
	] );

	expect( revokePopup.url() ).toContain( '&revoking=true' );
	await waitForGrantPage( revokePopup );

	await clickAndWaitForClose( revokePopup, '#revoke' );

	await expect( element ).toHaveAttribute( 'state', 'idle' );
	expect( await element.evaluate( ( el ) => el.value ) ).toBe( ORIGINS.customer );

	const revoked = await events( page, 'revoked' );

	expect( revoked ).toHaveLength( 1 );
	expect( revoked[ 0 ].detail.confirmed ).toBe( true );
	await expect( element.locator( '[part="status"]' ) ).toHaveText( 'Access revoked.' );
} );

test( 'when the customer site does not allow the form host, a revoke times out and clears the key', async ( { page } ) => {
	await page.goto( '/?revokeTimeout=2500' );

	const { element, revokePopup } = await grantThenOpenRevoke( page, ORIGINS.strict );

	await revokePopup.locator( '#revoke' ).click();

	// The client dropped `origin`, so the page after the revoke cannot post.
	await revokePopup.waitForURL( ( url ) => url.searchParams.has( 'revoked' ) );
	expect( new URL( revokePopup.url() ).searchParams.has( 'origin' ) ).toBe( false );

	await expect( element ).toHaveAttribute( 'state', 'idle', { timeout: 6000 } );
	expect( await element.evaluate( ( el ) => el.value ) ).toBe( ORIGINS.strict );
	await expect( element.locator( '[part="error"]' ) ).toContainText( 'Users screen' );

	const errors  = await events( page, 'grant-error' );
	const revoked = await events( page, 'revoked' );

	expect( errors.map( ( e ) => e.detail.code ) ).toEqual( [ 'revoke-timeout' ] );
	expect( revoked ).toHaveLength( 1 );
	expect( revoked[ 0 ].detail.confirmed ).toBe( false );
	await expect.poll( () => revokePopup.isClosed() ).toBe( true );
} );

test( 'a blocked popup offers a link that still completes the grant', async ( { page, context } ) => {
	// A popup blocker: window.open returns null.
	await page.addInitScript( () => {
		window.open = () => null;
	} );
	await page.goto( '/' );

	const element = page.locator( '#grant-1' );

	await element.locator( 'input[part="input"]' ).fill( ORIGINS.customer );
	await element.locator( 'button[part="button"]' ).click();

	const link = element.locator( 'a[part="fallback-link"]' );

	await expect( link ).toBeVisible();
	expect( ( await events( page, 'grant-error' ) ).map( ( e ) => e.detail.code ) ).toEqual( [ 'popup-blocked' ] );
	expect( await link.getAttribute( 'href' ) ).toBe( `${ ORIGINS.customer }/wp-login.php?action=trustedlogin&ns=acme&origin=${ encodeURIComponent( ORIGINS.form ) }` );

	const [ tab ] = await Promise.all( [
		context.waitForEvent( 'page' ),
		link.click(),
	] );

	await tab.waitForLoadState( 'domcontentloaded' );
	await tab.locator( '#grant' ).click();

	await expect( element ).toHaveAttribute( 'state', 'granted' );
	expect( await element.evaluate( ( el ) => el.grantKey ) ).toMatch( /^KEY-acme-/ );
	await tab.close();
} );

test( 'two blocked fields for two WordPress folders on one domain: a tab reply goes to neither', async ( { page, context } ) => {
	await page.addInitScript( () => {
		window.open = () => null;
	} );
	await page.goto( '/?count=2' );

	const fields = [ page.locator( '#grant-1' ), page.locator( '#grant-2' ) ];

	for ( const [ i, field ] of fields.entries() ) {
		await field.locator( 'input[part="input"]' ).fill( `${ ORIGINS.customer }/site-${ i + 1 }` );
		await field.locator( 'button[part="button"]' ).click();
		await expect( field.locator( 'a[part="fallback-link"]' ) ).toBeVisible();
	}

	const [ tab ] = await Promise.all( [
		context.waitForEvent( 'page' ),
		fields[ 1 ].locator( 'a[part="fallback-link"]' ).click(),
	] );

	await tab.waitForLoadState( 'domcontentloaded' );
	expect( tab.url() ).toContain( `${ ORIGINS.customer }/site-2/wp-login.php` );
	await tab.locator( '#grant' ).click();

	for ( const field of fields ) {
		await expect( field.locator( '[part="error"]' ) ).toHaveText( /cannot tell which tab sent the reply/ );
		await expect( field.locator( '[part="manual"]' ) ).toBeVisible();
		expect( await field.evaluate( ( el ) => el.grantKey ) ).toBe( '' );
	}

	const codes = ( await events( page, 'grant-error' ) ).map( ( e ) => e.id + ':' + e.detail.code );

	expect( codes.filter( ( code ) => code.endsWith( 'reply-ambiguous' ) ).sort() ).toEqual( [ 'grant-1:reply-ambiguous', 'grant-2:reply-ambiguous' ] );
	await tab.close();
} );

test( 'styles load on a page whose CSP blocks inline styles', async ( { page } ) => {
	const violations = [];

	page.on( 'console', ( message ) => {
		if ( /Content Security Policy/i.test( message.text() ) ) {
			violations.push( message.text() );
		}
	} );

	await page.goto( '/?csp=1' );

	const button = page.locator( '#grant-1 button[part="button"]' );

	// --tl-grant-button-bg defaults to #1b2b59.
	await expect( button ).toHaveCSS( 'background-color', 'rgb(27, 43, 89)' );
	expect( await page.locator( '#grant-1' ).evaluate( ( el ) => el.shadowRoot.adoptedStyleSheets.length ) ).toBe( 1 );
	expect( violations ).toEqual( [] );
} );

test( 'grants on a page that enforces Trusted Types', async ( { page } ) => {
	const errors = [];

	page.on( 'pageerror', ( error ) => errors.push( error.message ) );
	page.on( 'console', ( message ) => {
		if ( /Trusted ?(Types|HTML)|Content Security Policy/i.test( message.text() ) ) {
			errors.push( message.text() );
		}
	} );

	await page.goto( '/?trusted-types=1' );
	await expect( page.locator( '#grant-1 button[part="button"]' ) ).toHaveText( 'Grant Access' );

	// Nothing was rejected while the element was built.
	expect( errors ).toEqual( [] );

	// The page does enforce it: a plain string is rejected (and logged).
	expect( await page.evaluate( () => {
		try {
			document.createElement( 'div' ).innerHTML = '<b>x</b>';

			return 'allowed';
		} catch ( e ) {
			return 'rejected';
		}
	} ) ).toBe( 'rejected' );

	errors.length = 0;

	const { element, popup } = await startGrant( page, ORIGINS.customer );

	await clickAndWaitForClose( popup, '#grant' );

	expect( await element.evaluate( ( el ) => el.grantKey ) ).toMatch( /^KEY-acme-/ );
	expect( errors ).toEqual( [] );
} );

test( 'two elements on one page each get their own key', async ( { page } ) => {
	await page.goto( '/?count=2' );

	const first  = await startGrant( page, ORIGINS.customer, 'grant-1' );
	const second = await startGrant( page, ORIGINS.customer, 'grant-2' );

	expect( first.popup ).not.toBe( second.popup );

	await clickAndWaitForClose( second.popup, '#grant' );

	expect( await first.element.evaluate( ( el ) => el.value ) ).toBe( '' );

	await clickAndWaitForClose( first.popup, '#grant' );

	const one = await first.element.evaluate( ( el ) => el.grantKey );
	const two = await second.element.evaluate( ( el ) => el.grantKey );

	expect( one ).toMatch( /^KEY-acme-/ );
	expect( two ).toMatch( /^KEY-acme-/ );
	expect( one ).not.toBe( two );

	const [ response ] = await Promise.all( [
		page.waitForResponse( ( r ) => r.url().endsWith( '/submit' ) ),
		page.locator( '#send' ).click(),
	] );

	const fields = await response.json();

	expect( fields.trustedlogin_1 ).toBe( ORIGINS.customer + SEPARATOR + one );
	expect( fields.trustedlogin_2 ).toBe( ORIGINS.customer + SEPARATOR + two );
} );
