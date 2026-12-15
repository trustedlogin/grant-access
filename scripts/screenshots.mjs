/**
 * Takes the README's screenshots from the real element.
 *
 *   npm run build && npm run screenshots
 *
 * Writes docs/images/*.png at 2x. Every picture comes from the built
 * dist/trustedlogin-grant.min.js and the CSS in examples/themes, so a change
 * to either shows up the next time this runs. No network: the pages are
 * served from disk, and window.open is replaced so each state can be shown
 * without a customer site.
 */
import { chromium } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root   = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const outDir = path.join( root, 'docs', 'images' );
const origin = 'https://grant-access.test';
const site   = 'https://customer.example';
const key    = '8f3a2c1e5b7d4e9aa1c32d4f6b8e0a91';

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

const THEMES = {
	trustedlogin: { page: '#f7fafc', card: '#fff', border: '#e2e8f0', ink: '#1a202c', muted: '#4a5568', radius: '6px', shadow: true },
	minimal:      { page: '#f7fafc', card: '#fff', border: '#e2e8f0', ink: '#1a202c', muted: '#4a5568', radius: '0', shadow: false },
	dark:         { page: '#0f141c', card: '#1a202c', border: '#2d3748', ink: '#edf2f7', muted: '#cbd5e0', radius: '6px', shadow: true },
};

/**
 * Replaces window.open. `window.__openMode` picks what the next click gets:
 * 'blocked' returns null, as a popup blocker does; anything else returns a
 * window that stays open and never replies, so the element keeps waiting.
 */
function stubWindowOpen() {
	window.__openMode = 'wait';
	window.open = () => {
		if ( 'blocked' === window.__openMode ) {
			return null;
		}

		window.__lastPopup = {
			closed:      false,
			close()      { this.closed = true; },
			focus()      {},
			postMessage() {},
			location:    { href: '', replace() {} },
		};

		return window.__lastPopup;
	};
}

