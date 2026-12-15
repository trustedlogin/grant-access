/**
 * Builds the package:
 *
 * - dist/index.js                   ES module, for bundlers and `import`.
 * - dist/trustedlogin-grant.min.js  One file for a <script> tag. Registers
 *                                   <trustedlogin-grant> and sets
 *                                   window.TrustedLoginGrant.
 * - dist/index.d.ts                 Types, copied from types/index.d.ts.
 *
 * Each .js file gets a .js.map source map next to it.
 *
 * `--copy-to <dir>` also copies the <script> file, without its source map
 * and the comment that points to it, into <dir>. The connector plugin uses it
 * to ship the file.
 */
import { build } from 'esbuild';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root  = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const pkg   = JSON.parse( await readFile( path.join( root, 'package.json' ), 'utf8' ) );
const entry = path.join( root, 'src/index.js' );
const dist  = path.join( root, 'dist' );

const banner = `/*! ${ pkg.name } ${ pkg.version } | ${ pkg.license } */`;

// ES2020 syntax, checked against the oldest browsers the README lists.
const target = [ 'es2020', 'chrome80', 'edge80', 'firefox78', 'safari14.1' ];

await build( {
	entryPoints: [ entry ],
	outfile:     path.join( dist, 'index.js' ),
	bundle:      true,
	format:      'esm',
	target,
	sourcemap:   true,
	banner:      { js: banner },
	logLevel:    'warning',
} );

const browserFile = path.join( dist, 'trustedlogin-grant.min.js' );

await build( {
	entryPoints: [ entry ],
	outfile:     browserFile,
	bundle:      true,
	format:      'iife',
	globalName:  'TrustedLoginGrant',
	minify:      true,
	target,
	sourcemap:   true,
	banner:      { js: banner },
	logLevel:    'warning',
} );

// Hand-kept types; see types/index.d.ts.
await copyFile( path.join( root, 'types', 'index.d.ts' ), path.join( dist, 'index.d.ts' ) );

const copyIndex = process.argv.indexOf( '--copy-to' );

if ( -1 !== copyIndex ) {
	const destination = process.argv[ copyIndex + 1 ];

	if ( ! destination ) {
		throw new Error( '--copy-to needs a directory' );
	}

	const dir = path.resolve( process.cwd(), destination );

	const script = ( await readFile( browserFile, 'utf8' ) ).replace( /\n\/\/# sourceMappingURL=\S+\s*$/, '\n' );

	await mkdir( dir, { recursive: true } );
	await writeFile( path.join( dir, path.basename( browserFile ) ), script );
}

console.log( `Built ${ pkg.name } ${ pkg.version } into ${ path.relative( process.cwd(), dist ) || 'dist' }` );
