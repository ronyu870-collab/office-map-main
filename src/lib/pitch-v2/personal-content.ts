import { pitchDataImage } from './image-source';

// Inspect the validated, expanded document, including undo and outline snapshots.
// A client-provided flag on the transport envelope is never an authority signal.
const sourceKeys = new Set(['pinnedBuildingIds', 'aiEvidence', 'handoff', 'projectId', 'commercialSources',
  'sourceReceipt', 'sourceRecordId', 'retrievedEvidence', 'marketSnapshot', 'knowledgeHighlights', 'handoffFingerprint', 'handoffEvidence',
  'restrictedSource', 'stackingReference', 'catalogGenerated', 'sourceProject', 'sourceReference', 'buildingId', 'sourceBuildingId', 'teamSlideId', 'teamReference', 'handoffSummary']);
export function hasSource(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) =>
    (sourceKeys.has(key) && (Array.isArray(child) ? child.length > 0 : Boolean(child))) || hasSource(child));
}

const builtInImage = /^\/?(?:pitch-studio\/(?:theme-photography\/)?|brand\/colliers\/)[a-z\d_-]+\.(?:webp|png|jpeg|jpg)$/i;

// Validate the expanded document, including copied slides, undo and media fallbacks.
export function hasNonPersonalContent(value: unknown, depth = 0): boolean {
  if (depth > 60) return true;
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) => {
    if ((sourceKeys.has(key) || key === 'candidates') && (Array.isArray(child) ? child.length : child)) return true;
    if ((key === 'src' || key === 'fallbackSrc') && typeof child === 'string'
      && !builtInImage.test(child) && !pitchDataImage.test(child)) return true;
    return hasNonPersonalContent(child, depth + 1);
  });
}
