/**
 * Test server for the browser tests. Each port is a separate origin:
 *
 * - FORM      http://127.0.0.1:<port>   A support form using <trustedlogin-grant>.
 * - CUSTOMER  http://localhost:<port>   A customer site with a fake TrustedLogin
 *                                       grant page (see customerPage()).
 * - HIJACKED  http://localhost:<port>   A customer site whose grant page sends the
 *                                       popup on to the OTHER origin.
 * - OTHER     http://localhost:<port>   An unrelated origin that posts a key.
 * - STRICT    http://localhost:<port>   A customer site like CUSTOMER whose revoke
 *                                       does not allow the form's host, so it
 *                                       never confirms a revoke.
 * - SPLIT     http://localhost:<port>   Home at /, WordPress core in /wp (like
 *                                       Bedrock). /wp-login.php is "Page not
 *                                       found"; the REST index names /wp.
 * - NO_REST   http://localhost:<port>   Like SPLIT, with the REST API blocked.
 * - ROOT_NO_REST http://localhost:<port> WordPress at /, with the REST API
 *                                       blocked. Any other path is a page, so
 *                                       /pricing/wp-login.php is "Page not found".
 *
 * CUSTOMER and STRICT serve a WordPress at any path: /blog/wp-login.php works,
 * and /blog/?rest_route=/ says WordPress is at /blog.
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALLOWED_REFERER_URLS, ORIGINS, PORTS } from './origins.mjs';

const here       = path.dirname( fileURLToPath( import.meta.url ) );
const bundlePath = path.join( here, '..', 'dist', 'trustedlogin-grant.min.js' );

// Framework test pages, built by frameworks/build.mjs.
const frameworkDist  = path.join( here, 'frameworks', 'dist' );
const frameworkPages = {
	'/react':  'react.js',
	'/svelte': 'svelte.js',
};

/**
 * The opener-messaging part of trustedlogin/client v1.11.0
 * src/assets/trustedlogin.js: `origin` is read from the query string, and
 * postToOpener() posts only to that origin, never to '*', and stays silent
 * when there is no opener or no valid origin.
 *
 * The grant and revoke buttons stand in for the client's AJAX grant and its
 * revoke link: the grant posts `granting`, then `granted` with a key; the
 * revoke posts `revoking`, then goes to /revoke, which the server answers the
 * way client v1.11.0 src/Endpoint.php does (see revokeRedirect()).
 */
function customerPage() {
	return `<!doctype html>
<html><head><meta charset="utf-8"><title>Customer grant page</title></head>
<body>
<h1>Grant support access</h1>
<button id="grant" type="button">Grant Access</button>
<button id="revoke" class="tl-client-revoke-button" type="button">Revoke Access</button>
<p id="log"></p>
<script>
	var urlParams    = new URLSearchParams( window.location.search );
	var originParam  = urlParams.get( 'origin' );
	var openerOrigin = null;

	if ( originParam ) {
		try {
			openerOrigin = new URL( originParam ).origin;
		} catch ( e ) {}
	}

	function openerAvailable() {
		try {
			return !! ( window.opener && ! window.opener.closed );
		} catch ( e ) {
			return false;
		}
	}

	function postToOpener( data ) {
		if ( ! openerAvailable() ) {
			return false;
		}
		if ( ! openerOrigin ) {
			return false;
		}
		try {
			window.opener.postMessage( data, openerOrigin );
		} catch ( e ) {
			return false;
		}
		document.getElementById( 'log' ).textContent += data.type + ' ';
		return true;
	}

	if ( urlParams.has( 'revoked' ) ) {
		postToOpener( { type: 'revoked' } );
	}

	document.getElementById( 'grant' ).addEventListener( 'click', function () {
		postToOpener( { type: 'granting' } );
		var key = urlParams.get( 'key' ) || ( 'KEY-' + urlParams.get( 'ns' ) + '-' + Math.random().toString( 16 ).slice( 2, 10 ) );
		setTimeout( function () {
			postToOpener( { type: 'granted', key: key, expiration: 1893456000 } );
		}, 50 );
	} );

	// The client's revoke link carries tl_return=login and the opener's
	// origin as tl_origin (client src/Form.php).
	document.getElementById( 'revoke' ).addEventListener( 'click', function () {
		postToOpener( { type: 'revoking' } );
		var next = new URL( 'revoke', window.location.href );
		next.searchParams.set( 'ns', urlParams.get( 'ns' ) || '' );
		next.searchParams.set( 'tl_return', 'login' );
		if ( originParam ) {
			next.searchParams.set( 'tl_origin', originParam );
		}
		setTimeout( function () { window.location.href = next.toString(); }, 50 );
	} );
</script>
</body></html>`;
}

