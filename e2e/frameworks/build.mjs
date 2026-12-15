/**
 * Builds the React 19 and Svelte 5 test pages into dist/. Both import the
 * element from ../../src, so the tests run the code in this repository.
 *
 * Run `npm ci` in this folder first.
 */
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here    = path.dirname( fileURLToPath( import.meta.url ) );
const require = createRequire( import.meta.url );

try {
	require.resolve( 'svelte/compiler' );
	require.resolve( 'react-dom/client' );
} catch ( e ) {
	console.error( 'The framework test pages need their own dependencies. Run: npm ci --prefix e2e/frameworks' );
	process.exit( 1 );
}

const { compile } = await import( 'svelte/compiler' );

const sveltePlugin = {
	name: 'svelte',
	setup( pluginBuild ) {
		pluginBuild.onLoad( { filter: /\.svelte$/ }, async ( args ) => {
			const source = await readFile( args.path, 'utf8' );
			const result = compile( source, { filename: args.path, generate: 'client' } );

			return { contents: result.js.code, loader: 'js', resolveDir: path.dirname( args.path ) };
		} );
	},
};

const shared = {
	bundle:   true,
	format:   'iife',
	target:   'es2020',
	logLevel: 'warning',
	define:   { 'process.env.NODE_ENV': '"production"' },
	// Resolve the frameworks from this folder's node_modules.
	nodePaths: [ path.join( here, 'node_modules' ) ],
	conditions: [ 'browser' ],
};

await build( {
	...shared,
	entryPoints: [ path.join( here, 'react-app.jsx' ) ],
	outfile:     path.join( here, 'dist', 'react.js' ),
	jsx:         'automatic',
} );

await build( {
	...shared,
	entryPoints: [ path.join( here, 'svelte-app.js' ) ],
	outfile:     path.join( here, 'dist', 'svelte.js' ),
	plugins:     [ sveltePlugin ],
} );

console.log( 'Built the React and Svelte test pages into e2e/frameworks/dist' );
