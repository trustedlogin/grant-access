// Compile-only check that the declarations describe the real API. Run with
// `npm run test:types`; nothing here runs.
import { GrantFlow, discoverSiteUrl, lookupSiteUrl, formatValue, normalizeSiteUrl, parseValue, toSiteBase, type GrantFlowEvent, type TrustedLoginGrantElement } from './index';

const el = document.createElement( 'trustedlogin-grant' );
const typed: TrustedLoginGrantElement = el;

typed.disabled = false;
typed.strings  = { grantAccess: 'Dar acceso' };
typed.addEventListener( 'granted', ( event ) => event.detail.key.toUpperCase() );
typed.addEventListener( 'grant-error', ( event ) => event.detail.code );
typed.addEventListener( 'revoked', ( event ) => event.detail.confirmed );

const flow = new GrantFlow( { namespace: 'acme', onEvent: ( type: GrantFlowEvent[ 'type' ] ) => type, discover: true, discoveryTimeout: 2000 } );
const logType = ( type: string ): void => {};
const typeOnly = new GrantFlow( { namespace: 'acme', onEvent: logType } );
const found: Promise<string> = discoverSiteUrl( toSiteBase( 'https://example.com/blog/wp-admin/' ), { timeout: 1000 } );

flow.setSite( normalizeSiteUrl( 'example.com' ) );
flow.open( 'grant' );
flow.cancel();

const where: string = flow.wordpressUrl || flow.siteBase;

const parts: { siteUrl: string; accessKey: string } = parseValue( formatValue( 'https://example.com', 'k' ) );

const looked: Promise<string> = lookupSiteUrl( 'https://example.com' ).then( ( result ) => result.reason );

// The event type narrows its detail.
const narrowed = new GrantFlow( {
	namespace: 'acme',
	onEvent:   ( type, detail ) => {
		if ( 'granted' === type ) {
			detail.key.toUpperCase();
		} else if ( 'grant_error' === type ) {
			detail.code.toUpperCase();
		} else if ( 'blocked' === type ) {
			detail.url.toUpperCase();
		}
	},
} );

const grantKey: string = typed.grantKey;

export { parts, found, where, looked, narrowed, grantKey, typeOnly };
