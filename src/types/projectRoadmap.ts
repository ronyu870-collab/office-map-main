export type ProjectId =
  | 'building-base'
  | 'lease-base'
  | 'ops-base'
  | 'q4-report'
  | 'annual-report'
  | 'research-center'
  | 'pitch-ppt'
  | 'ai-hub'
  | 'lead-gen'
  | 'client-archive'
  | 'deal-execution'
  | 'external-intel';

export type StepStatus = 'done' | 'current' | 'repair' | 'planned';

type ProjectStep = {
  label: string;
  title: string;
  status: StepStatus;
  detail: string;
  deliverable: string;
  acceptance: string;
};

export type RoadmapProject = {
  title: string;
  tone: 'stable' | 'priority' | 'rework' | 'planned';
  status: string;
  progress: number;
  keywords: readonly string[];
  compactKeywords?: readonly string[];
  summary: string;
  detail: string;
  blocker?: string;
  phaseFocus?: string;
  overrideRevision?: string;
  links: ReadonlyArray<{ label: string; href: string }>;
  outputs: readonly ProjectId[];
  steps: readonly ProjectStep[];
};

export type RoadmapStation = {
  title: string;
  period: string;
  projects: readonly ProjectId[];
};

export type RoadmapPlanCounts = { readyCount: number; inProgressCount: number; doneCount: number };

export type RoadmapOverride = {
  project_id: ProjectId; status: string; progress: number; focus: string | null; revision: string;
};

export type RoadmapOverrideInput = Omit<RoadmapOverride, 'revision'> & { expected_revision: string | null };

export type ProjectRoadmapPayload = {
  stations: readonly RoadmapStation[];
  planCounts?: Partial<Record<ProjectId, RoadmapPlanCounts>>;
  projects: Readonly<Record<ProjectId, RoadmapProject>>;
};
