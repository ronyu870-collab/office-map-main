import { z } from 'zod';
import { isRoadmapProject, planFields, planRoadmapProject } from './dev-plans/model';
import type { ProjectId, ProjectRoadmapPayload, RoadmapPlanCounts, RoadmapProject, RoadmapOverride } from '@/src/types/projectRoadmap';

const projectId = z.custom<ProjectId>(id => typeof id === 'string' && isRoadmapProject(id));
const fields = {
  project_id: projectId,
  status: z.string().trim().min(1).max(60),
  progress: z.number().int().min(0).max(100),
  focus: z.string().trim().max(600).nullable(),
};
export const roadmapOverrideInput = z.strictObject({ ...fields, expected_revision: z.uuid().nullable() });
export const roadmapOverride = z.object({ ...fields, revision: z.uuid() });
const count = z.number().int().nonnegative();
export const roadmapRead = z.object({
  overrides: z.array(roadmapOverride),
  counts: z.array(z.object({
    roadmap_project_id: projectId.nullable(),
    module: planFields.shape.module,
    ready: count,
    in_progress: count,
    done: count,
  })),
});

export function applyRoadmapOverride(project: RoadmapProject, override: RoadmapOverride): RoadmapProject {
  return {
    ...project, status: override.status, progress: override.progress,
    phaseFocus: override.focus ?? undefined, overrideRevision: override.revision,
  };
}

export function projectRoadmapWithActivity(data: ProjectRoadmapPayload, activity: z.output<typeof roadmapRead>): ProjectRoadmapPayload {
  const projects = { ...data.projects };
  for (const override of activity.overrides) projects[override.project_id] = applyRoadmapOverride(projects[override.project_id], override);
  const planCounts: Partial<Record<ProjectId, RoadmapPlanCounts>> = {};
  for (const group of activity.counts) {
    const project = planRoadmapProject(group);
    if (!project) continue;
    const current = planCounts[project] ?? { readyCount: 0, inProgressCount: 0, doneCount: 0 };
    planCounts[project] = {
      readyCount: current.readyCount + group.ready,
      inProgressCount: current.inProgressCount + group.in_progress,
      doneCount: current.doneCount + group.done,
    };
  }
  return { ...data, projects, planCounts };
}
