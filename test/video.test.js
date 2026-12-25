import test from 'node:test';
import assert from 'node:assert/strict';
import { hideUserData } from '../src/video.js';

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
