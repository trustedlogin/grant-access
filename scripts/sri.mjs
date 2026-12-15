/**
 * Keeps the <script> tag in README.md and examples/support-form.html in
 * step with the built file.
 *
 * The tag loads dist/trustedlogin-grant.min.js from jsDelivr with an
 * `integrity` hash, so a browser refuses the file if the CDN ever serves
 * anything other than what was published.
 *
 *   node scripts/sri.mjs --write   Set each tag's version and hash from
 *                                  package.json and the built file.
 *   node scripts/sri.mjs --check   Fail if a tag does not match them.
 *                                  `npm publish` runs this after the build.
 *
 * Run `npm run build` first. With neither flag it prints the hash.
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root       = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
// Each file must hold exactly one tag.
const FILES      = [ 'README.md', 'examples/support-form.html' ];
const pkg        = JSON.parse( await readFile( path.join( root, 'package.json' ), 'utf8' ) );
const built      = await readFile( path.join( root, 'dist', 'trustedlogin-grant.min.js' ) );
const integrity  = 'sha384-' + createHash( 'sha384' ).update( built ).digest( 'base64' );
const cdnUrl     = `https://cdn.jsdelivr.net/npm/${ pkg.name }@${ pkg.version }/dist/trustedlogin-grant.min.js`;
const tag        = `<script src="${ cdnUrl }" integrity="${ integrity }" crossorigin="anonymous" defer></script>`;

// Any version and any (or no) integrity attribute, so --write can fix both.
const tagPattern = /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@trustedlogin\/grant-access@[^"/]+\/dist\/trustedlogin-grant\.min\.js"[^>]*><\/script>/g;

let failed = false;

for ( const file of FILES ) {
	const filePath = path.join( root, file );
	const text     = await readFile( filePath, 'utf8' );
	const matches  = text.match( tagPattern ) || [];

	if ( 1 !== matches.length ) {
		console.error( `${ file } must have exactly one jsDelivr <script> tag; found ${ matches.length }.` );
		failed = true;
		continue;
	}

	if ( process.argv.includes( '--write' ) ) {
		await writeFile( filePath, text.replace( tagPattern, tag ) );
		console.log( `${ file } now loads ${ pkg.version } with ${ integrity }` );
	} else if ( process.argv.includes( '--check' ) ) {
		if ( matches[ 0 ] !== tag ) {
			console.error( `The <script> tag in ${ file } does not match this build.` );
			console.error( `  ${ file }: ${ matches[ 0 ] }` );
			console.error( `  Build: ${ tag }` );
			console.error( `Run \`npm run sri\` and commit ${ file }.` );
			failed = true;
			continue;
		}

		console.log( `${ file } matches ${ pkg.version } (${ integrity })` );
	}
}

if ( ! process.argv.includes( '--write' ) && ! process.argv.includes( '--check' ) ) {
	console.log( integrity );
}

if ( failed ) {
	process.exit( 1 );
}
