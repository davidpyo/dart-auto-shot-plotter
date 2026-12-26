import test from 'node:test';
import assert from 'node:assert/strict';
import { captureRate, hideUserData, Video } from '../src/video.js';

const box = (type, ...content) => {
  const body = Buffer.concat(content), head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
const bytes = async (blob) => Buffer.from(await blob.arrayBuffer());

test('private camera notes are hidden from the parser, and nothing else changes', async () => {
  const file = (name) => Buffer.concat([box('ftyp', Buffer.from('isom')), box('mdat', Buffer.from('udta stays here')),
    box('moov', box('mvhd', Buffer.alloc(4)), box(name, Buffer.from('GoPro')), box('trak', box('tkhd'), box(name)))]);
  assert.deepEqual(await bytes(await hideUserData(new Blob([file('udta')]))), file('free'));
});

test('files without notes, or cut short, are passed on as they are', async () => {
  for (const data of [box('moov', box('trak')), Buffer.from([0, 0, 1, 0, 109, 111, 111, 118, 0]), Buffer.alloc(0)]) {
    const blob = new Blob([data]);
    assert.equal(await hideUserData(blob), blob);
  }
});

test('decoding goes on from a frame that could not be drawn, without repeating the earlier ones', async () => {
  const configs = [];
  globalThis.EncodedVideoChunk = class { constructor(o) { Object.assign(this, o); } };
  globalThis.VideoDecoder = class extends EventTarget {
    static async isConfigSupported() { return { supported: true }; }
    constructor(callbacks) { super(); this.output = callbacks.output; this.decodeQueueSize = 0; this.state = 'configured'; }
    configure(config) { configs.push(config.hardwareAcceleration); }
    decode(chunk) { this.output({ timestamp: chunk.timestamp, close() {} }); }
    async flush() {}
    close() { this.state = 'closed'; }
  };
  const samples = Array.from({ length: 10 }, (_, i) => ({ cts: i, sync: i % 4 === 0, offset: i, size: 1, scale: 10 }));
  const video = new Video(new Blob([new Uint8Array(10)]), { codedWidth: 4, codedHeight: 4 }, samples, 0);
  const seen = [];
  const broken = new Set([3, 5, 6, 8]);
  await video.decode(2, 8, (frame, i) => {
    if (broken.delete(i)) throw new Error('broken');
    seen.push(i);
  });
  assert.deepEqual(seen, [2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(configs, [undefined, ...Array(4).fill('prefer-software')]);
  await assert.rejects(video.decode(0, 3, () => { throw new Error('always'); }), /always/);
});

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const float = (v) => { const b = Buffer.alloc(4); b.writeFloatBE(v); return b; };
const name = (text) => Buffer.concat([u32(8 + text.length), Buffer.from('mdta' + text)]);
const entry = (number, type, value) => {
  const data = box('data', u32(type), u32(0), value), head = Buffer.concat([u32(8 + data.length), u32(number)]);
  return Buffer.concat([head, data]);
};

test('the rate of the camera is read from an Android header, in both forms of the meta box', async () => {
  const keys = box('keys', u32(0), u32(2), name('com.android.version'), name('com.android.capture.fps'));
  const list = box('ilst', entry(1, 1, Buffer.from('17')), entry(2, 23, float(240)));
  for (const start of [Buffer.alloc(0), u32(0)]) {
    const file = Buffer.concat([box('mdat', Buffer.alloc(50)), box('moov', box('mvhd', Buffer.alloc(4)), box('meta', start, keys, list))]);
    assert.equal(await captureRate(new Blob([file])), 240);
  }
  assert.equal(await captureRate(new Blob([box('moov', box('trak'))])), 0);
  assert.equal(await captureRate(new Blob([box('moov', box('meta', keys, box('ilst', entry(1, 1, Buffer.from('17')))))])), 0);
});

test('slow motion gets its real times, and other clips keep theirs', () => {
  const samples = () => Array.from({ length: 301 }, (_, i) => ({ cts: i, sync: true, offset: i, size: 1, scale: 30 }));
  const open = (rate) => {
    const video = new Video(null, { codedWidth: 4, codedHeight: 4 }, samples(), 0);
    video.correctSlowMotion(rate);
    return video;
  };
  const slow = open(240);
  assert.equal(slow.fps, 240);
  assert.equal(slow.savedFps, 30);
  assert.ok(Math.abs(slow.times[240] - 1) < 1e-9 && Math.abs(slow.duration - 301 / 240) < 1e-9);
  assert.equal(slow.frameAt(1), 240);
  for (const rate of [0, 30, 31]) assert.equal(open(rate).times[30], 1);
});
