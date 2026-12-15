/**
 * React 19 page: props become element properties, and `on…` props become
 * event listeners. `?value=` restores a stored value.
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.js';

const initialValue = new URLSearchParams( window.location.search ).get( 'value' ) || '';

function App() {
	const [ disabled, setDisabled ] = useState( false );
	const [ log, setLog ]           = useState( [] );
	const add = ( entry ) => setLog( ( entries ) => [ ...entries, entry ] );

	return (
		<form id="support" method="post" action="/submit">
			<trustedlogin-grant
				id="grant-1"
				namespace="acme"
				name="trustedlogin"
				vendor="Acme Support"
				disabled={ disabled }
				value={ initialValue }
				ongranted={ ( event ) => add( 'granted:' + event.detail.key ) }
				ongrant-error={ ( event ) => add( 'grant-error:' + event.detail.code ) }
			/>
			<button type="button" id="toggle" onClick={ () => setDisabled( ( on ) => ! on ) }>Toggle disabled</button>
			<button id="send" type="submit">Send</button>
			<output id="log">{ log.join( '|' ) }</output>
		</form>
	);
}

createRoot( document.getElementById( 'app' ) ).render( <App /> );
