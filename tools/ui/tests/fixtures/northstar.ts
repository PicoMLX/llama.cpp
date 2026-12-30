export function northstarResponse(path: string) {
	if (path.endsWith('/v1/pico/examples/quotes/search')) {
		return Response.json([
			{
				page: 1,
				supplier: 'Arbor',
				text: 'Example Arbor $7,500 $450 $500 Delivery in four weeks'
			},
			{ page: 1, supplier: 'Cielo', text: '$7,900 $420 $600 Delivery in two weeks' },
			{ page: 2, supplier: 'Marlow', text: 'Coverage $500' },
			{
				page: 1,
				supplier: 'Marlow',
				text: '$8,200 $500 The delivery date has yet to be confirmed'
			}
		]);
	}

	if (path.endsWith('.pdf'))
		return new Response('%PDF-test', { headers: { 'content-type': 'application/pdf' } });

	throw new Error('Unexpected quote request');
}
