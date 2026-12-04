import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPath,
  normaliseCourse,
  validateCourse,
  applyOperations,
  diffCourses,
  findSelfCrossings,
} from '../shared/course.js';

const ASPECT = 1.45;
const pt = (x, y) => ({ x: x / ASPECT, y });

function makeCourse(route, landmarks = []) {
  const { course, errors } = normaliseCourse({ route, landmarks }, { aspect: ASPECT, source: 'fixture' });
  assert.deepEqual(errors, []);
  return course;
}

// A trail with a real switchback: up the left leg, round, back down the right.
function hairpinCourse() {
  const route = [
    pt(0.1, 0.85),
    pt(0.1, 0.6),
    pt(0.1, 0.35),
    pt(0.13, 0.27),
    pt(0.2, 0.25),
    pt(0.27, 0.27),
    pt(0.3, 0.35),
    pt(0.3, 0.6),
    pt(0.3, 0.85),
    pt(0.5, 0.9),
    pt(0.8, 0.8),
  ];
  return makeCourse(route, [{ type: 'hairpin', label: 'hairpin', x: 0.2 / ASPECT, y: 0.25 }]);
}

function cornerCourse() {
  const route = [pt(0.1, 0.8), pt(0.4, 0.8), pt(0.55, 0.78), pt(0.6, 0.7), pt(0.62, 0.55), pt(0.62, 0.3), pt(0.8, 0.2)];
  return makeCourse(route, [{ type: 'hairpin', label: 'corner', x: 0.6 / ASPECT, y: 0.72 }]);
}

test('a traced route becomes a smooth path that starts and ends where it was drawn', () => {
  const course = hairpinCourse();
  const path = buildPath(course);
  assert.ok(path.length > 1.5);
  const first = path.at(0);
  assert.ok(Math.hypot(first.x - 0.1, first.y - 0.85) < 1e-6);
  assert.equal(validateCourse(course).ok, true);
});

test('a route that crosses itself is rejected with an explanation', () => {
  const route = [pt(0.1, 0.2), pt(0.9, 0.8), pt(0.9, 0.2), pt(0.1, 0.8)];
  const { course } = normaliseCourse({ route }, { aspect: ASPECT });
  const check = validateCourse(course);
  assert.equal(check.ok, false);
  assert.equal(check.errors[0].code, 'self_crossing');
});

test('a stub of a route is rejected', () => {
  const { course } = normaliseCourse({ route: [pt(0.1, 0.2), pt(0.2, 0.25)] }, { aspect: ASPECT });
  assert.equal(validateCourse(course).ok, false);
});

test('a route traced backwards is reversed to run start to finish', () => {
  const route = [pt(0.8, 0.2), pt(0.5, 0.5), pt(0.2, 0.8)];
  const { course, warnings } = normaliseCourse({ route, start: { x: 0.2 / ASPECT, y: 0.8 } }, { aspect: ASPECT });
  assert.ok(Math.abs(course.route[0].x - 0.2 / ASPECT) < 1e-3);
  assert.ok(warnings.some((w) => w.includes('reversed')));
});

test('pixel-space coordinates are rescaled', () => {
  const { course, warnings } = normaliseCourse(
    { route: [{ x: 100, y: 900 }, { x: 800, y: 500 }, { x: 950, y: 200 }] },
    { aspect: ASPECT },
  );
  assert.ok(course.route[0].x < 0.2);
  assert.ok(warnings.some((w) => w.includes('pixel')));
});

test('relaxing a switchback widens it and leaves the rest of the trail in place', () => {
  const course = hairpinCourse();
  const before = buildPath(course);
  const result = applyOperations(course, [{ op: 'relax_turn', id: 'L1', amount: 0.45 }]);
  assert.equal(result.ok, true, result.error);
  const after = buildPath(result.course);
  const change = result.changes[0];
  assert.equal(change.kind, 'turn_relaxed');
  assert.ok(change.radiusAfter > change.radiusBefore * 1.08, `${change.radiusBefore} -> ${change.radiusAfter}`);
  assert.equal(findSelfCrossings(after).length, 0);

  // Everything outside the rebuilt stretch must sit exactly where it was.
  const diff = diffCourses(course, result.course);
  // Only the hairpin's own mark moves, because it follows the new apex.
  assert.deepEqual(diff.moved.map((m) => m.id), ['L1']);
  assert.equal(diff.ranges.length, 1);
  const range = diff.ranges[0];
  assert.ok(range.toT - range.fromT < 0.35, 'only the turn itself should change');
  const samples = 200;
  const p = {};
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    if (t >= range.fromT && t <= range.toT) continue;
    after.at(t * after.length, p);
    assert.ok(before.project(p.x, p.y).dist < 0.008, `sample at t=${t} moved`);
  }
});

