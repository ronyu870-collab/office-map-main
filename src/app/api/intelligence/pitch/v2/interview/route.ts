import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { pitchJson, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { runPitchInterview } from '@/src/lib/pitch-v2/interview';
import { pitchInterviewResponseSchema } from '@/src/lib/pitch-v2/interview-contract';
import { readPitchInterviewRequest } from '@/src/lib/pitch-v2/interview-upload';

export const runtime = 'nodejs';
export const maxDuration = 120;

export const POST = withAuditOutcome('intelligence/pitch/v2/interview', withPitchRequest(async context => {
  const request = await readPitchInterviewRequest(context.request);
  if (!request.input) return request.status === 413
    ? pitchJson({ error: '本次上传超过容量。请拆分附件或粘贴关键内容。' }, 413)
    : pitchJson({ error: '请检查演示需求与附件格式。' }, 400);
  const result = await runPitchInterview(request.input, {
    ports: context.ports,
    write: pitchWriting(context),
    signal: context.request.signal,
    notices: request.notices,
    materials: request.materials,
  });
  pitchInterviewResponseSchema.parse(result);
  return pitchJson(result);
}));
