/**
 * Ports and origins for the browser tests. Each port is a separate origin.
 */
export const PORTS = {
	form:     Number( process.env.TL_GRANT_FORM_PORT || 4410 ),
	customer: Number( process.env.TL_GRANT_CUSTOMER_PORT || 4411 ),
	hijacked: Number( process.env.TL_GRANT_HIJACKED_PORT || 4412 ),
	other:    Number( process.env.TL_GRANT_OTHER_PORT || 4413 ),
	strict:   Number( process.env.TL_GRANT_STRICT_PORT || 4414 ),
	split:    Number( process.env.TL_GRANT_SPLIT_PORT || 4415 ),
	noRest:   Number( process.env.TL_GRANT_NO_REST_PORT || 4416 ),
	challenge: Number( process.env.TL_GRANT_CHALLENGE_PORT || 4417 ),
	rootNoRest: Number( process.env.TL_GRANT_ROOT_NO_REST_PORT || 4418 ),
};

export const ORIGINS = {
	form:     `http://127.0.0.1:${ PORTS.form }`,
	customer: `http://localhost:${ PORTS.customer }`,
	hijacked: `http://localhost:${ PORTS.hijacked }`,
	other:    `http://localhost:${ PORTS.other }`,
	strict:   `http://localhost:${ PORTS.strict }`,
	split:    `http://localhost:${ PORTS.split }`,
	noRest:   `http://localhost:${ PORTS.noRest }`,
	challenge: `http://localhost:${ PORTS.challenge }`,
	rootNoRest: `http://localhost:${ PORTS.rootNoRest }`,
};

/**
 * The URLs each fake customer site allows revoke replies to, like the client
 * SDK's `vendor/website`, `vendor/support_url`, home_url() and the
 * `trustedlogin/{ns}/login_feedback/allowed_referer_urls` filter. CUSTOMER
 * allows the form's host; STRICT allows only its own.
 */
export const ALLOWED_REFERER_URLS = {
	customer: [ ORIGINS.customer, ORIGINS.form ],
	strict:   [ ORIGINS.strict ],
	split:    [ ORIGINS.split, ORIGINS.form ],
	noRest:   [ ORIGINS.noRest, ORIGINS.form ],
	challenge: [ ORIGINS.challenge, ORIGINS.form ],
	rootNoRest: [ ORIGINS.rootNoRest, ORIGINS.form ],
};
