import { bilingualPitchPair, keepPitchAmountsTogether, pitchProtectedRanges } from '@/src/lib/pitch-v2/text-layout';
import { visiblePitchCopy } from '@/src/lib/pitch-v2/document-copy';
import { useEffect, useRef, useState } from 'react';
import { CanvasBlockTrigger, useCanvasTouchSelection } from './CanvasIntelligence';
import {
  editPlainPitchText, emphasizePitchSelection, pitchTextRuns, plainPitchText,
  replacePitchSelection, simplifyPitchSelection, slicePitchRuns, type PitchTextRun,
} from '@/src/lib/pitch-v2/emphasis';
import styles from './pitch-v2.module.css';

function selectedTop(mirror: HTMLElement, start: number, end: number) {
  const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let offset = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (!started && start < offset + length) {
      range.setStart(node, start - offset);
      started = true;
    }
    if (started && end <= offset + length) {
      range.setEnd(node, end - offset);
      return range.getClientRects?.()[0];
    }
    offset += length;
  }
}

export function InlineText({ label, value: source = '', placeholder, onChange, inputRef, hideEmpty, actionPath }: {
  label: string;
  value?: string;
  placeholder?: string;
  onChange: (value: string) => void;
  hideEmpty?: boolean;
  actionPath?: string;
  inputRef?: (element: HTMLTextAreaElement | null) => void;
}) {
  const value = hideEmpty ? visiblePitchCopy(source) ?? '' : source;
  const empty = hideEmpty && !value;
  const hint = placeholder ?? (empty ? label : undefined);
  const input = useRef<HTMLTextAreaElement>(null);
  const manualTouchEdit = useRef(false);
  const selectOnTouch = useCanvasTouchSelection();
  const mirror = useRef<HTMLSpanElement>(null);
  const simplified = useRef<{ start: number; before: PitchTextRun[]; after: string }[]>([]);
  const [selection, setSelection] = useState<{ left: number; top: number; start: number; end: number; text: string }>();
  const runs = pitchTextRuns(value);
  const plain = runs.map(run => run.text).join('');
  const styled = runs.some(run => run.emphasis);
  const protectedRanges = pitchProtectedRanges(plain);
  const pair = bilingualPitchPair(plain);
  function renderTextWithSlots(text: string, keyPrefix: string) {
    const splitPattern = /(【待(?:填|业主核定|团队填报|确认|核验)[:：][^】]+】|\[(?:TBD|Owner input|Team input)[^\]]*\])/g;
    const matchPattern = /^(?:【待(?:填|业主核定|团队填报|确认|核验)[:：][^】]+】|\[(?:TBD|Owner input|Team input)[^\]]*\])$/;
    if (!splitPattern.test(text)) return text;
    splitPattern.lastIndex = 0;
    return text.split(splitPattern).map((part, idx) =>
      matchPattern.test(part)
        ? <mark key={`${keyPrefix}-slot-${idx}`} className={styles.editableSlot}>{part}</mark>
        : part);
  }
  function displayRuns(start: number, end: number) {
    const ranges = protectedRanges.filter(range => range.start >= start && range.end <= end);
    const content = (from: number, to: number) => slicePitchRuns(runs, from, to).map((run, index) =>
      run.emphasis
        ? <strong key={`e-${from}-${index}`} className={styles.textEmphasis}>{renderTextWithSlots(run.text, `e${from}-${index}`)}</strong>
        : <span key={`t-${from}-${index}`}>{renderTextWithSlots(run.text, `t${from}-${index}`)}</span>);
    let cursor = start;
    return [...ranges.flatMap(range => {
      const before = content(cursor, range.start);
      cursor = range.end;
      return [...before, <span key={range.start} style={{ whiteSpace: 'nowrap' }}>{slicePitchRuns(runs, range.start, range.end)
        .map((run, i) => run.emphasis ? <strong key={i} className={styles.textEmphasis}>{keepPitchAmountsTogether(run.text)}</strong> : keepPitchAmountsTogether(run.text))}</span>];
    }), ...content(cursor, end)];
  }
  const active = selection?.text === plain ? selection : undefined;

  useEffect(() => {
    if (!active) return;
    const dismiss = () => setSelection(undefined);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [active]);

  function shiftSimplifications(start: number, end: number, delta: number) {
    simplified.current = simplified.current.flatMap(edit => {
      if (edit.start + edit.after.length <= start) return [edit];
      if (edit.start >= end) return [{ ...edit, start: edit.start + delta }];
      return [];
    });
  }

  function readSelection(field: HTMLTextAreaElement) {
    const start = field.selectionStart;
    const end = field.selectionEnd;
    if (!field.value.slice(start, end).trim()) {
      setSelection(undefined);
      return;
    }
    const rect = (mirror.current && selectedTop(mirror.current, start, end)) || field.getBoundingClientRect();
    setSelection({ start, end, text: field.value, top: Math.max(45, rect.top - 6),
      left: Math.min(window.innerWidth - 86, Math.max(86, (rect.left + rect.right) / 2)) });
  }

  function apply(action: 'emphasize' | 'simplify' | 'restore') {
    if (!active) return;
    const { start, end } = active;
    let next = value;
    let bounds = { start, end };
    if (action === 'simplify') {
      const selected = plain.slice(start, end);
      const shorter = simplifyPitchSelection(selected);
      if (shorter !== selected) {
        const before = slicePitchRuns(runs, start, end);
        shiftSimplifications(start, end, shorter.length - selected.length);
        simplified.current.push({ start, before, after: shorter });
        const marked = editPlainPitchText(replacePitchSelection('', 0, 0, before), shorter);
        next = replacePitchSelection(value, start, end, pitchTextRuns(marked));
        bounds.end = start + shorter.length;
      }
    } else {
      const previous = action === 'restore' ? simplified.current.findLast(edit => start >= edit.start
        && end <= edit.start + edit.after.length && plain.slice(edit.start, edit.start + edit.after.length) === edit.after) : undefined;
      if (previous) {
        next = replacePitchSelection(value, previous.start, previous.start + previous.after.length, previous.before);
        bounds = { start: previous.start, end: previous.start + previous.before.reduce((sum, run) => sum + run.text.length, 0) };
        shiftSimplifications(previous.start, previous.start + previous.after.length, bounds.end - previous.start - previous.after.length);
      } else {
        next = emphasizePitchSelection(value, start, end, action === 'restore');
      }
    }
    if (value !== next) onChange(next);
    const field = input.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    const text = plainPitchText(next);
    setSelection({ ...active, ...bounds, text });
    requestAnimationFrame(() => {
      if (document.activeElement !== field || field.value !== text) return;
      field.setSelectionRange(bounds.start, bounds.end);
      readSelection(field);
    });
  }

  return <span className={styles.inlineText} data-emphasized={styled || undefined} data-amount-copy={protectedRanges.length > 0 || undefined} data-paired={pair ? true : undefined} data-empty-copy={empty || undefined}
    onClick={event => {
      if (!actionPath || manualTouchEdit.current || event.target !== input.current) return;
      selectOnTouch(event, { path: actionPath, label, kind: 'text', edit: () => {
        manualTouchEdit.current = true;
        input.current?.focus({ preventScroll: true });
      } });
    }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSelection(undefined); }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !active) return;
      event.stopPropagation();
      input.current?.setSelectionRange(active.end, active.end);
      input.current?.focus({ preventScroll: true });
      setSelection(undefined);
    }}>
    <span ref={mirror} className={styles.textMeasure} aria-hidden="true">{pair ? <>{displayRuns(0, pair.primary.length)}<span className={styles.pairSeparator}>{pair.separator}</span><span lang="en" className={styles.pairEnglish}>{displayRuns(pair.primary.length + pair.separator.length, plain.length)}</span></> : runs.length ? displayRuns(0, plain.length) : hint}{'\u200b'}</span>
    <textarea ref={element => { input.current = element; inputRef?.(element); }} rows={1} aria-label={label}
      data-pitch-undo spellCheck={false} placeholder={hint} value={plain}
      onBlur={() => { manualTouchEdit.current = false; }}
      onSelect={event => readSelection(event.currentTarget)}
      onChange={event => {
        setSelection(undefined);
        simplified.current = [];
        onChange(editPlainPitchText(value, event.target.value));
      }} />
    {actionPath && !active && <CanvasBlockTrigger path={actionPath} label={label} />}
    {active && <span role="group" aria-label="文字选区" className={styles.selectionBar}
      style={{ left: active.left, top: active.top }} onPointerDown={event => event.preventDefault()}>
      <button type="button" onClick={() => apply('emphasize')}>强调</button>
      <button type="button" onClick={() => apply('simplify')}>精简</button>
      <button type="button" onClick={() => apply('restore')}>还原</button>
    </span>}
  </span>;
}