/**
 * A page on the other origin that posts a key to the opener with '*', so the
 * browser delivers it and the element has to reject it by origin.
 */
function otherOriginPage() {
	return `<!doctype html>
<html><head><meta charset="utf-8"><title>Other origin</title></head>
<body>
<p>Other origin</p>
<script>
	var target = window.opener || ( window.parent !== window ? window.parent : null );
	if ( target ) {
		target.postMessage( { type: 'granting' }, '*' );
		target.postMessage( { type: 'granted', key: 'KEY-FROM-OTHER-ORIGIN', expiration: 0 }, '*' );
	}
	document.body.setAttribute( 'data-posted', target ? 'yes' : 'no' );
</script>
</body></html>`;
}

/**
 * Where the client sends the popup after removing the support user: back to
 * the grant page with `revoked=1`, keeping `origin` only when the host of
 * `tl_origin` matches the host of an allowed URL. Like the client's
 * resolve_safe_referer(), the host is compared without scheme or port, and
 * `origin` becomes the allowed URL, not the one from the request.
 *
 * @param {string}          role  'customer' or 'strict'.
 * @param {URLSearchParams} query The /revoke request's query.
 *
 * @return {string} The redirect target.
 */
function revokeRedirect( role, base, query ) {
	const next = new URL( base + '/wp-login.php', ORIGINS[ role ] );

	next.searchParams.set( 'action', 'trustedlogin' );
	next.searchParams.set( 'ns', query.get( 'ns' ) || '' );
	next.searchParams.set( 'revoked', '1' );

	let requestHost = '';

	try {
		requestHost = new URL( query.get( 'tl_origin' ) || '' ).hostname.toLowerCase();
	} catch ( e ) {}

	const allowed = requestHost
		? ALLOWED_REFERER_URLS[ role ].find( ( url ) => new URL( url ).hostname.toLowerCase() === requestHost )
		: '';

	if ( allowed ) {
		next.searchParams.set( 'origin', allowed );
	}

	return next.toString();
}

function formPage( query ) {
	const count = Math.max( 1, Math.min( 3, parseInt( query.get( 'count' ) || '1', 10 ) ) );
	const extra = /^\d+$/.test( query.get( 'revokeTimeout' ) || '' ) ? ` revoke-timeout="${ query.get( 'revokeTimeout' ) }"` : '';

	// ?ns= and ?vendor= try the element against a real site's namespace.
	const ns     = /^[A-Za-z0-9_-]{1,64}$/.test( query.get( 'ns' ) || '' ) ? query.get( 'ns' ) : 'acme';
	const vendor = /^[A-Za-z0-9 .-]{1,64}$/.test( query.get( 'vendor' ) || '' ) ? query.get( 'vendor' ) : 'Acme Support';

	let fields = '';

	for ( let i = 1; i <= count; i++ ) {
		const name = 1 === count ? 'trustedlogin' : `trustedlogin_${ i }`;

		fields += `<trustedlogin-grant id="grant-${ i }" namespace="${ ns }" name="${ name }" vendor="${ vendor }"${ extra }></trustedlogin-grant>\n`;
	}

	return `<!doctype html>
<html><head><meta charset="utf-8"><title>Support form</title></head>
<body>
<form id="support" method="post" action="/submit">
	<label>Message <textarea name="message">Help, please.</textarea></label>
	${ fields }
	<button id="send" type="submit">Send</button>
</form>
<div id="frame-slot"></div>
<script src="/trustedlogin-grant.min.js"></script>
<script>
	window.__events = [];
	[ 'granted', 'revoked', 'grant-error', 'change' ].forEach( function ( type ) {
		document.addEventListener( type, function ( event ) {
			if ( event.target && 'TRUSTEDLOGIN-GRANT' === event.target.tagName ) {
				window.__events.push( { type: type, id: event.target.id, detail: event.detail } );
			}
		} );
	} );
	// Every message this page receives, recorded after the element's own
	// listener has run, so a test can wait until the element has seen it.
	window.__messages = [];
	window.addEventListener( 'message', function ( event ) {
		window.__messages.push( { origin: event.origin, type: event.data && event.data.type } );
	} );
	// Loads a frame from the other origin, which posts a key to this page.
	window.addFrame = function () {
		var frame = document.createElement( 'iframe' );
		frame.id = 'other-frame';
		frame.title = 'Other origin';
		frame.src = ${ JSON.stringify( ORIGINS.other + '/post.html' ) };
		document.getElementById( 'frame-slot' ).appendChild( frame );
	};
</script>
</body></html>`;
}

