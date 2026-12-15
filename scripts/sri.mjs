/**
 * Keeps the README's <script> tag in step with the built file.
 *
 * The tag loads dist/trustedlogin-grant.min.js from jsDelivr with an
 * `integrity` hash, so a browser refuses the file if the CDN ever serves
 * anything other than what was published.
 *
 *   node scripts/sri.mjs --write   Set the tag's version and hash from
 *                                  package.json and the built file.
 *   node scripts/sri.mjs --check   Fail if the tag does not match them.
 *                                  `npm publish` runs this after the build.
 *
 * Run `npm run build` first. With neither flag it prints the hash.
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root       = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const readmePath = path.join( root, 'README.md' );
const pkg        = JSON.parse( await readFile( path.join( root, 'package.json' ), 'utf8' ) );
const built      = await readFile( path.join( root, 'dist', 'trustedlogin-grant.min.js' ) );
const integrity  = 'sha384-' + createHash( 'sha384' ).update( built ).digest( 'base64' );
const cdnUrl     = `https://cdn.jsdelivr.net/npm/${ pkg.name }@${ pkg.version }/dist/trustedlogin-grant.min.js`;
const tag        = `<script src="${ cdnUrl }" integrity="${ integrity }" crossorigin="anonymous" defer></script>`;

// Any version and any (or no) integrity attribute, so --write can fix both.
const tagPattern = /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@trustedlogin\/grant-access@[^"/]+\/dist\/trustedlogin-grant\.min\.js"[^>]*><\/script>/g;

const readme  = await readFile( readmePath, 'utf8' );
const matches = readme.match( tagPattern ) || [];

if ( 1 !== matches.length ) {
	console.error( `README.md must have exactly one jsDelivr <script> tag; found ${ matches.length }.` );
	process.exit( 1 );
}

if ( process.argv.includes( '--write' ) ) {
	await writeFile( readmePath, readme.replace( tagPattern, tag ) );
	console.log( `README.md now loads ${ pkg.version } with ${ integrity }` );
} else if ( process.argv.includes( '--check' ) ) {
	const matchesBuild = matches[ 0 ] === tag;

	if ( ! matchesBuild ) {
		console.error( 'The <script> tag in README.md does not match this build.' );
		console.error( `  README: ${ matches[ 0 ] }` );
		console.error( `  Build:  ${ tag }` );
		console.error( 'Run `npm run sri` and commit README.md.' );
		process.exit( 1 );
	}

	console.log( `README.md matches ${ pkg.version } (${ integrity })` );
} else {
	console.log( integrity );
}
