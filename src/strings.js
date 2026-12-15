/**
 * English labels for `<trustedlogin-grant>`.
 *
 * The keys match the Gravity Forms field's localized strings, so a site can
 * pass the same translations to both.
 *
 * `[vendor]` and `[login_site]` in `hasAccessToSite` are replaced with the
 * `vendor` attribute and the site URL.
 */
export const DEFAULT_STRINGS = Object.freeze( {
	siteUrlLabel:       'Your site URL',
	placeholder:        'https://example.com',
	grantAccess:        'Grant Access',
	granting:           'Granting Access…',
	revokeAccess:       'Revoke Access',
	revoking:           'Revoking Access…',
	hasAccessToSite:    '[vendor] has access to [login_site]',
	vendorName:         'Support',
	accessRevoked:      'Access revoked.',
	invalidUrl:         'Please enter a valid URL (for example, https://example.com).',
	popupBlocked:       'Your browser blocked the popup. Click the link below to grant access in a new tab.',
	openManually:       'Open grant-access page in a new tab',
	popupBlockedRevoke: 'Your browser blocked the popup. Click the link below to revoke access in a new tab.',
	openManuallyRevoke: 'Open revoke-access page in a new tab',
	replyAmbiguous:     'Another field on this page is waiting for a reply too, so this one cannot tell which tab answered. Copy the access key shown in the tab and paste it below.',
	replyAmbiguousRevoke: 'Another field on this page is waiting for a reply too, so this one cannot tell which tab answered. Check the Users screen on your site and delete the support user if it is still there.',
	popupClosedEarly:   'The window closed before access was granted. If it showed "Page not found", log in to your site in this browser and click Grant Access again. Still not found? Open your WordPress dashboard and enter its address as your site URL.',
	popupClosedEarlyRevoke: 'The window closed before access was revoked. Click Revoke Access to try again.',
	keyMissing:         'The grant response did not include an access key. Please try again.',
	grantFailed:        'Grant failed. Please try again.',
	revokeFailed:       'Revoke failed. Please try again.',
	revokeTimeout:      'We could not confirm that access was revoked. Check the Users screen on your site and delete the support user if it is still there.',
	manualKeyLabel:     'Or enter the access key manually',
	manualKeyHint:      'Copy the access key shown on the client site after granting access, then paste it here.',
	manualKeySubmit:    'Use this key',
	manualKeyMissing:   'Please paste the access key before continuing.',
} );

/**
 * The attribute name for a string key: `grantAccess` becomes `text-grant-access`.
 *
 * @param {string} key A DEFAULT_STRINGS key.
 *
 * @return {string} The attribute that overrides it.
 */
export function stringAttribute( key ) {
	return 'text-' + key.replace( /[A-Z]/g, ( c ) => '-' + c.toLowerCase() );
}
