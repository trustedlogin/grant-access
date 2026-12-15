/**
 * WordPress outside the web root: in a subfolder (example.com/blog), and with
 * core in its own folder (home example.com, WordPress at example.com/wp).
 * The fake customer sites are described in server.mjs.
 */
import { test, expect } from '@playwright/test';
import { ORIGINS } from './origins.mjs';
import { clickAndWaitForClose, waitForGrantPage } from './helpers.mjs';

const SEPARATOR = ' \u{1F517} ';
const ORIGIN_PARAM = 'action=trustedlogin&ns=acme&origin=' + encodeURIComponent( ORIGINS.form );

async function grantFrom( page, typed ) {
	const element = page.locator( '#grant-1' );

	await element.locator( 'input[part="input"]' ).fill( typed );

	const [ popup ] = await Promise.all( [
		page.waitForEvent( 'popup' ),
		element.locator( 'button[part="button"]' ).click(),
	] );

	await waitForGrantPage( popup );

	return { element, popup };
}

const subfolderCases = [
	[ 'a subfolder', ORIGINS.customer + '/blog', ORIGINS.customer + '/blog' ],
	[ 'a subfolder with a trailing slash', ORIGINS.customer + '/blog/', ORIGINS.customer + '/blog' ],
	[ 'a pasted /wp-admin/ URL', ORIGINS.customer + '/blog/wp-admin/options-general.php', ORIGINS.customer + '/blog' ],
	[ 'a pasted /wp-login.php URL', ORIGINS.customer + '/blog/wp-login.php?loggedout=true', ORIGINS.customer + '/blog' ],
	[ 'a root URL', ORIGINS.customer, ORIGINS.customer ],
];

for ( const [ label, typed, wordpress ] of subfolderCases ) {
	test( `${ label }: opens wp-login.php there and stores the typed URL`, async ( { page } ) => {
		await page.goto( '/' );

		const { element, popup } = await grantFrom( page, typed );

		expect( popup.url() ).toBe( `${ wordpress }/wp-login.php?${ ORIGIN_PARAM }` );

		await clickAndWaitForClose( popup, '#grant' );

		await expect( element ).toHaveAttribute( 'state', 'granted' );

		const value = await element.evaluate( ( el ) => el.value );

		expect( value.startsWith( typed + SEPARATOR + 'KEY-acme-' ) ).toBe( true );
		await expect( element.locator( '[part="status"]' ) ).toHaveText( `Acme Support has access to ${ wordpress }` );
	} );
}

test( 'core in its own folder: the home URL finds /wp through the REST API, and revoke works', async ( { page } ) => {
	await page.goto( '/' );

	const { element, popup } = await grantFrom( page, ORIGINS.split );

	// The popup opens the home URL's wp-login.php, then moves to /wp.
	await popup.waitForURL( `${ ORIGINS.split }/wp/wp-login.php?${ ORIGIN_PARAM }` );
	await popup.waitForLoadState( 'domcontentloaded' );

	await clickAndWaitForClose( popup, '#grant' );

	expect( ( await element.evaluate( ( el ) => el.value ) ).startsWith( ORIGINS.split + SEPARATOR ) ).toBe( true );

	const [ revokePopup ] = await Promise.all( [
		page.waitForEvent( 'popup' ),
		element.locator( 'button[part="button"]' ).click(),
	] );

	await waitForGrantPage( revokePopup );
	expect( revokePopup.url() ).toBe( `${ ORIGINS.split }/wp/wp-login.php?${ ORIGIN_PARAM }&revoking=true` );

	await clickAndWaitForClose( revokePopup, '#revoke' );

	await expect( element ).toHaveAttribute( 'state', 'idle' );
	expect( await element.evaluate( ( el ) => el.value ) ).toBe( ORIGINS.split );
} );

test( 'core in its own folder with the REST API blocked: the customer is told what to type', async ( { page } ) => {
	await page.goto( '/' );

	const { element, popup } = await grantFrom( page, ORIGINS.noRest );

	// Nothing to learn the folder from, so the popup stays on the home URL's
	// wp-login.php, which that site does not have.
	await expect( popup.locator( 'h1' ) ).toHaveText( 'Page not found' );
	await page.waitForTimeout( 500 );
	expect( popup.url() ).toBe( `${ ORIGINS.noRest }/wp-login.php?${ ORIGIN_PARAM }` );

	await popup.close();

	await expect( element.locator( '[part="error"]' ) ).toContainText( 'Open your WordPress dashboard and enter its address as your site URL.' );

	// Pasting a WordPress dashboard address, as the message asks, works.
	const retry = await grantFrom( page, ORIGINS.noRest + '/wp/wp-admin/admin.php?page=x' );

	expect( retry.popup.url() ).toBe( `${ ORIGINS.noRest }/wp/wp-login.php?${ ORIGIN_PARAM }` );

	await clickAndWaitForClose( retry.popup, '#grant' );
	await expect( element ).toHaveAttribute( 'state', 'granted' );
} );

