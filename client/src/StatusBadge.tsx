// AB#1234 (story: Apply the portal look and feel), criterion 4: a status shown as a labelled pill. The colors for each
// status are in styles.css under .status-badge; an unknown value shows its raw text in the draft style.
const STATUS_LABELS: Record<string, { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'draft' },
  pending_approval: { label: 'Pending approval', tone: 'pending_approval' },
  changes_requested: { label: 'Changes requested', tone: 'changes_requested' },
  approved: { label: 'Approved', tone: 'approved' },
  released: { label: 'Released', tone: 'released' },
  corrections_requested: { label: 'Corrections requested', tone: 'corrections_requested' },
  conditionally_accepted: { label: 'Conditionally accepted', tone: 'conditionally_accepted' },
  accepted: { label: 'Accepted', tone: 'accepted' },
  declined: { label: 'Declined', tone: 'declined' },
  current: { label: 'Current', tone: 'current' },
  superseded: { label: 'Superseded', tone: 'superseded' },
};

export interface StatusBadgeProps {
  status: string;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const known = Object.prototype.hasOwnProperty.call(STATUS_LABELS, status) ? STATUS_LABELS[status] : undefined;
  const tone = known ? known.tone : 'draft';
  const label = known ? known.label : status;
  return <span className={`status-badge status-${tone}`}>{label}</span>;
}
