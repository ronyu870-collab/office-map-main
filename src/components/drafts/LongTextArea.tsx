'use client';

import { useDeferredValue, useLayoutEffect, useRef, useState, type TextareaHTMLAttributes } from 'react';

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  value: string;
  onValue: (value: string) => void;
};

type Snapshot = { text: string; start: number; end: number };

// Chromium may emit one edit per line for a multi-line insertion. Apply large
// pastes as one replacement, keeping the actual textarea, caret and IME intact.
export function LongTextArea({ value, onValue, ...props }: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  // A long external restoration in the dialog-close commit forces Chrome to
  // lay out thousands of lines while focus is returning. Keep keystrokes,
  // paste and undo synchronous. Defer only the large external replacement.
  const [typed, setTyped] = useState(value);
  const incoming = value.length >= 16384 && typed !== value ? value : null;
  const ready = useDeferredValue(incoming);
  const preparing = incoming !== null && incoming !== ready;
  const change = useRef(onValue);
  useLayoutEffect(() => {
    change.current = text => { setTyped(text); onValue(text); };
  }, [onValue]);
  useLayoutEffect(() => {
    const input = field.current!;
    let edit: { before: Snapshot; after: Snapshot; applied: boolean } | undefined;
    const snapshot = () => ({ text: input.value, start: input.selectionStart, end: input.selectionEnd });
    function replace(event: Event, raw?: string | null) {
      if (!event.cancelable || event.defaultPrevented || input.disabled || input.readOnly || !raw
        || raw.length < 4096 && raw.split('\n', 65).length <= 64) return;
      event.preventDefault();
      const before = snapshot();
      const inserted = raw.replace(/\r\n?/g, '\n');
      const length = before.text.length - (before.end - before.start) + inserted.length;
      if (input.maxLength > 0 && length > input.maxLength) {
        input.setCustomValidity('粘贴后将超过 ' + input.maxLength + ' 字，请缩短后再试。原文已保留。');
        input.reportValidity();
        return;
      }
      input.setCustomValidity('');
      input.setRangeText(inserted, before.start, before.end, 'end');
      const after = snapshot();
      edit = { before, after, applied: true };
      change.current(after.text);
    }
    function paste(event: ClipboardEvent) {
      if (!event.clipboardData?.files.length) replace(event, event.clipboardData?.getData('text/plain'));
    }
    function beforeInput(event: InputEvent) {
      if (event.isComposing) return;
      input.setCustomValidity('');
      if (event.inputType === 'insertText' || event.inputType === 'insertFromPaste') replace(event, event.data);
    }
    // setRangeText is outside the browser's undo history. Keep one reversible
    // paste step, letting normal typing/IME edits use their own native undo.
    function undo(event: KeyboardEvent) {
      if (!edit || event.isComposing || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z'
        || event.altKey || input.disabled || input.readOnly || edit.applied === event.shiftKey) return;
      if (input.value !== (edit.applied ? edit.after : edit.before).text) return;
      event.preventDefault();
      const step = edit.applied ? edit.before : edit.after;
      edit.applied = !edit.applied;
      input.value = step.text;
      input.setSelectionRange(step.start, step.end);
      change.current(step.text);
    }
    input.addEventListener('paste', paste);
    input.addEventListener('beforeinput', beforeInput);
    input.addEventListener('keydown', undo);
    return () => {
      input.removeEventListener('paste', paste);
      input.removeEventListener('beforeinput', beforeInput);
      input.removeEventListener('keydown', undo);
    };
  }, []);
  return <textarea ref={field} spellCheck={false} {...props} value={preparing ? '' : value}
    aria-busy={preparing || undefined} readOnly={preparing || props.readOnly}
    onFocus={event => { if (preparing) setTyped(value); props.onFocus?.(event); }}
    onChange={event => change.current(event.target.value)} />;
}