function frameworkPage( title, script ) {
	return `<!doctype html>
<html><head><meta charset="utf-8"><title>${ title }</title></head>
<body>
<div id="app"></div>
<script src="/frameworks/${ script }"></script>
</body></html>`;
}

function challengePage() {
	return `<!doctype html>
<html><head><meta charset="utf-8"><title>Just a moment...</title></head>
<body>
<h1>Checking your browser</h1>
<button id="verify" type="button">Verify you are human</button>
<script>
	document.getElementById( 'verify' ).addEventListener( 'click', function () {
		document.cookie = 'tl_challenge_passed=1; path=/';
		window.location.reload();
	} );
</script>
</body></html>`;
}

/**
 * What a fake customer site serves at a URL.
 *
 * @param {string} role The server.
 * @param {URL}    url  The request URL.
 *
 * @return {Object} Which page to serve, and `base`, the WordPress folder.
 */
function wordpressAt( role, url ) {
	const path = url.pathname;

	if ( 'customer' === role || 'strict' === role || 'challenge' === role ) {
		// WordPress wherever it is asked for: /, /blog, /a/b.
		const base = path.replace( /\/(?:wp-login\.php|revoke)?$/, '' );

		return {
			base,
			restIndex: url.searchParams.has( 'rest_route' ),
			loginPage: path.endsWith( '/wp-login.php' ),
			revoke:    path.endsWith( '/revoke' ),
		};
	}

	if ( 'split' === role || 'noRest' === role ) {
		// WordPress core in /wp; the home page is /.
		return {
			base:      '/wp',
			restIndex: url.searchParams.has( 'rest_route' ),
			loginPage: '/wp/wp-login.php' === path,
			revoke:    '/wp/revoke' === path,
			notFound:  '/wp-login.php' === path,
		};
	}

	if ( 'rootNoRest' === role ) {
		return {
			base:      '',
			restIndex: url.searchParams.has( 'rest_route' ),
			loginPage: '/wp-login.php' === path,
			revoke:    '/revoke' === path,
			notFound:  path.endsWith( '/wp-login.php' ) && '/wp-login.php' !== path,
		};
	}

	return {};
}

/**
 * The REST API index, as much of it as the element reads: `url` is the
 * `siteurl` option and `home` is home_url(). WordPress echoes the Origin in
 * Access-Control-Allow-Origin (rest_send_cors_headers()). NO_REST blocks it,
 * as some security plugins do.
 */
function sendRestIndex( req, res, role, site ) {
	const cors = req.headers.origin ? { 'Access-Control-Allow-Origin': req.headers.origin, Vary: 'Origin' } : {};

	if ( 'noRest' === role || 'rootNoRest' === role ) {
		return send( res, 401, 'application/json; charset=utf-8', JSON.stringify( { code: 'rest_cannot_access' } ), cors );
	}

	const body = { name: 'Customer site', url: ORIGINS[ role ] + site.base, home: ORIGINS[ role ] };

	if ( 'split' !== role ) {
		body.home = body.url;
	}

	return send( res, 200, 'application/json; charset=utf-8', JSON.stringify( body ), cors );
}

function send( res, status, type, body, headers = {} ) {
	res.writeHead( status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers } );
	res.end( body );
}

// Blocks inline <style> elements, as a strict site would. Scripts stay
// allowed so the test page's own inline script runs.
const STRICT_STYLE_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self'; frame-src *";

// Rejects any string written to innerHTML and the like, with no default
// policy to convert it.
const TRUSTED_TYPES_CSP = "require-trusted-types-for 'script'";

