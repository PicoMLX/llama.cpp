import { renderHtmlPreview } from './renderers/html';
import { renderJSONRender } from './renderers/json-render';
import { renderOpenUI } from './renderers/openui';
import { renderVegaLite } from './renderers/vega-lite';
import type { PicoCardRegistry } from './types';

export const picoCardRenderers: PicoCardRegistry = {
	'html-preview': renderHtmlPreview,
	'json-render': renderJSONRender,
	openui: renderOpenUI,
	'vega-lite': renderVegaLite
};
