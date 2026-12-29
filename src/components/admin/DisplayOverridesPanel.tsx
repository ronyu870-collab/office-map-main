'use client';

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import * as React from 'react';
import { Plus } from 'lucide-react';

import { useAdminDirtyGuard } from './AdminEditProtection';
import { formatBeijingTime } from '@/src/lib/time/beijingTime';
import { businessError, errorField } from '@/src/components/ui/businessError';
import { Button, Dialog, EmptyState, Input, LoadingState } from '@/src/components/ui';
import { DISPLAY_OVERRIDE_LIST_FIELDS } from '@/src/services/displayOverrideFields.mjs';
import { supabase } from '@/src/services/supabaseClient';

interface DisplayOverride {
  id: string;
  building_id: string;
  field_name: string;
  display_label: string;
  display_value: string;
  created_at: string;
  building: ({ name: string } & Original) | null;
  original?: Original | null;
}

async function readOverrides(signal: AbortSignal) {
  const { data, error } = await supabase
    .from('building_display_overrides')
    .select(`${DISPLAY_OVERRIDE_LIST_FIELDS},original:buildings!building_display_overrides_building_id_fkey(submarket,grade)`)
    .order('created_at', { ascending: false })
    .abortSignal(signal)
    .returns<DisplayOverride[]>();
  if (error || !Array.isArray(data)) throw error ?? new Error('规则列表格式异常');
  return data;
}

function buildingName(override: DisplayOverride) {
  return override.building?.name || '未知楼宇';
}

interface Original {
  submarket?: string | null;
  grade?: string | null;
}

interface Building extends Original {
  id: string;
  name: string;
}

const fields = { submarket: '子市场', grade: '楼宇等级' } as const;
const fieldName = (name: string) => fields[name as keyof Original] ?? name;
function originalValue(building: Original | null | undefined, field: string) {
  const value = building?.[field as keyof Original];
  return value === undefined ? '原值不可用' : value || '未填写';
}

function RuleValue({ label, children, accent = false }: {
  label: string; children: React.ReactNode; accent?: boolean;
}) {
  return <td role="cell" className="grid min-w-0 grid-cols-[5rem_minmax(0,1fr)] gap-2 px-4 py-1 md:table-cell md:py-3">
    <span aria-hidden className="text-[var(--cd-color-text-secondary)] md:hidden">{label}</span>
    <span className={`break-words ${accent ? 'font-semibold text-[var(--cd-color-brand)]' : ''}`}>{children}</span>
  </td>;
}

