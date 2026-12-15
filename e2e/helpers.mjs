/**
 * Wait for a grant popup's page to load.
 *
 * @param {import('@playwright/test').Page} popup The popup.
 */
export async function waitForGrantPage( popup ) {
	await popup.waitForURL( ( url ) => 'about:blank' !== url.href );
	await popup.waitForLoadState( 'domcontentloaded' );
}

/**
 * Click a button in a popup that closes the popup, and wait for it to close.
 * The close waiter starts first: Playwright does not replay a `close` that
 * fired before anyone was listening.
 *
 * @param {import('@playwright/test').Page} popup    The popup.
 * @param {string}                          selector The button to click.
 */
export async function clickAndWaitForClose( popup, selector ) {
	await Promise.all( [
		popup.waitForEvent( 'close' ),
		popup.locator( selector ).click(),
	] );
}