test( 'a page address on a site with the REST API blocked: the next try opens at the site root, and revoke stays there', async ( { page } ) => {
	await page.goto( '/' );

	const typed = ORIGINS.rootNoRest + '/pricing';
	const { element, popup } = await grantFrom( page, typed );

	// /pricing is a page, not a WordPress folder, and the lookup cannot say so.
	await expect( popup.locator( 'h1' ) ).toHaveText( 'Page not found' );
	expect( popup.url() ).toBe( `${ typed }/wp-login.php?${ ORIGIN_PARAM }` );

	await popup.close();
	await expect( element.locator( '[part="error"]' ) ).toContainText( 'Page not found' );

	// Grant again, without changing the address.
	const [ retry ] = await Promise.all( [
		page.waitForEvent( 'popup' ),
		element.locator( 'button[part="button"]' ).click(),
	] );

	await waitForGrantPage( retry );
	expect( retry.url() ).toBe( `${ ORIGINS.rootNoRest }/wp-login.php?${ ORIGIN_PARAM }` );

	await clickAndWaitForClose( retry, '#grant' );
	await expect( element ).toHaveAttribute( 'state', 'granted' );
	expect( ( await element.evaluate( ( el ) => el.value ) ).startsWith( typed + SEPARATOR + 'KEY-acme-' ) ).toBe( true );

	const [ revokePopup ] = await Promise.all( [
		page.waitForEvent( 'popup' ),
		element.locator( 'button[part="button"]' ).click(),
	] );

	await waitForGrantPage( revokePopup );
	expect( revokePopup.url() ).toBe( `${ ORIGINS.rootNoRest }/wp-login.php?${ ORIGIN_PARAM }&revoking=true` );

	await clickAndWaitForClose( revokePopup, '#revoke' );
	await expect( element ).toHaveAttribute( 'state', 'idle' );
} );

test( 'a site behind a bot check (like a Cloudflare challenge): the customer passes it and the grant still reaches the form', async ( { page } ) => {
	const consoleLines = [];

	page.on( 'console', ( message ) => consoleLines.push( message.type() + ': ' + message.text() ) );
	await page.goto( '/' );

	const { element, popup } = await grantFrom( page, ORIGINS.challenge );

	// The lookup also gets the challenge page (a 403 with HTML), so the
	// popup stays where it opened and shows the challenge.
	await expect( popup.locator( 'h1' ) ).toHaveText( 'Checking your browser' );
	await page.waitForTimeout( 500 );
	expect( popup.url() ).toBe( `${ ORIGINS.challenge }/wp-login.php?${ ORIGIN_PARAM }` );

	// Passing the check reloads the same address, now the grant page.
	await popup.locator( '#verify' ).click();
	await clickAndWaitForClose( popup, '#grant' );

	await expect( element ).toHaveAttribute( 'state', 'granted' );
	expect( consoleLines.filter( ( line ) => line.includes( '[trustedlogin-grant]' ) ) ).toEqual( [] );
} );

test( 'with debug on, the lookup says what it found and where the popup went', async ( { page } ) => {
	const logged = [];

	page.on( 'console', ( message ) => logged.push( message.text() ) );
	await page.goto( '/' );
	await page.locator( '#grant-1' ).evaluate( ( el ) => el.setAttribute( 'debug', '' ) );

	const { element, popup } = await grantFrom( page, ORIGINS.split );

	await popup.waitForURL( `${ ORIGINS.split }/wp/wp-login.php?${ ORIGIN_PARAM }` );
	await clickAndWaitForClose( popup, '#grant' );
	await expect( element ).toHaveAttribute( 'state', 'granted' );

	expect( logged ).toContain( `[trustedlogin-grant] Looking up the WordPress folder for ${ ORIGINS.split }` );
	expect( logged ).toContain( `[trustedlogin-grant] Moved the grant window to ${ ORIGINS.split }/wp/wp-login.php?${ ORIGIN_PARAM }` );

	const key = await element.evaluate( ( el ) => el.grantKey );

	expect( key ).not.toBe( '' );
	expect( logged.join( '\n' ) ).not.toContain( key );
} );
