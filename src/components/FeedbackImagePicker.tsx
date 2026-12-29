'use client';

import * as React from 'react';
import { ImagePlus, X } from 'lucide-react';
import { validDraftFileName } from '@/src/lib/drafts/security';

const MAX_IMAGES = 3;

function LocalImagePreview({ file, onRemove, disabled }: { file: File; onRemove: () => void; disabled: boolean }) {
  const preview = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    const image = preview.current;
    if (!image) return;
    const url = URL.createObjectURL(file);
    image.style.backgroundImage = 'url("' + url + '")';
    return () => { image.style.backgroundImage = ''; URL.revokeObjectURL(url); };
  }, [file]);

  return (
    <div className="group relative h-16 w-16 overflow-hidden rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)]">
      <span ref={preview} role="img" aria-label={file.name} className="block h-full w-full bg-cover bg-center" />
      <button
        type="button"
        onClick={onRemove}
        disabled={disabled}
        className="absolute right-1 top-1 flex h-8 w-8 max-sm:min-h-11 max-sm:min-w-11 items-center justify-center rounded-[var(--cd-radius-sm)] bg-black/65 text-white disabled:opacity-40"
        aria-label={`移除 ${file.name}`}
      >
        <X size={11} />
      </button>
    </div>
  );
}

export function ImagePicker({ files, onChange, disabled, compact = false }: { files: File[]; onChange: (files: File[]) => void; disabled: boolean; compact?: boolean }) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [error, setError] = React.useState('');
  const [dragging, setDragging] = React.useState(false);

  const addFiles = React.useCallback((incoming: File[]) => {
    const images = incoming.filter((file) => file.type.startsWith('image/'));
    if (images.length !== incoming.length) {
      setError('仅支持图片文件。');
      return;
    }
    if (images.some(file => !validDraftFileName(file.name) || !file.size)) {
      setError('请检查截图名称和大小。'); return;
    }
    if (images.some((file) => file.size > 8 * 1024 * 1024)) {
      setError('单张图片不能超过 8MB。');
      return;
    }
    if (files.length + images.length > MAX_IMAGES) {
      setError(`最多上传 ${MAX_IMAGES} 张截图。`);
      return;
    }
    setError('');
    onChange([...files, ...images]);
  }, [files, onChange]);

  return (
    <div
      onPaste={(event) => {
        if (disabled) return;
        const pasted = Array.from(event.clipboardData?.files ?? []);
        if (!pasted.length) return;
        event.preventDefault();
        addFiles(pasted);
      }}
    >
      {files.length > 0 ? (
        <div className="mb-2.5 flex flex-wrap gap-2">
          {files.map((file, index) => (
            <LocalImagePreview
              key={`${file.name}-${file.lastModified}-${index}`}
              file={file}
              disabled={disabled}
              onRemove={() => onChange(files.filter((_, itemIndex) => itemIndex !== index))}
            />
          ))}
        </div>
      ) : null}
      <button
        type="button"
        disabled={disabled || files.length >= MAX_IMAGES}
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => { if (!disabled) { event.preventDefault(); setDragging(true); } }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          if (disabled) return;
          event.preventDefault();
          setDragging(false);
          addFiles(Array.from(event.dataTransfer.files));
        }}
        className={`flex w-full items-center justify-center gap-2 rounded-[var(--cd-radius-md)] border border-dashed px-3 text-xs transition-colors disabled:opacity-50 ${compact ? 'min-h-10 py-2' : 'min-h-12 py-2.5'} ${dragging ? 'border-[var(--cd-color-brand)] bg-[var(--cd-color-brand-soft)] text-[var(--cd-color-brand)]' : 'border-[var(--cd-color-border-strong)] bg-[var(--cd-color-surface-alt)] text-[var(--cd-color-text-muted)] hover:border-[var(--cd-color-brand)]/45 hover:text-[var(--cd-color-brand)]'}`}
      >
        <ImagePlus size={15} strokeWidth={1.6} />
        <span>{files.length >= MAX_IMAGES ? '已达到 3 张上限' : compact ? '添加截图' : '粘贴、拖拽或点击添加截图（最多 3 张）'}</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        disabled={disabled}
        onChange={(event) => {
          addFiles(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />
      {error ? <p className="mt-1.5 text-xs text-[var(--cd-color-danger)]">{error}</p> : null}
    </div>
  );
}
