import { defineConfig, devices } from '@playwright/test';

const FORM_PORT = process.env.TL_GRANT_FORM_PORT || '4410';

export default defineConfig( {
	testDir:       '.',
	testMatch:     '*.spec.mjs',
	timeout:       30_000,
	retries:       0,
	workers:       1,
	fullyParallel: false,
	reporter:      process.env.CI ? [ [ 'list' ], [ 'github' ] ] : 'list',
	use: {
		baseURL: `http://127.0.0.1:${ FORM_PORT }`,
		trace:   'retain-on-failure',
	},
	webServer: {
		command:             'node server.mjs',
		cwd:                 '.',
		url:                 `http://127.0.0.1:${ FORM_PORT }/`,
		reuseExistingServer: false,
		timeout:             15_000,
	},
	projects: [
		{ name: 'chromium', use: { ...devices[ 'Desktop Chrome' ] } },
	],
} );
