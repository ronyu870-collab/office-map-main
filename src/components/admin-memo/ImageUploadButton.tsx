'use client';

import { useRef } from 'react';
import { Image as ImageIcon, Loader2 } from 'lucide-react';
import { Button } from '@/src/components/ui';

interface ImageUploadButtonProps {
  onPick: (file: File) => void;
  busy: boolean;
}

export function ImageUploadButton({ onPick, busy }: ImageUploadButtonProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  return <>
    <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()} disabled={busy} title="插入图片">
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImageIcon aria-hidden="true" className="h-3.5 w-3.5" />}
      {busy ? '正在上传' : '图片'}
    </Button>
    <input ref={fileRef} type="file" accept="image/*" className="hidden" aria-label="选择备忘录图片"
      onChange={event => {
        const image = event.target.files?.[0];
        if (image) onPick(image);
        event.target.value = '';
      }} />
  </>;
}