test('relaxing an open corner also widens it', () => {
  const course = cornerCourse();
  const result = applyOperations(course, [{ op: 'relax_turn', id: 'L1', amount: 0.45 }]);
  assert.equal(result.ok, true, result.error);
  assert.ok(result.changes[0].radiusAfter > result.changes[0].radiusBefore * 1.08);
});

test('tightening a turn makes it tighter', () => {
  const course = cornerCourse();
  const result = applyOperations(course, [{ op: 'tighten_turn', id: 'L1', amount: 0.4 }]);
  assert.equal(result.ok, true, result.error);
  assert.ok(result.changes[0].radiusAfter < result.changes[0].radiusBefore);
});

test('moving a landmark slides it along the trail and keeps the order honest', () => {
  const course = makeCourse(
    [pt(0.1, 0.85), pt(0.3, 0.8), pt(0.5, 0.6), pt(0.7, 0.4), pt(0.9, 0.2)],
    [
      { type: 'jump', label: 'jump', x: 0.3 / ASPECT, y: 0.8 },
      { type: 'creek', label: 'creek', x: 0.7 / ASPECT, y: 0.4 },
    ],
  );
  const creek = course.landmarks.find((l) => l.type === 'creek');
  const jump = course.landmarks.find((l) => l.type === 'jump');
  const result = applyOperations(course, [{ op: 'move_landmark', id: jump.id, t: creek.t + 0.08 }]);
  assert.equal(result.ok, true, result.error);
  const moved = result.course.landmarks.find((l) => l.id === jump.id);
  assert.ok(moved.t > creek.t);
  const diff = diffCourses(course, result.course);
  assert.equal(diff.moved.length, 1);
  assert.equal(diff.routeChanged, false);
});

test('a failed edit leaves the course untouched', () => {
  const course = hairpinCourse();
  const result = applyOperations(course, [{ op: 'move_landmark', id: 'nope', t: 0.5 }]);
  assert.equal(result.ok, false);
  assert.deepEqual(result.course, course);
});

test('a landmark with nowhere to go is refused', () => {
  const course = makeCourse(
    [pt(0.1, 0.85), pt(0.3, 0.8), pt(0.5, 0.6), pt(0.7, 0.4), pt(0.9, 0.2)],
    [
      { type: 'creek', label: 'creek', x: 0.5 / ASPECT, y: 0.6 },
      { type: 'jump', label: 'jump', x: 0.7 / ASPECT, y: 0.4 },
    ],
  );
  const jump = course.landmarks.find((l) => l.type === 'jump');
  const creek = course.landmarks.find((l) => l.type === 'creek');
  const result = applyOperations(course, [{ op: 'move_landmark', id: jump.id, t: creek.t }]);
  assert.equal(result.ok, false);
  assert.match(result.error, /no room|already/i);
});

test('a jump cannot be moved into the finish', () => {
  const course = makeCourse(
    [pt(0.1, 0.85), pt(0.3, 0.8), pt(0.5, 0.6), pt(0.7, 0.4), pt(0.9, 0.2)],
    [{ type: 'jump', label: 'jump', x: 0.3 / ASPECT, y: 0.8 }],
  );
  const result = applyOperations(course, [{ op: 'move_landmark', id: 'L1', t: 0.97 }]);
  assert.equal(result.ok, false);
  assert.match(result.error, /land the jump/);
});
test('a landmark that is really the finish mark is dropped', () => {
  const { course, warnings } = normaliseCourse({
    aspect: 1.45,
    route: [{ x: 0.1, y: 0.5 }, { x: 0.5, y: 0.4 }, { x: 0.9, y: 0.5 }],
    landmarks: [
      { type: 'jump', label: 'jump', t: 0.3 },
      { type: 'viewpoint', label: 'FINISH', t: 0.9 },
    ],
  });
  assert.equal(course.landmarks.length, 1);
  assert.equal(course.landmarks[0].type, 'jump');
  assert.ok(warnings.some((w) => /marks the route/.test(w)));
});

test('a mark anchored to the finish while its word sits mid-trail is moved', () => {
  // The word is written beside the middle of the trail, but the mark came
  // back on the finish. It belongs where the word points.
  const { course, warnings } = normaliseCourse({
    aspect: 1.45,
    route: [
      { x: 0.1, y: 0.5 },
      { x: 0.3, y: 0.2 },
      { x: 0.6, y: 0.2 },
      { x: 0.9, y: 0.5 },
      { x: 0.6, y: 0.8 },
      { x: 0.3, y: 0.8 },
      { x: 0.2, y: 0.6 },
    ],
    landmarks: [{ type: 'tree', label: 'trees', x: 0.2, y: 0.6, lx: 0.62, ly: 0.22 }],
  });
  const tree = course.landmarks[0];
  assert.ok(tree.t > 0.15 && tree.t < 0.6, `tree at ${tree.t}`);
  assert.ok(warnings.some((w) => /points at/.test(w)));
});
