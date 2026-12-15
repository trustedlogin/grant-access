/**
 * React 18 passes unknown props to custom elements as attributes and does not
 * attach `on*` props as listeners, so events need a ref. This is the pattern
 * the README shows.
 */
import { useEffect, useRef, useState } from 'react';
import { render, act } from '@testing-library/react';
import '../src/index.js';

const SITE = 'https://customer.example';

function SupportForm( { onGranted } ) {
	const ref                 = useRef( null );
	const [ count, setCount ] = useState( 0 );

	useEffect( () => {
		const el = ref.current;
		const handler = ( event ) => {
			setCount( ( c ) => c + 1 );
			onGranted( event.detail );
		};

		el.addEventListener( 'granted', handler );

		return () => el.removeEventListener( 'granted', handler );
	}, [ onGranted ] );

	return (
		<form data-testid="form">
			<trustedlogin-grant ref={ ref } namespace="acme" name="trustedlogin" vendor="Acme" />
			<output data-testid="count">{ count }</output>
		</form>
	);
}

test( 'works in React 18 with a ref for events, and survives re-renders', () => {
	const popup = { closed: false, focus() {}, close() { this.closed = true; } };

	window.open = jest.fn( () => popup );

	const onGranted = jest.fn();
	const { getByTestId, container } = render( <SupportForm onGranted={ onGranted } /> );
	const el = container.querySelector( 'trustedlogin-grant' );

	expect( el.getAttribute( 'namespace' ) ).toBe( 'acme' );

	const input = el.shadowRoot.querySelector( '[part="input"]' );

	input.value = SITE;
	input.dispatchEvent( new Event( 'input' ) );
	el.shadowRoot.querySelector( '[part="button"]' ).click();

	act( () => {
		window.dispatchEvent( new MessageEvent( 'message', {
			data:   { type: 'granted', key: 'REACT-KEY' },
			origin: SITE,
			source: popup,
		} ) );
	} );

	expect( onGranted ).toHaveBeenCalledWith( expect.objectContaining( { key: 'REACT-KEY' } ) );

	// The state update re-rendered the form; the hidden input the element
	// added is still there.
	expect( getByTestId( 'count' ).textContent ).toBe( '1' );
	expect( new FormData( getByTestId( 'form' ) ).get( 'trustedlogin' ) ).toBe( SITE + ' \u{1F517} REACT-KEY' );
} );

test( 'React 18 disabled={false} and debug={false} leave the field on', () => {
	const { container, rerender } = render( <trustedlogin-grant namespace="acme" disabled={ false } debug={ false } /> );
	const el = container.querySelector( 'trustedlogin-grant' );

	// React 18 writes the string "false" for a false prop on a custom element.
	expect( el.getAttribute( 'disabled' ) ).toBe( 'false' );
	expect( el.disabled ).toBe( false );
	expect( el.debug ).toBe( false );
	expect( el.shadowRoot.querySelector( '[part="input"]' ).disabled ).toBe( false );

	rerender( <trustedlogin-grant namespace="acme" disabled={ true } /> );

	expect( el.disabled ).toBe( true );
	expect( el.shadowRoot.querySelector( '[part="input"]' ).disabled ).toBe( true );
} );
