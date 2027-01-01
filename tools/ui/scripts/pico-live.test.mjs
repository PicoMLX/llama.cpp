import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LiveCall, SpeechOnset } from '../src/lib/services/pico-live.ts';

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
	let socket, capture;
	let stops = 0;
	const events = [],
		errors = [],
		playback = [],
		captions = [];
	const track = { enabled: true, stop: () => stops++ };
	globalThis.window = { isSecureContext: true, setTimeout };
	globalThis.location = new URL('https://pico.local:7427/chat');
	Object.defineProperty(globalThis, 'navigator', {
		configurable: true,
		value: {
			mediaDevices: {
				getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] })
			}
		}
	});
	globalThis.AudioContext = class {
		sampleRate = 24000;
		currentTime = 0;
		audioWorklet = { addModule: async () => {} };
		async resume() {}
		async close() {}
		createMediaStreamSource() {
			return { connect() {} };
		}
		createBuffer(_, count) {
			return { getChannelData: () => new Float32Array(count), duration: count / 24000 };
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
	};
	globalThis.AudioWorkletNode = class {
		port = { close() {} };
		constructor() {
			capture = this;
		}
		connect() {}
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
		constructor(url, protocols) {
			assert.equal(url.href, 'wss://pico.local:7427/v1/live/sessions');
			assert.deepEqual(protocols, ['pico-live', 'ticket.nonce']);
			socket = this;
		}
		send(data) {
			events.push(JSON.parse(data));
		}
		receive(type, extra = {}) {
			this.onmessage({ data: JSON.stringify({ type, ...extra }) });
		}
		close() {
			this.readyState = 3;
		}
	};
	const call = new LiveCall(
		() => {},
		(delta) => captions.push(delta),
		(msg) => errors.push(msg)
	);
	await call.start('fake', 'secret');
	socket.onopen();
	assert.equal(events[0].session.model, 'fake');
	socket.receive('session.started');
	const reply = (epoch) =>
		socket.receive('session.output_audio.delta', { pico_epoch: epoch, delta: 'AAAAAA==' });
	reply(0);
	for (let i = 0; i < 8; i++) capture.port.onmessage({ data: speech() });
	assert.equal(events.filter((e) => e.type === 'session.input_audio.append').length, 8);
	assert.equal(events.at(-2).type, 'pico.interrupt');
	reply(0);
	assert.deepEqual(playback, ['start', 'stop']);
	reply(1);
	socket.receive('session.output_transcript.delta', { pico_epoch: 1, delta: 'hi' });
	assert.deepEqual(captions, ['hi']);
	call.mute(true);
	assert.equal(track.enabled, false);
	capture.port.onmessage({ data: speech() });
	assert.ok(Buffer.from(events.at(-1).audio, 'base64').every((s) => s === 0));
	call.stop();
	call.stop();
	assert.equal(events.at(-1).type, 'session.close');
	assert.equal(socket.readyState, 1);
	socket.receive('session.closed');
	assert.equal(socket.readyState, 3);
	assert.deepEqual(playback, ['start', 'stop', 'start', 'stop']);
	assert.equal(stops, 1);
	assert.deepEqual(errors, []);
});
