import type { PageLoad } from './$types';
import { error } from '@sveltejs/kit';
import { IS_PICO_BUILD } from '$lib/constants';
import { loadAppRoute } from '$lib/stores/init';

export const load: PageLoad = ({ fetch }) => {
	if (!IS_PICO_BUILD) error(404, 'Not found');

	return loadAppRoute(fetch);
};
