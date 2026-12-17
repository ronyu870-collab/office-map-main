import * as React from 'react';
import type { ColDef } from 'ag-grid-community';
import { SubmissionGrid, DateRenderer } from '../SubmissionGrid';
import type { DictBundle } from '../types';
import { EditLink } from './ReviewWorkspace';
import { snapshotLabel, type MetricRow, type SupplySubmission } from './model';

type RecordRow = MetricRow | SupplySubmission;
function identities(row: RecordRow | undefined, dicts: DictBundle) {
  if (!row) return { responsible: '—', operator: '—', source: '—' };
  const admin = row.submission_source === 'admin_override';
  return {
    responsible:row.owner_user_name || dicts.user_roles?.[row.owner_user_id ?? ''] ||
      (admin ? '未分配' : dicts.user_roles?.[row.user_id ?? ''] || row.user_name || '—'),
    operator:row.actual_operator_name || dicts.user_roles?.[row.actual_operator_id ?? ''] || row.user_name || '—',
    source:admin ? '管理员修改' : '本人填报',
  };
}

export function attributionColumns(dicts:DictBundle): ColDef[] {
  return [
    {headerName:'归属负责人',field:'owner_user_name',width:104,valueFormatter:({data})=>identities(data,dicts).responsible},
    {headerName:'实际修改人',field:'actual_operator_name',width:104,valueFormatter:({data})=>identities(data,dicts).operator},
    {headerName:'提交时间',field:'created_at',width:150,cellRenderer:DateRenderer},
    {headerName:'提交来源',field:'submission_source',width:92,valueFormatter:({data})=>identities(data,dicts).source},
  ];
}

const query = '(max-width: 639px)';
function subscribe(notify:()=>void) {
  const media = window.matchMedia?.(query);
  media?.addEventListener?.('change',notify);
  return ()=>media?.removeEventListener?.('change',notify);
}
const mobile = ()=>window.matchMedia?.(query).matches ?? false;
export function SubmissionRecords({dicts,latestIds,onRestore,...props}: {
  dicts: DictBundle;
  columns: ColDef[];
  data: RecordRow[];
  loading?: boolean;
  emptyMessage: string;
  latestIds?: ReadonlySet<string>;
  onRestore?: (row: RecordRow) => void;
}) {
  const compact = React.useSyncExternalStore(subscribe,mobile,()=>false);
  if (!compact || props.loading || !props.data.length) return <SubmissionGrid {...props}/>;
  return <ul className="h-full divide-y divide-slate-200 overflow-y-auto px-3 text-sm leading-6 text-slate-800">
    {props.data.map(row=>{
      const id = 'building_id' in row ? row.building_id : row.future_supply_id;
      const names = 'building_id' in row ? dicts.buildings : dicts.future_supplies;
      const {responsible,operator,source} = identities(row,dicts);
      const isLatest = latestIds?.has(String(row.id)) ?? false;
      return <li key={row.id} className="break-words py-2">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <strong className="font-semibold">{names?.[id] || '未命名项目'}</strong>
            {isLatest ? (
              <span className="rounded bg-emerald-50 px-1.5 py-0 text-xs font-medium text-emerald-700">当前生效</span>
            ) : null}
          </div>
          <div className="flex items-center gap-3">
            {onRestore && !isLatest ? (
              <button
                type="button"
                aria-label="恢复此历史版本"
                onClick={() => onRestore(row)}
                className="text-xs font-medium text-[#003e7e] hover:underline"
              >
                恢复此版
              </button>
            ) : null}
            <EditLink id={id} period={{year:row.record_year,quarter:row.record_quarter}}/>
          </div>
        </div>
        <p>负责人 {responsible} · {source} {operator}</p>
        <p>提交时间 {snapshotLabel(row.created_at)}</p>
        <details>
          <summary className="min-h-11 cursor-pointer py-2.5 font-medium text-[#003e7e]">填报明细</summary>
          <dl className="grid grid-cols-[auto_1fr] gap-x-5">{[
            ['总面积（㎡）',row.total_area],['报价',row.asking_rent],['物业费',row.management_fee],
            ['表面租金',row.face_rent],['免租期（月）',row.rent_free_period],['净有效租金',row.net_effective_rent],
            ['空置面积（㎡）',row.vacant_area],['空置率（%）',row.vacancy_rate],['业主',row.owner],
            ['物业公司',row.property_management],['备注',row.notes],
          ].map(([label,value])=><React.Fragment key={label}><dt>{label}</dt><dd>{value??'—'}</dd></React.Fragment>)}</dl>
        </details>
      </li>;
    })}
  </ul>;
}
