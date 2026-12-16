export type QuarterlyReportVisibility = 'draft' | 'admin_only' | 'all';

export type QuarterlyReportPublication = {
  id: string;
  quarterKey: string;
  title: string;
  subtitle: string;
  executiveSummary: string;
  commentaryMarkdown: string;
  coverImageUrl: string | null;
  coverKind: 'uploaded' | 'external' | null;
  hasCover: boolean;
  visibility: QuarterlyReportVisibility;
  publishedAt: string | null;
  updatedAt: string;
};

export type QuarterlyReportAdminPayload = {
  publications: QuarterlyReportPublication[];
  availableQuarters: { quarterKey: string; publishedAt: string }[];
  staticEditions: { quarterKey: string; title: string }[];
};

export const reportTextLimits = {
  title: 120,
  subtitle: 180,
  executiveSummary: 1000,
  commentaryMarkdown: 20000,
} as const;