function readBody( req ) {
	return new Promise( ( resolve, reject ) => {
		let body = '';

		req.setEncoding( 'utf8' );
		req.on( 'data', ( chunk ) => {
			body += chunk;
		} );
		req.on( 'end', () => resolve( body ) );
		req.on( 'error', reject );
	} );
}

function handler( role ) {
	return async ( req, res ) => {
		const url = new URL( req.url, 'http://localhost' );

		try {
			if ( 'form' === role ) {
				if ( '/' === url.pathname ) {
					let headers = {};

					if ( url.searchParams.has( 'csp' ) ) {
						headers = { 'Content-Security-Policy': STRICT_STYLE_CSP };
					} else if ( url.searchParams.has( 'trusted-types' ) ) {
						headers = { 'Content-Security-Policy': TRUSTED_TYPES_CSP };
					}

					return send( res, 200, 'text/html; charset=utf-8', formPage( url.searchParams ), headers );
				}

				if ( frameworkPages[ url.pathname ] ) {
					return send( res, 200, 'text/html; charset=utf-8', frameworkPage( url.pathname.slice( 1 ), frameworkPages[ url.pathname ] ) );
				}

				if ( url.pathname.startsWith( '/frameworks/' ) ) {
					const file = path.basename( url.pathname );

					if ( Object.values( frameworkPages ).includes( file ) ) {
						return send( res, 200, 'text/javascript; charset=utf-8', await readFile( path.join( frameworkDist, file ), 'utf8' ) );
					}
				}

				if ( '/trustedlogin-grant.min.js' === url.pathname ) {
					return send( res, 200, 'text/javascript; charset=utf-8', await readFile( bundlePath, 'utf8' ) );
				}

				if ( '/submit' === url.pathname && 'POST' === req.method ) {
					const fields = Object.fromEntries( new URLSearchParams( await readBody( req ) ) );

					return send( res, 200, 'application/json; charset=utf-8', JSON.stringify( fields ) );
				}
			}

			// CHALLENGE sits behind a bot check, like a Cloudflare managed
			// challenge: every request without the pass cookie gets a 403
			// HTML page. Passing it sets the cookie and reloads the same URL.
			if ( 'challenge' === role && ! /(?:^|;\s*)tl_challenge_passed=1/.test( req.headers.cookie || '' ) ) {
				return send( res, 403, 'text/html; charset=utf-8', challengePage() );
			}

			const site = wordpressAt( role, url );

			if ( site.restIndex ) {
				return sendRestIndex( req, res, role, site );
			}

			if ( site.loginPage ) {
				return send( res, 200, 'text/html; charset=utf-8', customerPage() );
			}

			if ( site.revoke ) {
				res.writeHead( 302, { Location: revokeRedirect( role, site.base, url.searchParams ) } );

				return res.end();
			}

			if ( site.notFound ) {
				return send( res, 404, 'text/html; charset=utf-8', '<!doctype html><title>Page not found</title><h1>Page not found</h1>' );
			}

			if ( 'hijacked' === role && '/wp-login.php' === url.pathname ) {
				res.writeHead( 302, { Location: `${ ORIGINS.other }/post.html` } );

				return res.end();
			}

			if ( 'other' === role && '/post.html' === url.pathname ) {
				return send( res, 200, 'text/html; charset=utf-8', otherOriginPage() );
			}

			return send( res, 404, 'text/plain', 'Not found' );
		} catch ( error ) {
			return send( res, 500, 'text/plain', String( error && error.stack ? error.stack : error ) );
		}
	};
}

const listen = ( role, host ) => new Promise( ( resolve, reject ) => {
	const server = http.createServer( handler( role ) );

	server.once( 'error', reject );
	server.listen( PORTS[ role ], host, () => resolve( server ) );
} );

// Playwright starts the tests once the form origin answers, so it listens
// last: every other origin is up before then.
const servers = await Promise.all(
	[ 'customer', 'hijacked', 'other', 'strict', 'split', 'noRest', 'challenge', 'rootNoRest' ].map( ( role ) => listen( role, 'localhost' ) )
);

servers.push( await listen( 'form', '127.0.0.1' ) );

function shutdown() {
	servers.forEach( ( server ) => server.close() );
	process.exit( 0 );
}

process.on( 'SIGINT', shutdown );
process.on( 'SIGTERM', shutdown );

console.log( `Grant test servers: ${ Object.values( ORIGINS ).join( ', ' ) }` );
