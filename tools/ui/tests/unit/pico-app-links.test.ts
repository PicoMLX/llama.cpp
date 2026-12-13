import { appLinks } from '$lib/utils/pico-app-links';
import { describe, expect, it } from 'vitest';

describe('external links from MCP apps', () => {
	const place = 'https://maps.apple.com/place?coordinate=37.77,-122.42&name=Mission+Park';
	const route =
		'https://maps.apple.com/directions?source=Union+Square&destination=Ferry+Building&mode=walking';
	const maps = appLinks(
		{
			endpoints: [
				{ optional: ['name'], required: ['coordinate'], url: 'https://maps.apple.com/place' },
				{
					choices: { mode: ['driving', 'walking', 'transit'] },
					optional: ['mode'],
					required: ['source', 'destination'],
					url: 'https://maps.apple.com/directions'
				}
			]
		},
		undefined
	);
	const credit = 'https://weatherkit.apple.com/legal-attribution.html';
	const attribution = appLinks({ urls: [credit] }, undefined);
	const search = { result: { collection: 'results', field: 'url' } };

	it('opens static destinations only for the view that declares them', () => {
		expect(attribution.canOpen).toBe(true);
		expect(attribution.resolve(credit)).toBe(credit);
		expect(attribution.resolve(credit + '?track=1')).toBeUndefined();
		expect(maps.resolve(credit)).toBeUndefined();
	});

	it('opens only exact HTTP(S) sources in the specified result field', () => {
		const source = 'https://source.example/story#part';
		const http = 'http://archive.example/';
		const links = appLinks(search, {
			results: [{ url: source }, { url: http }, { other: credit }]
		});

		expect(links.canOpen).toBe(true);
		expect(links.resolve(source)).toBe(source);
		expect(links.resolve(http)).toBe(http);
		expect(links.resolve(source + '2')).toBeUndefined();
		expect(links.resolve(credit)).toBeUndefined();
		expect(appLinks(search, { results: [] }).canOpen).toBe(false);
		expect(appLinks(undefined, { urls: [source] }).canOpen).toBe(false);
	});

	it.each([
		'https://user:secret@source.example/story',
		'file:///document',
		'javascript:alert(1)',
		'//source.example/story',
		'/story',
		'https://',
		'https://source.example/' + 'x'.repeat(8200),
		null
	])('rejects credentials, unsafe schemes and invalid URLs', (url) => {
		const links = appLinks({ ...search, urls: [url] }, { results: [{ url }] });

		expect(links.canOpen).toBe(false);
		expect(links.resolve(url)).toBeUndefined();
	});

	it.each([place, route, route.replace('&mode=walking', '')])(
		'allows a declared endpoint and its parameters',
		(url) => {
			expect(maps.canOpen).toBe(true);
			expect(maps.resolve(url)).toBe(url);
			expect(attribution.resolve(url)).toBeUndefined();
		}
	);

	it.each([
		place.replace('https:', 'http:'),
		place.replace('maps.apple.com', 'maps.apple.com.example.org'),
		place.replace('maps.apple.com', 'name@maps.apple.com'),
		place.replace('maps.apple.com', 'maps.apple.com:8443'),
		place.replace('/place?', '/another-path?'),
		place + '#fragment',
		place + '&unexpected=value',
		place + '&coordinate=1,2',
		place + '&%6Eame=Mission',
		route.replace('walking', 'invalid'),
		route.replace('Ferry+Building', ''),
		route.replace('Ferry+Building', '%20'),
		route.replace('destination=Ferry+Building&', '')
	])('rejects destinations outside the endpoint contract', (url) => {
		expect(maps.resolve(url)).toBeUndefined();
	});

	it('ignores malformed or overly broad declarations', () => {
		const base = { optional: [], required: ['key'], url: 'https://app.example/view' };

		for (const rule of [
			null,
			{ ...base, url: 'http://app.example/view' },
			{ ...base, url: base.url + '?extra' },
			{ ...base, choices: { key: 'yes' } },
			{ ...base, required: undefined },
			{ ...base, optional: 'extra' }
		]) {
			expect(appLinks({ endpoints: [rule] }, undefined).canOpen).toBe(false);
		}
		expect(appLinks({ endpoints: Array(33).fill(base) }, undefined).canOpen).toBe(false);
	});
});
