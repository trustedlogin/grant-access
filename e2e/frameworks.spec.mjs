/**
 * <trustedlogin-grant> inside React 19 and Svelte 5 (pages in frameworks/,
 * built by frameworks/build.mjs). Checks the props the README promises:
 * `disabled={false}`, `value`, and `on…` event props.
 */
import { test, expect } from '@playwright/test';
import { ORIGINS } from './origins.mjs';
import { clickAndWaitForClose, waitForGrantPage } from './helpers.mjs';

const SEPARATOR = ' \u{1F517} ';

for ( const framework of [ 'react', 'svelte' ] ) {
	test.describe( framework, () => {
		test( 'disabled={false} leaves the field on, and toggling it works', async ( { page } ) => {
			await page.goto( `/${ framework }` );

			const element = page.locator( '#grant-1' );
			const input   = element.locator( 'input[part="input"]' );

			await expect( input ).toBeEnabled();
			await expect( element ).not.toHaveAttribute( 'disabled', /.*/ );

			await page.locator( '#toggle' ).click();
			await expect( input ).toBeDisabled();

			await page.locator( '#toggle' ).click();
			await expect( input ).toBeEnabled();
			await expect( element ).not.toHaveAttribute( 'disabled', /.*/ );
		} );

		test( 'a value prop restores a grant', async ( { page } ) => {
			const stored = ORIGINS.customer + SEPARATOR + 'RESTORED';

			await page.goto( `/${ framework }?value=` + encodeURIComponent( stored ) );

			const element = page.locator( '#grant-1' );

			await expect( element ).toHaveAttribute( 'state', 'granted' );
			expect( await element.evaluate( ( el ) => el.value ) ).toBe( stored );

			const [ response ] = await Promise.all( [
				page.waitForResponse( ( r ) => r.url().endsWith( '/submit' ) ),
				page.locator( '#send' ).click(),
			] );

			expect( ( await response.json() ).trustedlogin ).toBe( stored );
		} );

		test( 'event props receive granted and grant-error', async ( { page } ) => {
			await page.goto( `/${ framework }` );

			const element = page.locator( '#grant-1' );
			const input   = element.locator( 'input[part="input"]' );

			await input.fill( 'not a url' );
			await input.press( 'Enter' );
			await expect( page.locator( '#log' ) ).toHaveText( 'grant-error:invalid-url' );

			await input.fill( ORIGINS.customer );

			const [ popup ] = await Promise.all( [
				page.waitForEvent( 'popup' ),
				element.locator( 'button[part="button"]' ).click(),
			] );

			await waitForGrantPage( popup );
			await clickAndWaitForClose( popup, '#grant' );

			const key = await element.evaluate( ( el ) => el.grantKey );

			expect( key ).toMatch( /^KEY-acme-/ );
			await expect( page.locator( '#log' ) ).toHaveText( 'grant-error:invalid-url|granted:' + key );
		} );
	} );
}
