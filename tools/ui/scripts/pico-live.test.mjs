import { LiveCall, SpeechOnset } from '../src/lib/services/pico-live.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const speech = () => new Int16Array(480).fill(1100);

test('interrupt once per sustained onset and allow a second interruption after silence', () => {
	const onset = new SpeechOnset();

	for (let i = 0; i < 7; i++) assert.equal(onset.append(speech()), false);
	assert.equal(onset.append(speech()), true);
	assert.equal(onset.append(speech()), false);
	for (let i = 0; i < 4; i++) onset.append(new Int16Array(480));
	for (let i = 0; i < 7; i++) assert.equal(onset.append(speech()), false);
	assert.equal(onset.append(speech()), true);
});

test('speech starting before playback interrupts once if it continues into the reply', () => {
	const onset = new SpeechOnset();

	for (let i = 0; i < 12; i++) assert.equal(onset.append(speech(), false), false);
	assert.equal(onset.append(speech(), true), true);
	assert.equal(onset.append(speech(), false), false);
	assert.equal(onset.append(speech(), true), false);

	const paused = new SpeechOnset();

	for (let i = 0; i < 8; i++) paused.append(speech(), false);
	for (let i = 0; i < 4; i++) paused.append(new Int16Array(480), false);
	assert.equal(paused.append(speech(), true), false);
});

test('worklet frames uneven audio callbacks without playing mic audio', async () => {
	let processor;

	globalThis.AudioWorkletProcessor = class {};
	globalThis.registerProcessor = (_, Worklet) => (processor = new Worklet());
	await import('../static/pico-live-capture.js');
	const frames = [];

	processor.port = { postMessage: (data) => frames.push(data) };
	for (let i = 0; i < 15; i++) processor.process([[new Float32Array(128).fill(0.5)]]);
	assert.equal(frames.length, 4);
	assert.ok(frames.every((frame) => frame.length === 480 && frame.every((s) => s === 16384)));
	processor.process([[]], [[new Float32Array(480)]]);
	assert.ok(frames[4].every((sample) => sample === 0));
});

test('Web Chat streams during playback, flushes on interruption and releases capture', async () => {
	const devices = {};

	let stops = 0;

	const captions = [],
		errors = [],
		events = [],
		playback = [];
	const track = { enabled: true, stop: () => stops++ };

	globalThis.window = { isSecureContext: true, setTimeout };
	globalThis.location = new URL('https://pico.local:7427/chat');
	Object.defineProperty(globalThis, 'navigator', {
		configurable: true,
		value: {
			mediaDevices: {
				getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] })
			}
		}
	});
	globalThis.AudioContext = class {
		audioWorklet = { addModule: async () => {} };
		currentTime = 0;
		sampleRate = 24000;
		async close() {}
		createBuffer(_, count) {
			return { duration: count / 24000, getChannelData: () => new Float32Array(count) };
		}
		createBufferSource() {
			return {
				connect() {},
				start() {
					playback.push('start');
				},
				stop() {
					playback.push('stop');
				}
			};
		}
		createMediaStreamSource() {
			return { connect() {} };
		}
		async resume() {}
	};
	globalThis.AudioWorkletNode = class {
		port = { close() {} };
		connect() {}
		constructor() {
			devices.capture = this;
		}
		disconnect() {}
	};
	globalThis.fetch = async (path, options) => {
		assert.equal(path, '/v1/live/tickets');
		assert.equal(options.headers.Authorization, 'Bearer secret');

		return { ok: true, text: async () => 'nonce' };
	};
	globalThis.WebSocket = class {
		static OPEN = 1;
		readyState = 1;
		close() {
			this.readyState = 3;
		}
		constructor(url, protocols) {
			assert.equal(url.href, 'wss://pico.local:7427/v1/live/sessions');
			assert.deepEqual(protocols, ['pico-live', 'ticket.nonce']);
			devices.socket = this;
		}
		receive(type, extra = {}) {
			this.onmessage({ data: JSON.stringify({ type, ...extra }) });
		}
		send(data) {
			events.push(JSON.parse(data));
		}
	};
	const call = new LiveCall(
		() => {},
		(delta) => captions.push(delta),
		(msg) => errors.push(msg)
	);

	await call.start('fake', 'secret');
	devices.socket.onopen();
	assert.equal(events[0].session.model, 'fake');
	devices.socket.receive('session.started');
	const reply = (epoch) =>
		devices.socket.receive('session.output_audio.delta', { delta: 'AAAAAA==', pico_epoch: epoch });

	reply(0);
	for (let i = 0; i < 8; i++) devices.capture.port.onmessage({ data: speech() });
	assert.equal(events.filter((e) => e.type === 'session.input_audio.append').length, 8);
	assert.equal(events.at(-2).type, 'pico.interrupt');
	reply(0);
	assert.deepEqual(playback, ['start', 'stop']);
	reply(1);
	devices.socket.receive('session.output_transcript.delta', { delta: 'hi', pico_epoch: 1 });
	assert.deepEqual(captions, ['hi']);
	call.mute(true);
	assert.equal(track.enabled, false);
	devices.capture.port.onmessage({ data: speech() });
	assert.ok(Buffer.from(events.at(-1).audio, 'base64').every((s) => s === 0));
	call.stop();
	call.stop();
	assert.equal(events.at(-1).type, 'session.close');
	assert.equal(devices.socket.readyState, 1);
	devices.socket.receive('session.closed');
	assert.equal(devices.socket.readyState, 3);
	assert.deepEqual(playback, ['start', 'stop', 'start', 'stop']);
	assert.equal(stops, 1);
	assert.deepEqual(errors, []);
});
