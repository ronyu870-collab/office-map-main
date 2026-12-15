export const PITCH_PDF_JOB_HEADER = 'X-Pitch-Pdf-Job';
export const PITCH_PDF_ATTEMPT_HEADER = 'X-Pitch-Pdf-Attempt';
export const PITCH_PDF_TASK = 'pitch-wysiwyg-pdf';

export type PitchPdfProgress = {
  state: 'queued' | 'rendering' | 'ready' | 'failed';
  completed: number;
  total: number;
};
