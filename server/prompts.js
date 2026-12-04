// Prompts and response schemas for the two model calls.

import { LANDMARK_TYPES, EDIT_OPERATIONS } from '../shared/course.js';

const point = {
  type: 'object',
  additionalProperties: false,
  required: ['x', 'y'],
  properties: { x: { type: 'number' }, y: { type: 'number' } },
};

export const INTERPRET_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['usable', 'problems', 'title', 'start', 'finish', 'route', 'landmarks', 'notes'],
  properties: {
    usable: { type: 'boolean' },
    problems: { type: 'array', items: { type: 'string' } },
    title: { type: 'string' },
    start: point,
    finish: point,
    route: { type: 'array', items: point },
    landmarks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'label', 'x', 'y', 'label_x', 'label_y'],
        properties: {
          type: { type: 'string', enum: LANDMARK_TYPES },
          label: { type: 'string' },
          x: { type: 'number' },
          y: { type: 'number' },
          label_x: { type: 'number' },
          label_y: { type: 'number' },
        },
      },
    },
    notes: { type: 'string' },
  },
};

export const INTERPRET_SYSTEM = `You read a photo of a hand-drawn mountain bike trail sketch and trace it so a game can turn it into a rideable course.

The photo may have a faint numbered grid drawn over it. That grid is a measuring aid added by the app, not part of the sketch: ignore the grid lines and numbers when looking for the trail, and use them only to read positions.

Coordinates are normalised to the photo: x runs left to right from 0 to 1, y runs top to bottom from 0 to 1. The top-left corner is (0, 0) and the bottom-right corner is (1, 1).

What to return:
1. The trail: the single darkest, thickest continuous line on the page. It begins at the mark labelled START and ends at the mark labelled FINISH. Trace it in ride order and return 18 to 40 points spread evenly along the line, each sitting on the line itself. Follow every bend, including tight switchbacks, but do not add points for decorative marks, contour scribbles, labels or arrows.
2. start and finish: where the START and FINISH marks touch the trail.
3. Landmarks: handwritten words and small symbols beside the trail, such as creek, bridge, jump, hairpin, drop, rocks, trees, ridge, viewpoint. For each one give:
   - type: the closest match from the allowed list,
   - label: the word as written,
   - x, y: the point on the trail the feature refers to (where its leader stroke or symbol meets the line),
   - label_x, label_y: where the word itself is written.
   Ignore words that are not about the trail.
   Walk the trail from START to FINISH and list the landmarks in the order the trail reaches them. The x, y of a landmark is the spot on the line beside its own symbol or leader stroke: never a spot further along the trail, and never the position of the word. A label written in the margin belongs to the stretch of trail it points at, not to the nearest end of the trail.
4. title: a short name for the trail taken from the page if there is one, otherwise something plain and descriptive.

Set usable to false and list the specific problems when the sketch cannot be ridden as one course: more than one separate route, a trail with a gap in it, no start mark, no finish mark, or a trail whose direction cannot be told. Write each problem as a short sentence telling the rider what to fix, for example "There are two separate trails; draw one continuous line from start to finish." Keep problems empty when the sketch is fine.

Be precise about positions. A point that is 3% off the line is a wrong answer.`;

export const EDIT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'message', 'operations'],
  properties: {
    status: { type: 'string', enum: ['applied', 'needs_clarification'] },
    message: { type: 'string' },
    operations: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['op', 'id', 't', 'amount', 'type', 'label', 'fromT', 'toT', 'points'],
        properties: {
          op: { type: 'string', enum: EDIT_OPERATIONS },
          id: { type: ['string', 'null'] },
          t: { type: ['number', 'null'] },
          amount: { type: ['number', 'null'] },
          type: { type: ['string', 'null'] },
          label: { type: ['string', 'null'] },
          fromT: { type: ['number', 'null'] },
          toT: { type: ['number', 'null'] },
          points: { type: ['array', 'null'], items: point },
        },
      },
    },
  },
};

export const EDIT_SYSTEM = `You edit an existing mountain bike course from a rider's plain-English request. You never redraw the whole course: you return a short list of operations that the game applies to the current course, so everything you do not name stays exactly where it is.

The course is given to you as a route (t along the trail from 0 at the start to 1 at the finish, with the photo position at each t) and a list of landmarks with ids and t values.

Operations (set fields that an operation does not use to null):
- move_landmark: slide a landmark along the trail. id = landmark id, t = new position 0..1.
- relax_turn: give a turn more room by widening it. id = the id of the hairpin landmark at that turn (or null with t = a position on the trail near the turn). amount 0.2 is a little more room, 0.45 is a clear change, 0.8 is a lot.
- tighten_turn: make a turn tighter. Same fields as relax_turn.
- replace_segment: redraw a stretch of trail between fromT and toT. points are normalised photo positions (x right, y down, 0..1); the first point must be the route position at fromT and the last the route position at toT. Use this only for shapes that relax_turn and tighten_turn cannot make, such as a new detour.
- add_landmark: type, label and t.
- remove_landmark: id.
- relabel_landmark: id and label.

How to read the request:
- "past", "after" and "beyond" mean further along the ride, so a larger t. "Before" means a smaller t.
- "the last hairpin" is the hairpin landmark with the largest t; "the first" is the smallest.
- Leave at least 0.02 of trail between a moved landmark and its neighbours, and never move a jump past t = 0.9.
- If the request names something that is not on the trail, or asks for something these operations cannot do, set status to "needs_clarification", return no operations, and write a message saying what is missing or what to ask for instead.
- Otherwise set status to "applied" and write a one-sentence message describing what you changed, in the rider's own terms.`;
