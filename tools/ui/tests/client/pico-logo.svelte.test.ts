import Logo from '$lib/components/app/misc/Logo.svelte';
import { IS_PICO_BUILD } from '$lib/constants/app.constants';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';

// The Pico mark is four bars; llama.cpp's mark has no rect.
const BAR = 'rect';

describe.runIf(IS_PICO_BUILD)('Pico logo', () => {
	it('shows the four Pico bars', () => {
		const { container } = render(Logo);

		expect(container.querySelectorAll('svg')).toHaveLength(1);
		expect(container.querySelectorAll(BAR)).toHaveLength(4);
	});

	it('draws the bars in the text color, without the app icon tile', () => {
		const { container } = render(Logo);
		const fills = [...container.querySelectorAll('svg [fill]')].map((el) =>
			el.getAttribute('fill')
		);

		expect(fills).toHaveLength(4);
		expect(new Set(fills)).toEqual(new Set(['currentColor']));
	});
});

describe.skipIf(IS_PICO_BUILD)('standard logo', () => {
	it("keeps llama.cpp's mark", () => {
		const { container } = render(Logo);

		expect(container.querySelectorAll('svg')).toHaveLength(1);
		expect(container.querySelector(BAR)).toBeNull();
	});
});
