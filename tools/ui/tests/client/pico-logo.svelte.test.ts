import picoFavicon from '$lib/assets/pico-logo.svg?raw';
import Logo from '$lib/components/app/misc/Logo.svelte';
import { IS_PICO_BUILD } from '$lib/constants/app.constants';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';

// The Pico mark is four bars; llama.cpp's mark has no rect.
const BAR = 'rect';

function expectBars(svg: Element, height: number, gap: number) {
	const bars = [...svg.querySelectorAll(BAR)];
	const span = 70.12 - height * Math.tan((21.5 * Math.PI) / 180);
	const width = (span - 3 * gap) / 4;

	expect(bars).toHaveLength(4);
	bars.forEach((bar, index) => {
		expect(bar.width.baseVal.value).toBeCloseTo(width, 3);
		expect(bar.height.baseVal.value).toBe(height);
		expect(bar.x.baseVal.value).toBeCloseTo(index * (width + gap) - span / 2, 3);
		expect(bar.y.baseVal.value).toBe(-height / 2);
	});

	return bars;
}

describe.runIf(IS_PICO_BUILD)('Pico logo', () => {
	it('keeps the wide Forward silhouette inside the square logo slot', () => {
		const { container } = render(Logo);
		const svg = container.querySelector('svg')!;

		expect(container.querySelectorAll('svg')).toHaveLength(1);
		expect(svg.getAttribute('viewBox')).toBe('0 0 70.12 36');
		expect(svg.querySelector('g')?.getAttribute('transform')).toBe(
			'translate(35.06 18) skewX(-21.5)'
		);
		expectBars(svg, 36, 2.4);
	});

	it('widens the favicon gaps and puts the lime stripe on the right', () => {
		const svg = new DOMParser().parseFromString(picoFavicon, 'image/svg+xml').documentElement;

		expect(svg.getAttribute('viewBox')).toBe('0 0 100 100');
		expect(svg.querySelector('g')?.getAttribute('transform')).toBe('translate(50 50) skewX(-21.5)');
		const bars = expectBars(svg, 41, 3.6);

		expect(bars.map((bar) => bar.getAttribute('fill'))).toEqual([
			'#4a4a55',
			'#585f57',
			'#6b7b56',
			'#c9ff00'
		]);
		expect(bars[3].getAttribute('style')).toContain('color(display-p3 0.834 1.000 0.209)');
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
