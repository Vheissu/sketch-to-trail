// The trails that ship with the demo: the manifest, the photos and the
// courses drawn from them have to agree, or the overlay will not line up.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normaliseCourse, validateCourse, applyOperations, diffCourses } from '../shared/course.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicPath = (url) => path.join(root, 'public', url.replace(/^\//, ''));

/** Width and height from a JPEG's frame header. */
function jpegSize(buf) {
  let i = 2;
  while (i < buf.length - 9) {
    if (buf[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = buf[i + 1];
    const length = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + length;
  }
  throw new Error('no frame header');
}

const manifest = JSON.parse(await fs.readFile(path.join(root, 'public/maps/index.json'), 'utf8'));
const maps = manifest.maps;

test('the shelf lists several trails and one of them is the sample', () => {
  assert.ok(maps.length >= 3, `only ${maps.length} maps`);
  assert.equal(new Set(maps.map((m) => m.slug)).size, maps.length);
  assert.equal(maps.filter((m) => m.featured).length, 1);
  for (const map of maps) {
    assert.ok(map.title && map.blurb, `${map.slug} needs a title and a blurb`);
  }
});

for (const map of maps) {
  test(`${map.slug}: the photo, the thumbnail and the course agree`, async () => {
    const [photo, thumb, raw] = await Promise.all([
      fs.readFile(publicPath(map.image)),
      fs.readFile(publicPath(map.thumb)),
      fs.readFile(publicPath(map.course), 'utf8'),
    ]);
    const size = jpegSize(photo);
    const thumbSize = jpegSize(thumb);
    assert.ok(thumbSize.width < size.width, 'the thumbnail should be smaller than the photo');
    const json = JSON.parse(raw);
    const { course, errors } = normaliseCourse(json, { aspect: size.width / size.height, source: 'map' });
    assert.ok(course, errors[0]?.message);
    const check = validateCourse(course);
    assert.ok(check.ok, check.errors.map((e) => e.message).join('; '));
    assert.equal(course.title, map.title);
    assert.equal(course.landmarks.length, map.landmarks);
    assert.ok(Math.abs(course.aspect - size.width / size.height) < 0.01, 'the course aspect must match the photo');
    assert.equal(check.warnings.length, 0, check.warnings.join('; '));
  });
}

test('the sample still takes the scripted edit', () => {
  const map = maps.find((m) => m.featured);
  const json = JSON.parse(readFileSync(publicPath(map.course), 'utf8'));
  const { course } = normaliseCourse(json, { aspect: json.aspect, source: 'map' });
  const jump = course.landmarks.find((l) => l.type === 'jump');
  const creek = course.landmarks.find((l) => l.type === 'creek');
  const hairpins = course.landmarks.filter((l) => l.type === 'hairpin');
  const last = hairpins[hairpins.length - 1];
  const result = applyOperations(course, [
    { op: 'move_landmark', id: jump.id, t: creek.t + 0.06 },
    { op: 'relax_turn', id: last.id, amount: 0.45 },
  ]);
  assert.ok(result.ok, result.error);
  const diff = diffCourses(course, result.course);
  assert.deepEqual(diff.moved.map((m) => m.id).sort(), [jump.id, last.id].sort());
  assert.equal(diff.ranges.length, 1);
});
