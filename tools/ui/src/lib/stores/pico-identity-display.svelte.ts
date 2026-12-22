import { browser } from '$app/environment';

const key = 'pico:discreet-profile:v1';

function read() {
	try {
		return browser && localStorage.getItem(key) === '1';
	} catch {
		return true;
	}
}
let discreet = $state(read());

export const identityDisplay = {
	get discreet() {
		return discreet;
	},
	set discreet(value: boolean) {
		discreet = value;
		try {
			localStorage.setItem(key, value ? '1' : '0');
		} catch {
			/* Applies to this tab. */
		}
	}
};