/** A page for one theme: a card holding the elements, one state per row, each labeled. */
function themePage( theme, cells, { width = 30, columns = 1 } = {} ) {
	const t = THEMES[ theme ];

	return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<script src="/dist/trustedlogin-grant.min.js" defer></script>
<link rel="stylesheet" href="/examples/themes/${ theme }.css">
<style>
	:root { font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: ${ t.ink }; }
	body { margin: 0; padding: 28px; background: ${ t.page }; display: inline-block; }
	.card { width: ${ width }rem; display: grid; grid-template-columns: repeat(${ columns }, 1fr); column-gap: 2rem; padding: 0 2rem; background: ${ t.card }; border: 1px solid ${ t.border }; border-radius: ${ t.radius };${ t.shadow ? ' box-shadow: 0 1px 2px rgb(26 32 44 / .06), 0 12px 32px -12px rgb(27 43 89 / .25);' : '' } }
	.cell { display: grid; gap: .75rem; align-content: start; padding: 1.75rem 0; }
	.cell + .cell { border-top: 1px solid ${ t.border }; }
	.cell.wide { grid-column: 1 / -1; }
	.tag { font: 600 .75rem/1 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .04em; text-transform: uppercase; color: ${ t.muted }; }
</style></head><body><div class="card" id="shot">
${ cells.map( ( c ) => `<div class="cell${ c.wide ? ' wide' : '' }"><span class="tag">${ c.tag }</span>
<trustedlogin-grant id="${ c.id }" namespace="your-namespace" name="trustedlogin" vendor="Acme Support"${ c.value ? ` value="${ c.value }"` : '' }></trustedlogin-grant></div>` ).join( '\n' ) }
</div></body></html>`;
}

async function serve( page, pages ) {
	await page.route( `${ origin }/**`, async ( route ) => {
		const url = new URL( route.request().url() );

		if ( pages[ url.pathname ] ) {
			return route.fulfill( { contentType: 'text/html', body: pages[ url.pathname ] } );
		}

		try {
			const body = await readFile( path.join( root, decodeURIComponent( url.pathname ) ) );

			return route.fulfill( { contentType: TYPES[ path.extname( url.pathname ) ] || 'application/octet-stream', body } );
		} catch {
			return route.fulfill( { status: 404, body: '' } );
		}
	} );

	// The customer site and the CDN are never reached.
	await page.route( ( url ) => ! url.href.startsWith( origin ), ( route ) => route.abort() );
}

/** Types an address, then clicks Grant Access with the given popup behavior. */
async function start( page, id, address, mode ) {
	await page.evaluate( ( m ) => { window.__openMode = m; }, mode );

	const input = page.locator( `#${ id }` ).locator( '[part="input"]' );

	await input.fill( address );
	await page.locator( `#${ id }` ).locator( '[part="button"]' ).click();
}

async function type( page, id, address ) {
	await page.locator( `#${ id }` ).locator( '[part="input"]' ).fill( address );
}

/** No focus ring or caret in the picture. */
async function settle( page ) {
	await page.evaluate( () => {
		for ( const el of document.querySelectorAll( 'trustedlogin-grant' ) ) {
			el.shadowRoot.activeElement?.blur();
		}

		document.activeElement?.blur();
	} );
	await page.mouse.move( 0, 0 );
}

async function shoot( page, name, selector ) {
	await settle( page );
	await page.locator( selector ).screenshot( { path: path.join( outDir, `${ name }.png` ), animations: 'disabled' } );
	console.log( `docs/images/${ name }.png` );
}

await mkdir( outDir, { recursive: true } );

const browser = await chromium.launch();
const context = await browser.newContext( { deviceScaleFactor: 2, viewport: { width: 1280, height: 900 } } );

await context.addInitScript( stubWindowOpen );

try {
	// The example support form, as a vendor would ship it.
	{
		const page = await context.newPage();
		const html = ( await readFile( path.join( root, 'examples', 'support-form.html' ), 'utf8' ) )
			.replace( /<script src="https:\/\/cdn\.jsdelivr\.net[^>]*><\/script>/, '<script src="/dist/trustedlogin-grant.min.js" defer></script>' );

		await serve( page, { '/examples/support-form.html': html } );
		await page.goto( `${ origin }/examples/support-form.html` );
		await page.waitForFunction( () => customElements.get( 'trustedlogin-grant' ) );
		await page.fill( '#email', 'sam@customer.example' );
		await page.fill( '#message', 'The checkout page shows a blank screen after the last update.' );
		await page.locator( 'trustedlogin-grant' ).evaluate( ( el ) => { el.id = 'form-grant'; } );
		await type( page, 'form-grant', site );
		await page.setViewportSize( { width: 640, height: 900 } );
		await page.addStyleTag( { content: 'body { min-height: 0; padding: 40px; display: block; }' } );
		await shoot( page, 'support-form', 'body' );
		await page.close();
	}

	// Every state, in the TrustedLogin theme.
	{
		const page = await context.newPage();

		await serve( page, { '/states.html': themePage( 'trustedlogin', [
			{ id: 'ready', tag: 'Ready' },
			{ id: 'waiting', tag: 'Waiting for approval' },
			{ id: 'granted', tag: 'Granted', value: `${ site } 🔗 ${ key }` },
			{ id: 'blocked', tag: 'Popup blocked' },
		], { width: 36 } ) } );
		await page.goto( `${ origin }/states.html` );
		await page.waitForFunction( () => customElements.get( 'trustedlogin-grant' ) );
		await type( page, 'ready', site );
		await start( page, 'waiting', site, 'wait' );
		await start( page, 'blocked', site, 'blocked' );
		// The element moves focus to the key box after the blocked click.
		await page.waitForFunction( () => 'manual-input' === document.querySelector( '#blocked' ).shadowRoot.activeElement?.getAttribute( 'part' ) );
		await shoot( page, 'states', 'body' );
		await page.close();
	}

	// Each theme: ready and granted.
	for ( const theme of Object.keys( THEMES ) ) {
		const page = await context.newPage();

		await serve( page, { '/theme.html': themePage( theme, [
			{ id: 'ready', tag: 'Ready' },
			{ id: 'granted', tag: 'Granted', value: `${ site } 🔗 ${ key }` },
		], { width: 28 } ) } );
		await page.goto( `${ origin }/theme.html` );
		await page.waitForFunction( () => customElements.get( 'trustedlogin-grant' ) );
		await type( page, 'ready', site );
		await shoot( page, `theme-${ theme }`, 'body' );
		await page.close();
	}
} finally {
	await browser.close();
}