export function DisplayOverridesPanel() {
  const [overrides, setOverrides] = React.useState<DisplayOverride[]>([]);
  const [buildings, setBuildings] = React.useState<Building[]>([]);
  const [listStatus, setListStatus] = React.useState<'loading' | 'ready' | 'error'>('loading');
  const activeList = React.useRef<AbortController | null>(null);
  const [pickerStatus, setPickerStatus] = React.useState<'loading' | 'ready' | 'error'>('loading');
  const [pickerAttempt, retryPicker] = React.useReducer(attempt => attempt + 1, 0);
  const [showModal, setShowModal] = React.useState(false);
  const [editingOverride, setEditingOverride] = React.useState<DisplayOverride | null>(null);

  // 表单状态
  const [selectedBuildingId, setSelectedBuildingId] = React.useState('');
  const [selectedFieldName, setSelectedFieldName] = React.useState('submarket');
  const [displayLabel, setDisplayLabel] = React.useState('');
  const [displayValue, setDisplayValue] = React.useState('');
  const [searchTerm, setSearchTerm] = React.useState('');

  const [deleting, setDeleting] = React.useState<DisplayOverride | null>(null);
  const [busy, setBusy] = React.useState(false);
  const writing = React.useRef(false);
  const [failure, setFailure] = React.useState<{ message: string; field?: string } | null>(null);
  const form = React.useRef<HTMLFieldSetElement>(null);
  const original = editingOverride
    ? editingOverride.original ?? editingOverride.building
    : buildings.find(item => item.id === selectedBuildingId);
  const hasUnsavedChanges = showModal && (
    selectedBuildingId !== (editingOverride?.building_id ?? '') ||
    selectedFieldName !== (editingOverride?.field_name ?? 'submarket') ||
    displayLabel !== (editingOverride?.display_label ?? '') ||
    displayValue !== (editingOverride?.display_value ?? '')
  );

  const [base, setBase] = React.useState<{ label: string; value: string } | null>(null);
  const stale = !!editingOverride && (base?.label !== editingOverride.display_label || base?.value !== editingOverride.display_value);
  const value = { selectedBuildingId, selectedFieldName, displayLabel, displayValue, base };
  const protection = useFormDraft({
    form: formDraft('displayOverride', editingOverride?.id ?? 'new'), enabled: showModal,
    value, dirty: hasUnsavedChanges,
    onRecover: fields => {
      if (editingOverride && (fields.selectedBuildingId !== editingOverride.building_id || fields.selectedFieldName !== editingOverride.field_name)) throw new Error('楼宇不一致');
      setSelectedBuildingId(fields.selectedBuildingId); setSelectedFieldName(fields.selectedFieldName);
      setBase(fields.base ?? null);
      setDisplayLabel(fields.displayLabel); setDisplayValue(fields.displayValue);
    },
  });
  const allowDiscard = useAdminDirtyGuard(hasUnsavedChanges || busy, '覆盖规则尚未保存，放弃修改并离开？', busy);
  const close = async () => {
    if (writing.current || protection.busy || (hasUnsavedChanges && !await allowDiscard())) return;
    try {
      if (hasUnsavedChanges && protection.cloud.identity) await protection.waitLocal();
      setShowModal(false);
    } catch { setFailure({ message: '本机未能保存，请先导出草稿。' }); }
  };
  React.useEffect(() => {
    if (busy || !failure?.field) return;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [busy, failure]);

  const fetchData = React.useCallback(() => {
    activeList.current?.abort();
    const request = new AbortController();
    activeList.current = request;
    return readOverrides(request.signal).then(data => {
      if (request.signal.aborted) return;
      setOverrides(data);
      setListStatus('ready');
    }, () => {
      if (!request.signal.aborted) setListStatus('error');
    });
  }, []);

  React.useEffect(() => {
    void fetchData();
    return () => {
      activeList.current?.abort();
      activeList.current = null;
    };
  }, [fetchData]);

  const refreshList = () => {
    if (!activeList.current) return;
    setListStatus('loading');
    void fetchData();
  };

  React.useEffect(() => {
    if (!showModal || editingOverride) return;
    const request = new AbortController();
    async function loadPicker() {
      try {
        const { data, error } = await supabase
          .from('buildings')
          .select('id, name, submarket, grade')
          .eq('is_active', true)
          .eq('tracking_scope', 'tracked')
          .order('name')
          .abortSignal(request.signal);
        if (request.signal.aborted) return;
        if (error || !Array.isArray(data)) throw error ?? new Error('楼宇列表格式异常');
        setBuildings(data);
        setPickerStatus('ready');
      } catch {
        if (!request.signal.aborted) setPickerStatus('error');
      }
    }
    void loadPicker();
    return () => request.abort();
  }, [showModal, editingOverride, pickerAttempt]);

  // 打开新增模态框
  const handleAdd = () => {
    setEditingOverride(null);
    setBase(null);
    setBuildings([]);
    setPickerStatus('loading');
    setSelectedBuildingId('');
    setSelectedFieldName('submarket');
    setDisplayLabel('');
    setDisplayValue('');
    setFailure(null);
    setShowModal(true);
  };

  // 打开编辑模态框
  const handleEdit = (override: DisplayOverride) => {
    setEditingOverride(override);
    setBase({ label: override.display_label, value: override.display_value });
    setSelectedBuildingId(override.building_id);
    setSelectedFieldName(override.field_name);
    setDisplayLabel(override.display_label);
    setDisplayValue(override.display_value);
    setFailure(null);
    setShowModal(true);
  };

  useDraftEntry('displayOverride', target => {
    if (listStatus !== 'ready' || busy || showModal) return false;
    const [id] = target.parts;
    const row = overrides.find(item => String(item.id) === id);
    if (id === 'new') handleAdd();
    else if (row) handleEdit(row);
    else return false;
    return true;
  });

  async function write(operation: 'save' | 'delete') {
    if (writing.current) return;
    if (operation === 'save') {
      if (stale || !hasUnsavedChanges || protection.offered || protection.busy) return;
      if (!editingOverride && (pickerStatus !== 'ready' || !original)) return;
      if (!displayLabel.trim() || !displayValue.trim()) {
        setFailure(!displayLabel.trim()
          ? { field: 'display_label', message: '请填写显示标签。' }
          : { field: 'display_value', message: '请填写显示值。' });
        return;
      }
    } else if (!deleting) return;
    writing.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const table = supabase.from('building_display_overrides');
      const data = { field_name: selectedFieldName, display_label: displayLabel.trim(), display_value: displayValue.trim() };
      if (deleting) {
        const { error } = await table.delete().eq('id', deleting.id);
        if (error) throw error;
      } else {
        const revision = protection.cloud.identity ? await protection.prepare(value) : null;
        if (editingOverride) {
          const { data: rows, error } = await table.update(data)
            .eq('id', editingOverride.id)
            .eq('building_id', editingOverride.building_id)
            .eq('field_name', editingOverride.field_name)
            .eq('display_label', editingOverride.display_label)
            .eq('display_value', editingOverride.display_value)
            .select('id');
          if (error) throw error;
          if (rows?.length !== 1 || rows[0].id !== editingOverride.id) {
            refreshList();
            setFailure({ message: '原规则已变更或删除，请重新打开并核对。' });
            return;
          }
        } else {
          const { error } = await table.insert({ ...data, building_id: selectedBuildingId });
          if (error) throw error;
        }
        await protection.complete(revision);
      }
      setShowModal(false);
      setDeleting(null);
      refreshList();
    } catch (error) {
      setFailure((error as { code?: string })?.code === '23505'
        ? { message: '该楼宇的此字段已有覆盖规则，请直接编辑原规则。', field: 'field_name' }
        : { message: businessError(error, deleting ? '删除未完成，请重试。' : '保存未完成，请重试。'), field: errorField(error) });
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const term = searchTerm.trim().toLowerCase();
  const filteredOverrides = overrides.filter(row => !term || [
    buildingName(row), row.field_name, fieldName(row.field_name), row.display_label, row.display_value,
    originalValue(row.original ?? row.building, row.field_name),
  ].some(value => value.toLowerCase().includes(term)));

  return (
    <div className="h-full min-h-0 w-full overflow-auto p-3 sm:p-5">
      <div className="mx-auto max-w-6xl">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="min-w-0 basis-72 grow">
            <Input type="text" aria-label="搜索覆盖规则" placeholder="搜索楼宇名称、字段、标签或值"
              value={searchTerm} onChange={e => setSearchTerm(e.target.value)} />
          </div>
          {listStatus === 'ready' && <span role="status" className="text-sm tabular-nums text-[var(--cd-color-text-secondary)]">
            {filteredOverrides.length} 条规则
          </span>}
          <Button onClick={handleAdd} className="ml-auto"><Plus size={15} />新增规则</Button>
        </div>
        {listStatus === 'loading' ? (
          <LoadingState label="正在加载显示覆盖规则" />
        ) : listStatus === 'error' ? (
          <EmptyState title="显示覆盖规则加载失败" action={<Button variant="secondary" onClick={refreshList}>重试列表</Button>} />
        ) : overrides.length > 0 && filteredOverrides.length === 0 ? (
          <EmptyState title="未找到匹配的覆盖规则" action={<Button variant="secondary" onClick={() => setSearchTerm('')}>清除搜索</Button>} />
        ) : filteredOverrides.length === 0 ? (
          <EmptyState title="暂无覆盖规则" action={<Button variant="secondary" onClick={handleAdd}>添加第一条规则</Button>} />
        ) : (
          <div className="md:overflow-x-auto md:rounded-[var(--cd-radius-lg)] md:border md:border-[var(--cd-color-border)]">
            <table role="table" aria-label="显示覆盖规则" className="block w-full text-left text-sm md:table md:min-w-[790px]">
              <thead className="sr-only border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] md:not-sr-only md:table-header-group">
                <tr>{['楼宇名称', '覆盖字段', '原始值', '显示标签', '覆盖值', '创建日期', '操作'].map(label => (
                  <th scope="col" key={label} className="whitespace-nowrap px-4 py-3 font-medium text-[var(--cd-color-text-secondary)] last:text-right">{label}</th>
                ))}</tr>
              </thead>
              <tbody role="rowgroup" className="grid gap-3 md:table-row-group">
                {filteredOverrides.map(row => (
                  <tr role="row" key={row.id}
                    className="block min-w-0 rounded-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] py-2 md:table-row md:border-x-0 md:border-b-0 md:py-0 md:hover:bg-[var(--cd-color-surface-alt)]">
                    <td role="cell" className="block break-words px-4 py-2 font-medium md:table-cell md:py-3">{buildingName(row)}</td>
                    <RuleValue label="覆盖字段">{fieldName(row.field_name)}</RuleValue>
                    <RuleValue label="原始值">{originalValue(row.original ?? row.building, row.field_name)}</RuleValue>
                    <RuleValue label="显示标签">{row.display_label}</RuleValue>
                    <RuleValue label="覆盖值" accent>{row.display_value}</RuleValue>
                    <RuleValue label="创建日期">{formatBeijingTime(row.created_at, { year: 'numeric', month: '2-digit', day: '2-digit' })}</RuleValue>
                    <td role="cell" className="block whitespace-nowrap px-3 pt-2 text-right md:table-cell md:py-2">
                      <Button variant="ghost" size="sm" onClick={() => handleEdit(row)}>编辑</Button>
                      <Button variant="ghost" size="sm" onClick={() => { setFailure(null); setDeleting(row); }} className="text-[var(--cd-color-danger)]">删除</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 模态框 */}
      <Dialog
        open={showModal}
        onOpenChange={open => { if (!open) void close(); }}
        dismissible={!busy}
        title={editingOverride ? '编辑覆盖规则' : '新增覆盖规则'}
        footer={(
          <>
            <Button variant="secondary" disabled={busy} onClick={() => void close()}>取消</Button>
            <Button disabled={busy || stale || protection.offered || protection.busy || !hasUnsavedChanges || (!editingOverride && (pickerStatus !== 'ready' || !selectedBuildingId))}
              onClick={() => void write('save')}>{busy ? '保存中…' : editingOverride ? '保存' : '新增'}</Button>
          </>
        )}
      >
        <fieldset ref={form} disabled={busy} className="min-w-0 space-y-4" onChange={() => setFailure(null)}>
          <FormDraftPanel draft={protection} />
          {stale && editingOverride && <p role="alert">最新显示为“{editingOverride.display_label} · {editingOverride.display_value}”，请核对。
            <Button variant="ghost" onClick={() => setBase({ label: editingOverride.display_label, value: editingOverride.display_value })}>已核对当前规则</Button>
          </p>}
          {/* 楼宇选择 */}
          <div>
            <label className="mb-1 block text-sm font-medium text-zinc-700">
              楼宇 <span className="text-red-500">*</span>
            </label>
            <select
              aria-label="楼宇" aria-invalid={failure?.field === 'building_id'}
              value={selectedBuildingId}
              onChange={(e) => setSelectedBuildingId(e.target.value)}
              disabled={!!editingOverride || pickerStatus !== 'ready'}
              className="min-h-11 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 text-[var(--cd-font-size-md)] text-[var(--cd-color-text-primary)] outline-none focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)] disabled:bg-[var(--cd-color-surface-alt)]"
            >
              {editingOverride ? (
                <option value={editingOverride.building_id}>{buildingName(editingOverride)}</option>
              ) : (
                <>
                  <option value="">请选择楼宇</option>
                  {buildings.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </>
              )}
            </select>
            {!editingOverride && pickerStatus === 'loading' && <p role="status" className="mt-2 text-xs">正在加载可选楼宇</p>}
            {!editingOverride && pickerStatus === 'error' && (
              <div className="mt-2 flex items-center gap-2">
                <span role="alert" className="text-xs">可选楼宇加载失败</span>
                <Button variant="secondary" size="sm" onClick={() => { setPickerStatus('loading'); retryPicker(); }}>重试楼宇</Button>
              </div>
            )}
          </div>

          {/* 字段选择 */}
          <div>
            <label className="mb-1 block text-sm font-medium text-zinc-700">
              覆盖字段 <span className="text-red-500">*</span>
            </label>
            <select
              aria-label="覆盖字段" aria-invalid={failure?.field === 'field_name'}
              value={selectedFieldName}
              onChange={(e) => {
                setSelectedFieldName(e.target.value);
                if (!editingOverride) {
                  setDisplayLabel(e.target.value === 'submarket' ? '行政区' : '市场分类');
                }
              }}
              disabled={!!editingOverride}
              className="min-h-11 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 text-[var(--cd-font-size-md)] text-[var(--cd-color-text-primary)] outline-none focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)] disabled:bg-[var(--cd-color-surface-alt)]"
            >
              <option value="submarket">子市场</option>
              <option value="grade">楼宇等级</option>
            </select>
          </div>

          {selectedBuildingId && <p className="break-words rounded-[var(--cd-radius-md)] bg-[var(--cd-color-surface-alt)] px-3 py-2 text-sm">
            {fieldName(selectedFieldName)}原始值为 <strong>{originalValue(original, selectedFieldName)}</strong>。覆盖仅改变地图显示。
          </p>}
          {/* 显示标签 */}
          <div>
            <label className="mb-1 block text-sm font-medium text-zinc-700">
              显示标签 <span className="text-red-500">*</span>
            </label>
            <Input
              type="text"
              aria-label="显示标签" invalid={failure?.field === 'display_label'}
              value={displayLabel}
              onChange={(e) => setDisplayLabel(e.target.value)}
              placeholder="例如：行政区、市场分类"
            />
          </div>

          {/* 显示值 */}
          <div>
            <label className="mb-1 block text-sm font-medium text-zinc-700">
              显示值 <span className="text-red-500">*</span>
            </label>
            <Input
              type="text"
              aria-label="显示值" invalid={failure?.field === 'display_value'}
              value={displayValue}
              onChange={(e) => setDisplayValue(e.target.value)}
              placeholder="例如：朝阳区-双井、产业园"
            />
          </div>
          {failure && <p role="alert" className="text-sm text-[var(--cd-color-danger)]">{failure.message}</p>}
        </fieldset>
      </Dialog>
      {deleting && <Dialog open title="删除覆盖规则" dismissible={!busy} onOpenChange={open => { if (!open && !writing.current) setDeleting(null); }}
        footer={<>
          <Button variant="secondary" disabled={busy} onClick={() => setDeleting(null)}>取消</Button>
          <Button variant="danger" disabled={busy} onClick={() => void write('delete')}>{busy ? '删除中…' : '确认删除'}</Button>
        </>}>
        <p className="break-words text-sm">删除后，“{buildingName(deleting)}”的{fieldName(deleting.field_name)}将取消“{deleting.display_value}”覆盖，恢复默认显示。</p>
        {failure && <p role="alert" className="mt-3 text-sm text-[var(--cd-color-danger)]">{failure.message}</p>}
      </Dialog>}
    </div>
  );
}
