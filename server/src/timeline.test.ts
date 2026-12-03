import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTimelineStages } from './timeline';

test('maps every listed offer status to its current stage and marks earlier stages done', () => {
  const cases = [
    ['draft', 'Draft'],
    ['pending_approval', 'Approval'],
    ['changes_requested', 'Approval'],
    ['approved', 'Approved'],
    ['released', 'Released'],
    ['corrections_requested', 'Candidate response'],
    ['conditionally_accepted', 'Candidate response'],
    ['accepted', 'Accepted'],
    ['declined', 'Declined'],
  ] as const;

  for (const [status, currentName] of cases) {
    const stages = buildTimelineStages(status);
    const currentIndex = stages.findIndex((stage) => stage.name === currentName);
    assert.notEqual(currentIndex, -1, `${status} has a current stage`);
    assert.equal(stages[currentIndex].state, 'current', `${status} current stage`);
    assert.ok(stages.slice(0, currentIndex).every((stage) => stage.state === 'done'), `${status} earlier stages`);
    assert.ok(stages.slice(currentIndex + 1).every((stage) => stage.state === 'upcoming'), `${status} later stages`);
  }
});

test('declined replaces Accepted as the final stage', () => {
  const stages = buildTimelineStages('declined');
  assert.equal(stages.at(-1)?.name, 'Declined');
  assert.equal(stages.some((stage) => stage.name === 'Accepted'), false);
});
