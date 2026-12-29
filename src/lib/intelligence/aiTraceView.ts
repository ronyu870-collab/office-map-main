export const reviewStatuses = ['pending', 'kb_added', 'data_fixed', 'closed'] as const;
export const reviewLabels = { pending: '待优化', kb_added: '已补知识库', data_fixed: '已修数据', closed: '已闭环' };
export const errorTags = ['知识库缺漏', '数据口径偏差', '图表/排版异常', '回答跑偏/空话', '生成超时/失败'] as const;
export type ReviewStatus = typeof reviewStatuses[number];
export type Review = {
  id: string; trace_id: string | null; actor_name: string | null; created_at: string;
  question: string | null; answer_summary: string | null; note: string | null; reason_tag: string;
  selected_model: string | null; latency_ms: number | null; review_status: ReviewStatus;
  review_notes: string | null; error_tags: string[]; reviewed_by_name: string | null; reviewed_at: string | null;
};
export type TraceRun = {
  id: string; job_id?: string | null; actor_name: string | null; created_at: string; request_kind: 'qa' | 'ppt_generate' | 'ppt_refine';
  latency_ms: number; status: 'ok' | 'partial' | 'failed'; selected_model: string | null;
  provider: string | null; route_tier: string | null; estimated_usd: number | null;
  slide_count: number; failed_slide_count: number; retry_count: number;
  retry_reasons: { event: 'retry' | 'failed' | 'not_executed'; page_id: string; page_number: number | null; reason: string }[];
};
export type TraceJob = {
  job_id: string; actor_id: string; actor_name: string | null; finished_at: string;
  status: TraceRun['status']; latency_ms: number; slide_count: number;
  successful_pages: number; failed_pages: number; remaining_pages: number; retry_rate: number | null;
};
export type TraceBoard = {
  summary: { total: number; qa_ms: number | null; ppt_ms: number | null; failure_rate: number | null;
    retry_rate: number | null; models: { selected_model: string | null; calls: number }[] };
  langfuse_configured: boolean; jobs: TraceJob[]; job_total: number; runs: TraceRun[]; feedback_total: number; feedback_page?: number; feedback: Review[];
};
