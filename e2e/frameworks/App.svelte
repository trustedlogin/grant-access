<!--
	Svelte 5 page: attributes on a custom element are set as properties when
	the element has one, and `on…` attributes become event listeners.
	`?value=` restores a stored value.
-->
<script>
	import '../../src/index.js';

	const value = new URLSearchParams( window.location.search ).get( 'value' ) || '';

	let disabled = $state( false );
	let log      = $state( [] );
</script>

<form id="support" method="post" action="/submit">
	<trustedlogin-grant
		id="grant-1"
		namespace="acme"
		name="trustedlogin"
		vendor="Acme Support"
		{disabled}
		{value}
		ongranted={( event ) => log.push( 'granted:' + event.detail.key )}
		ongrant-error={( event ) => log.push( 'grant-error:' + event.detail.code )}
	></trustedlogin-grant>
	<button type="button" id="toggle" onclick={() => ( disabled = ! disabled )}>Toggle disabled</button>
	<button id="send" type="submit">Send</button>
	<output id="log">{log.join( '|' )}</output>
</form>
