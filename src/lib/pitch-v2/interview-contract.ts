import { z } from 'zod';
import { pitchLanguageSchema } from './locale';
import { pitchScenarioSchema, planRequestSchema } from './outline-types';

const id = z.string().min(1).max(64);
export const MAX_PITCH_INTERVIEW_QUESTIONS = 3;
export const pitchInterviewRoundSchema = z.union([z.literal(1), z.literal(2)]);
export const pitchInterviewAnswerSchema = z.strictObject({
  questionId: id,
  optionIds: z.array(id).max(4).optional(),
  text: z.string().max(1000).optional(),
  recommendations: z.array(z.string().trim().min(1).max(80)).max(3).optional(),
});

export const pitchInterviewQuestionSchema = z.object({
  id,
  prompt: z.string().min(1).max(500),
  options: z.array(z.object({ id, label: z.string().min(1).max(300) })).min(1).max(4),
  dynamic: z.literal(true).optional(),
}).refine(({ options }) => new Set(options.map(option => option.id)).size === options.length);
export const pitchInterviewModelSchema = z.strictObject({
  covered: z.array(z.strictObject({ id, quote: z.string().trim().min(3).max(220) })).max(16).optional(),
  order: z.array(id).max(16).optional(),
  followups: z.array(z.strictObject({
    id, prompt: z.string().trim().min(5).max(160),
    options: z.array(z.string().trim().min(2).max(80)).min(2).max(3),
  })).max(3).optional(),
}).refine(result => Boolean(result.covered?.length || result.order?.length || result.followups?.length));
const notice = z.object({ code: id, message: z.string().min(1).max(1000) });

export const pitchInterviewResponseSchema = z.object({
  status: z.enum(['questions', 'ready']),
  prepared: z.literal(true).optional(),
  round: pitchInterviewRoundSchema,
  questions: z.array(pitchInterviewQuestionSchema).max(MAX_PITCH_INTERVIEW_QUESTIONS),
  notices: z.array(notice),
  planInput: planRequestSchema,
}).refine(({ status, questions }) => (status === 'questions') === (questions.length > 0)
  && new Set(questions.map(question => question.id)).size === questions.length);

export const pitchInterviewProgressSchema = z.object({
  round: pitchInterviewRoundSchema,
  scenario: pitchScenarioSchema.optional(),
  language: pitchLanguageSchema.optional(),
  questions: z.array(pitchInterviewQuestionSchema).max(4),
  firstRoundQuestions: z.array(pitchInterviewQuestionSchema).max(4).optional(),
  reviewingFirstRound: z.literal(true).optional(),
  notices: z.array(notice),
  askedQuestionIds: z.array(id).max(8),
  answers: z.array(pitchInterviewAnswerSchema).max(8),
  prepared: planRequestSchema.optional(),
});

export type PitchInterviewProgress = z.infer<typeof pitchInterviewProgressSchema>;
export type PitchInterviewAnswer = z.infer<typeof pitchInterviewAnswerSchema>;
export type PitchInterviewQuestion = z.infer<typeof pitchInterviewQuestionSchema>;
