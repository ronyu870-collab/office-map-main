'use client';

import dynamic from 'next/dynamic';
import '@uiw/react-md-editor/markdown-editor.css';

// 动态导入避免 SSR 问题
const MDEditor = dynamic(() => import('@uiw/react-md-editor'), { ssr: false });

interface MarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  onImage?: (file: File) => void;
}

export function MarkdownEditor({ value, onChange, disabled = false, onImage }: MarkdownEditorProps) {
  function receive(event: React.ClipboardEvent | React.DragEvent) {
    if (!onImage || disabled) return;
    const files = 'clipboardData' in event ? event.clipboardData.files : event.dataTransfer.files;
    const images = Array.from(files ?? []).filter(file => file.type.startsWith('image/'));
    if (!images.length) return;
    event.preventDefault();
    images.forEach(onImage);
  }
  return (
    <div
      className="flex h-full flex-col"
      data-color-mode="light"
      onPasteCapture={receive}
      onDropCapture={receive}
      onDragOver={event => { if (onImage && event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
      style={{ opacity: disabled ? 0.6 : 1, pointerEvents: disabled ? 'none' : 'auto' }}
    >
      <MDEditor
        value={value}
        onChange={(val) => onChange(val ?? '')}
        preview="edit"
        height="100%"
        visibleDragbar={false}
        enableScroll
        hideToolbar={false}
        textareaProps={{
          placeholder: '在此输入 Markdown 内容...',
          disabled,
        }}
        style={{ flex: 1 }}
      />
    </div>
  );
}
