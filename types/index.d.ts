/**
 * Types for @trustedlogin/grant-access. Kept by hand next to src/; the build
 * copies this file to dist/index.d.ts. `npm run test:types` fails when an
 * export here is missing from src/, has a type the source does not fit, or
 * when src/ exports something not declared here (types/source-check.ts).
 */

export const KEY_SEPARATOR: string;
export const DEFAULT_REVOKE_TIMEOUT: number;
export const DEFAULT_DISCOVERY_TIMEOUT: number;
export const MESSAGE_TYPES: readonly [ 'granting', 'granted', 'grant_error', 'revoking', 'revoked', 'revoke_error' ];
export const TAG_NAME: 'trustedlogin-grant';

export type GrantStrings = {
	siteUrlLabel: string;
	placeholder: string;
	grantAccess: string;
	granting: string;
	revokeAccess: string;
	revoking: string;
	hasAccessToSite: string;
	vendorName: string;
	accessRevoked: string;
	invalidUrl: string;
	popupBlocked: string;
	openManually: string;
	popupBlockedRevoke: string;
	openManuallyRevoke: string;
	popupClosedEarly: string;
	popupClosedEarlyRevoke: string;
	replyAmbiguous: string;
	replyAmbiguousRevoke: string;
	keyMissing: string;
	grantFailed: string;
	revokeFailed: string;
	revokeTimeout: string;
	manualKeyLabel: string;
	manualKeyHint: string;
	manualKeySubmit: string;
	manualKeyMissing: string;
};

export const DEFAULT_STRINGS: Readonly<GrantStrings>;

export function formatValue( siteUrl: string, accessKey?: string ): string;
export function parseValue( value: string ): { siteUrl: string; accessKey: string };
export function isValidSiteUrl( raw: string ): boolean;
export function isPlausibleSiteUrl( raw: string ): boolean;
export function normalizeSiteUrl( raw: string ): string;
export function toOrigin( siteUrl: string ): string;
export function toSiteBase( siteUrl: string ): string;
export function discoverSiteUrl( siteBase: string, options?: { fetch?: typeof fetch; timeout?: number } ): Promise<string>;
export function lookupSiteUrl( siteBase: string, options?: { fetch?: typeof fetch; timeout?: number } ): Promise<{ url: string; reason: string; found: boolean }>;
export function buildAccessUrl( args: { siteUrl?: string; siteOrigin?: string; namespace: string; openerOrigin: string; revoke?: boolean } ): string;
export function defineTrustedLoginGrant( tagName?: string ): boolean;

export type FlowType = 'grant' | 'revoke';

export type GrantFlowEvent =
	| { type: 'message'; detail: { type: string } }
	| { type: 'granting'; detail: Record<string, never> }
	| { type: 'granted'; detail: { key: string; expiration?: number } }
	| { type: 'key-missing'; detail: Record<string, never> }
	| { type: 'grant_error'; detail: { code: string; message: string } }
	| { type: 'revoking'; detail: Record<string, never> }
	| { type: 'revoked'; detail: Record<string, never> }
	| { type: 'revoke_error'; detail: { code: string; message: string } }
	| { type: 'revoke-timeout'; detail: Record<string, never> }
	| { type: 'blocked'; detail: { url: string; type: FlowType } }
	| { type: 'popup-closed'; detail: { type: FlowType; receivedProgress: boolean } }
	| { type: 'reply-ambiguous'; detail: { type: FlowType } };

/**
 * The arguments onEvent() receives. Checking the type narrows the detail.
 */
export type GrantFlowEventArgs = {
	[ K in GrantFlowEvent[ 'type' ] ]: [ type: K, detail: Extract<GrantFlowEvent, { type: K }>[ 'detail' ] ];
}[ GrantFlowEvent[ 'type' ] ];

/**
 * An onEvent() callback: `( type, detail )`, where checking `type` narrows
 * `detail`, or one that reads only the type (give its parameter a type).
 */
export type GrantFlowEventHandler =
	| ( ( ...args: GrantFlowEventArgs ) => void )
	| ( ( type: GrantFlowEvent[ 'type' ] ) => void );

export interface GrantFlowOptions {
	namespace: string;
	onEvent?: GrantFlowEventHandler;
	window?: Window;
	revokeTimeout?: number;
	discover?: boolean;
	discoveryTimeout?: number;
	fetch?: typeof fetch;
	debug?: boolean | ( () => boolean );
}

export class GrantFlow {
	constructor( options: GrantFlowOptions );
	namespace: string;
	revokeTimeout: number;
	readonly siteOrigin: string;
	readonly siteBase: string;
	readonly wordpressUrl: string;
	setSite( siteUrl: string ): string;
	accessUrl( type?: FlowType ): string;
	/** Keep the address the last window opened, after the customer pastes a key from it. */
	confirmOpenedSite(): void;
	open( type?: FlowType ): 'opened' | 'blocked' | 'focused';
	cancel(): void;
	destroy(): void;
}

export type GrantErrorCode =
	| 'invalid-url'
	| 'popup-blocked'
	| 'popup-closed'
	| 'reply-ambiguous'
	| 'grant-failed'
	| 'key-missing'
	| 'manual-key-missing'
	| 'revoke-failed'
	| 'revoke-timeout';

export interface GrantedDetail { siteUrl: string; key: string; value: string; source: 'popup' | 'manual' }
export interface RevokedDetail { siteUrl: string; value: string; confirmed: boolean }
export interface ChangeDetail { value: string }
export interface GrantErrorDetail { code: GrantErrorCode; message: string; clientCode?: string; url?: string }

export interface TrustedLoginGrantEventMap extends HTMLElementEventMap {
	granted: CustomEvent<GrantedDetail>;
	revoked: CustomEvent<RevokedDetail>;
	change: CustomEvent<ChangeDetail>;
	'grant-error': CustomEvent<GrantErrorDetail>;
}

export class TrustedLoginGrantElement extends HTMLElement {
	value: string;
	readonly siteUrl: string;
	/** The access key, or ''. Not `accessKey`, which is HTMLElement's keyboard shortcut. */
	readonly grantKey: string;
	readonly state: 'idle' | 'granting' | 'granted' | 'revoking';
	strings: Partial<GrantStrings>;
	disabled: boolean;
	debug: boolean;
	name: string;
	namespace: string;
	vendor: string;
	reset(): void;
	text( key: keyof GrantStrings ): string;

	addEventListener<K extends keyof TrustedLoginGrantEventMap>( type: K, listener: ( this: TrustedLoginGrantElement, event: TrustedLoginGrantEventMap[ K ] ) => unknown, options?: boolean | AddEventListenerOptions ): void;
	addEventListener( type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions ): void;
	removeEventListener<K extends keyof TrustedLoginGrantEventMap>( type: K, listener: ( this: TrustedLoginGrantElement, event: TrustedLoginGrantEventMap[ K ] ) => unknown, options?: boolean | EventListenerOptions ): void;
	removeEventListener( type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions ): void;
}

declare global {
	interface HTMLElementTagNameMap {
		'trustedlogin-grant': TrustedLoginGrantElement;
	}
}
