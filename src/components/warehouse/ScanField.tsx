'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Field, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { openCamera, readCodes, stopCamera, useCanScan } from './scan';

/** A code typed or scanned with the camera. Typing always works; the camera button shows only where the phone can read codes. */
export function ScanField({ label, value, onChange, onCode, action = 'Check' }: { label: string; value: string; onChange: (text: string) => void; onCode: (text: string) => void; action?: string }) {
  const uid = useId();
  const [scanning, setScanning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const canScan = useCanScan();
  const latest = useRef({ onChange, onCode });
  useEffect(() => {
    latest.current = { onChange, onCode };
  });

  useEffect(() => {
    if (!scanning || video.current === null) return;
    let stop: (() => void) | null = null;
    let stream: MediaStream | null = null;
    let live = true;
    void openCamera()
      .then(async (s) => {
        if (!live || video.current === null) {
          stopCamera(s);
          return;
        }
        stream = s;
        video.current.srcObject = s;
        await video.current.play().catch(() => undefined);
        stop = readCodes(video.current, (text) => {
          latest.current.onChange(text);
          latest.current.onCode(text);
          setScanning(false);
        });
      })
      .catch(() => {
        setScanning(false);
        setProblem('The camera could not be opened. Type the code instead.');
      });
    return () => {
      live = false;
      stop?.();
      if (stream !== null) stopCamera(stream);
    };
  }, [scanning]);

  return (
    <div className="space-y-2">
      <Field id={`${uid}-code`} label={label}>
        <div className="flex gap-2">
          <input id={`${uid}-code`} value={value} onChange={(e) => { onChange(e.target.value); setProblem(null); }} className={`${fieldClass} font-mono text-base`} autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onCode(value); } }} />
          <button type="button" className={primaryClass} onClick={() => onCode(value)} disabled={value.trim() === ''}>{action}</button>
        </div>
      </Field>
      {canScan ? <button type="button" className={buttonClass} onClick={() => setScanning((s) => !s)}>{scanning ? 'Stop the camera' : 'Scan with the camera'}</button> : null}
      {scanning ? <video ref={video} className="aspect-video w-full rounded-lg bg-black" playsInline muted aria-label="Camera" /> : null}
      {problem === null ? null : <p role="alert" className="text-sm text-red-700">{problem}</p>}
    </div>
  );
}
