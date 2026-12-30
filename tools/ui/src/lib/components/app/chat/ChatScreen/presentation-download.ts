import type { Slide } from './example-library';
import JSZip from 'jszip';
import PptxGenJS from 'pptxgenjs';

// Keep model output in native, editable text boxes. Never interpret it as
// markup, a URL, a path, or a list of PowerPoint operations.
export async function downloadPresentation(slides: Slide[], caption: string) {
	const deck = new PptxGenJS();

	deck.layout = 'LAYOUT_WIDE';
	deck.author = 'Pico';
	deck.company = 'Pico';
	deck.title = slides[0].title;

	const width = 13 + 1 / 3;
	const x = 0.8;
	const w = width - 2 * x;
	const text: PptxGenJS.TextPropsOptions = {
		fit: 'shrink',
		fontFace: 'Arial',
		margin: 0,
		paraSpaceAfter: 0,
		valign: 'middle',
		w,
		x
	};

	for (const [index, page] of slides.entries()) {
		const slide = deck.addSlide();

		slide.background = { color: '222328' };
		slide.addText(caption, {
			...text,
			color: 'D2D3D6',
			fontSize: 15,
			h: 0.4,
			objectName: 'Source',
			w: w - 2,
			y: 0.5
		});
		slide.addText([index + 1, slides.length].map((n) => String(n).padStart(2, '0')).join(' / '), {
			...text,
			align: 'right',
			color: 'C9FF00',
			fontSize: 15,
			h: 0.4,
			objectName: 'Slide number',
			w: 2,
			x: width - x - 2,
			y: 0.5
		});

		// Allocate more vertical space to wrapped points. The preview and
		// download use the same ordered fields, including all source citations.
		const longest = Math.max(...page.points.map((point) => point.length));
		const dense = longest > 120 || page.points.length > 3;
		const titleHeight = page.title.length > 40 ? 1.55 : 1;
		const rowHeight = Math.min(
			longest > 84 ? 1.36 : 1.08,
			(5.45 - titleHeight) / page.points.length
		);

		let y = 1.08 + (5.75 - titleHeight - rowHeight * page.points.length) / 2;

		slide.addText(page.title, {
			...text,
			bold: true,
			color: 'FFFFFF',
			fontSize: page.title.length > 65 ? 32 : 40,
			h: titleHeight,
			objectName: 'Title',
			y
		});
		y += titleHeight + 0.22;

		for (const [i, point] of page.points.entries()) {
			slide.addShape(deck.ShapeType.line, {
				h: 0,
				line: { color: '53545A', width: 0.75 },
				w,
				x,
				y
			});
			slide.addText(point, {
				...text,
				color: i === 0 ? 'C9FF00' : 'FFFFFF',
				fontSize: dense ? 16 : 20,
				h: rowHeight - 0.08,
				objectName: 'Point ' + (i + 1),
				y: y + 0.04
			});
			y += rowHeight;
		}
	}

	// PptxGenJS 4.0.1 declares one slide master for each slide, but emits
	// only the shared master. Keep the manifest consistent for strict readers.
	const file = await JSZip.loadAsync(await deck.write({ outputType: 'arraybuffer' }));
	const manifest = file.file('[Content_Types].xml');

	if (!manifest) throw new Error('Missing presentation manifest');

	const xml = new DOMParser().parseFromString(await manifest.async('string'), 'application/xml');

	if (xml.querySelector('parsererror')) throw new Error('Invalid presentation manifest');

	for (const override of xml.querySelectorAll('Override')) {
		const part = override.getAttribute('PartName');

		if (part?.startsWith('/ppt/slideMasters/') && !file.file(part.slice(1))) override.remove();
	}
	file.file(manifest.name, new XMLSerializer().serializeToString(xml));
	const blob = await file.generateAsync({
		compression: 'DEFLATE',
		mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
		type: 'blob'
	});
	const link = document.createElement('a');

	link.href = URL.createObjectURL(blob);
	link.download = 'Pico presentation.pptx';
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
