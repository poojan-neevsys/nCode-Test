// AB#1234 (story: Show a lifecycle tracker on each offer), criteria 2 and 3: the stages of an offer and the state of each.
// Stages in order (assumed, Q-013 open). Declined replaces Accepted as the last stage when the candidate declines.
const STAGE_PATH = ['Draft', 'Approval', 'Approved', 'Released', 'Candidate response'] as const;

// Criterion 2: the stage each offer status belongs to. Accepted is the stage of status accepted only.
const STATUS_STAGE: Readonly<Record<string, string>> = {
  draft: 'Draft',
  pending_approval: 'Approval',
  changes_requested: 'Approval',
  approved: 'Approved',
  released: 'Released',
  corrections_requested: 'Candidate response',
  conditionally_accepted: 'Candidate response',
  accepted: 'Accepted',
  declined: 'Declined',
};

export type StageState = 'done' | 'current' | 'upcoming';

export interface TimelineStage {
  name: string;
  state: StageState;
}

// Criteria 2 and 3: every stage in order with its state. Stages before the current one are done, the current one is
// current and the rest are upcoming. A declined offer ends with Declined, and Accepted is not listed.
export function buildTimelineStages(status: string): TimelineStage[] {
  const names: string[] = [...STAGE_PATH, status === 'declined' ? 'Declined' : 'Accepted'];
  const currentName = STATUS_STAGE[status];
  const currentIndex = currentName === undefined ? -1 : names.indexOf(currentName);
  return names.map((name, index) => {
    if (currentIndex === -1) {
      return { name, state: 'upcoming' };
    }
    if (index < currentIndex) {
      return { name, state: 'done' };
    }
    return { name, state: index === currentIndex ? 'current' : 'upcoming' };
  });
}
