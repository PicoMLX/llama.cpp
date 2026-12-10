import { componentNames } from './catalog-names';
import { resolveElementProps, type Spec, type UIElement } from '@json-render/core';

type Fields = Record<string, unknown>;

const supportedTypes = new Set<string>(componentNames);
const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);
const identifier = /^[a-zA-Z0-9_-]{1,64}$/;
const encoder = new TextEncoder();
const maxSourceBytes = 32 * 1024;
const maxElements = 64;
const maxPropSlots = maxElements * (10 + 5 * 16);

function requireValid(condition: unknown): asserts condition {
	if (!condition) throw new Error('Unsupported JSON Render card.');
}

function record(value: unknown): value is Fields {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function onlyKeys(fields: Fields, ...keys: string[]): boolean {
	return Object.keys(fields).every((key) => keys.includes(key));
}

function bytes(text: string): number {
	return encoder.encode(text).length;
}

// Check the entire decoded input before passing any object to the renderer or its state store.
function checkJSON(value: unknown, depth = 0): void {
	requireValid(depth <= 64);

	if (typeof value === 'number') requireValid(Number.isFinite(value));

	if (Array.isArray(value)) {
		for (const item of value) checkJSON(item, depth + 1);
	} else if (record(value)) {
		for (const [key, child] of Object.entries(value)) {
			requireValid(!unsafeKeys.has(key));
			checkJSON(child, depth + 1);
		}
	}
}

function booleanPath(path: unknown, state: Fields): boolean {
	if (typeof path !== 'string' || !path.startsWith('/')) return false;

	const key = path.slice(1);

	return Object.hasOwn(state, key) && typeof state[key] === 'boolean';
}

function checkReadOnly(value: unknown): void {
	if (Array.isArray(value)) {
		for (const item of value) checkReadOnly(item);
	} else if (record(value)) {
		if (Object.hasOwn(value, '$state')) {
			const path = value.$state;

			requireValid(onlyKeys(value, '$state') && typeof path === 'string' && path.startsWith('/'));
			requireValid(path.split('/').every((part) => !unsafeKeys.has(part)));

			return;
		}

		for (const [key, child] of Object.entries(value)) {
			requireValid(!key.startsWith('$'));
			checkReadOnly(child);
		}
	}
}

function readAction(value: unknown): UIElement['on'] {
	requireValid(record(value) && onlyKeys(value, 'press'));
	const binding = value.press;

	requireValid(
		record(binding) && onlyKeys(binding, 'action', 'params') && binding.action === 'sendMessage'
	);
	const params = binding.params;

	requireValid(record(params) && onlyKeys(params, 'message'));
	const message = params.message;

	requireValid(typeof message === 'string' && message.trim() && bytes(message) <= 512);

	return { press: { action: 'sendMessage', params: { message } } };
}

function displayString(value: unknown): string {
	return typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
}

function checkComponentProps(type: string, props: Fields): void {
	for (const value of Object.values(props)) {
		if (typeof value === 'string') requireValid(bytes(value) <= 2048);
	}

	if (type === 'Button' || type === 'Switch' || type === 'Toggle') {
		const label = props.label ?? (type === 'Button' ? props.text : undefined);

		requireValid(typeof label === 'string' && label.trim());
	}

	if (type === 'Metric') requireValid(bytes(displayString(props.value)) <= 64);

	if (type !== 'BarChart' && type !== 'LineChart') return;

	if (props.height !== undefined) {
		requireValid(typeof props.height === 'number' && props.height >= 100 && props.height <= 320);
	}

	if (props.data === undefined) return;

	requireValid(Array.isArray(props.data) && props.data.length <= 16);
	const xKey = typeof props.xKey === 'string' ? props.xKey : 'x';
	const yKey = typeof props.yKey === 'string' ? props.yKey : 'y';

	for (const row of props.data) {
		requireValid(record(row));
		const label = Object.hasOwn(row, xKey) ? row[xKey] : undefined;
		const value = Object.hasOwn(row, yKey) ? row[yKey] : undefined;

		requireValid(bytes(displayString(label)) <= 128);

		if (typeof value === 'string') requireValid(bytes(value) <= 128);

		const number = typeof value === 'string' ? Number(value.replace(/[^0-9.-]/g, '')) : value;

		if (typeof number === 'number') requireValid(Number.isNaN(number) || Math.abs(number) <= 1e12);
	}
}

export function parseJSONRenderSpec(source: string): Spec {
	requireValid(source.length <= maxSourceBytes && bytes(source) <= maxSourceBytes);
	const raw: unknown = JSON.parse(source);

	checkJSON(raw);
	requireValid(record(raw) && onlyKeys(raw, 'root', 'elements', 'state'));
	requireValid(typeof raw.root === 'string' && record(raw.elements));
	const entries = Object.entries(raw.elements);

	requireValid(entries.length >= 1 && entries.length <= maxElements);
	const state = raw.state === undefined ? {} : raw.state;

	requireValid(record(state) && Object.keys(state).length <= 16);
	requireValid(Object.keys(state).every((key) => identifier.test(key)));

	// A shared state value can be referenced many times. Charge its resolved size at
	// every occurrence, including elements hidden by a switch at mount time.
	let slots = 0;
	let textBytes = 0;

	function charge(value: unknown): void {
		requireValid(++slots <= maxPropSlots);

		if (typeof value === 'string') {
			textBytes += bytes(value);
			requireValid(textBytes <= maxPropSlots * 32);
		} else if (Array.isArray(value)) {
			for (const item of value) charge(item);
		} else if (record(value)) {
			for (const [key, child] of Object.entries(value)) {
				textBytes += bytes(key);
				requireValid(textBytes <= maxPropSlots * 32);
				charge(child);
			}
		}
	}

	const elements: Spec['elements'] = Object.create(null);

	for (const [key, value] of entries) {
		requireValid(
			identifier.test(key) &&
				record(value) &&
				onlyKeys(value, 'type', 'props', 'children', 'visible', 'on')
		);
		const type = value.type;

		requireValid(typeof type === 'string' && supportedTypes.has(type));
		const props = value.props === undefined ? {} : value.props;

		requireValid(record(props));
		for (const [name, child] of Object.entries(props)) {
			if (record(child) && Object.hasOwn(child, '$bindState')) {
				requireValid((type === 'Switch' || type === 'Toggle') && name === 'checked');
				requireValid(onlyKeys(child, '$bindState') && booleanPath(child.$bindState, state));
			} else {
				checkReadOnly(child);
			}
		}
		const resolved = resolveElementProps(props, { stateModel: state });

		charge(resolved);
		checkComponentProps(type, resolved);

		const element: UIElement = { props, type };

		if (value.children !== undefined) {
			requireValid(
				Array.isArray(value.children) && value.children.every((id) => typeof id === 'string')
			);
			element.children = value.children;
		}

		if (value.visible !== undefined) {
			const condition = value.visible;

			requireValid(key !== raw.root && record(condition) && onlyKeys(condition, '$state', 'eq'));
			requireValid(
				typeof condition.$state === 'string' &&
					booleanPath(condition.$state, state) &&
					typeof condition.eq === 'boolean'
			);
			element.visible = { $state: condition.$state, eq: condition.eq };
		}

		if (value.on !== undefined) {
			requireValid(type === 'Button');
			element.on = readAction(value.on);
		}

		elements[key] = element;
	}

	const visited = new Set<string>();

	function visit(key: string, depth: number): void {
		requireValid(depth <= 8 && Object.hasOwn(elements, key) && !visited.has(key));
		visited.add(key);
		for (const child of elements[key].children ?? []) visit(child, depth + 1);
	}
	visit(raw.root, 1);
	requireValid(visited.size === entries.length);

	return { elements, root: raw.root, state };
}
