export type BrochureRevision = {
  id: string;
  master_version: string;
  property_management: string | null;
};

export type MasterSource = {
  owner?: string | null;
  property_management?: string | null;
  master_version?: string;
  brochures?: BrochureRevision[];
};

type Field = 'owner' | 'property_management';
type Changes = Partial<Record<Field, string | null>>;
type Expected = Pick<MasterSource, Field | 'master_version'> & { latest_brochure?: BrochureRevision | null };

export const stockMasterColumns = 'master_version,brochures:building_brochure_data(id,master_version,property_management)';

// Input is the set of fields changed against the editor or import baseline.
// An explicit blank clears the quarterly field only. Never send project defaults
// or values inherited from a restored quarterly submission back to the master.
function quarterlyMasterPatch(project: MasterSource, future: boolean, changes: Changes): Changes & {
  master_expected?: Expected | null; labels?: string[];
} {
  const owner = changes.owner?.trim();
  const pm = changes.property_management?.trim();
  if (!Object.keys(changes).length) return {};
  if (!owner && !pm) return { ...changes, master_expected: null };
  const expected: Expected = {
    master_version: project.master_version,
    owner: project.owner ?? null, property_management: project.property_management ?? null,
  };
  const labels: string[] = [];
  if (owner && owner !== project.owner?.trim()) labels.push(`主档业主 ${project.owner || '空'} → ${owner}`);
  if (pm && pm !== project.property_management?.replace(/^ +| +$/g, '')) {
    labels.push(`主档物业 ${project.property_management || '空'} → ${pm}`);
    if (!future && project.brochures) {
      const brochure = project.brochures[0] ?? null;
      expected.latest_brochure = brochure;
      if (brochure && pm !== brochure.property_management) labels.push(`最新楼书物业 ${brochure.property_management || '空'} → ${pm}`);
    }
  }
  return { ...changes, master_expected: expected, labels };
}

export function masterConfirmation(project: MasterSource, future: boolean, changes: Changes) {
  const { labels = [], ...fields } = quarterlyMasterPatch(project, future, changes);
  return { fields, notice: labels.length ? '同步更新' + labels.join('，') : '' };
}
