'use client';

import { useEffect, useState } from 'react';

/** The camera's own barcode reader, where the browser has one. A phone without it types the code instead: nothing depends on a scan. */
interface Detector {
  detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]>;
}
type DetectorClass = new (options?: { formats: string[] }) => Detector;

export const canScan = (): boolean => typeof window !== 'undefined' && 'BarcodeDetector' in window && typeof navigator.mediaDevices.getUserMedia === 'function';

/** Whether this phone can read codes, known only once the page is on the phone: the first draw is the same everywhere, so it never disagrees with the server's. */
export function useCanScan(): boolean {
  const [can, setCan] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setCan(canScan()), 0);
    return () => window.clearTimeout(id);
  }, []);
  return can;
}

/** Opens the back camera. The caller shows it in a video and must stop it (`stopCamera`) when done. */
export async function openCamera(): Promise<MediaStream> {
  return await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
}

export function stopCamera(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

/** Reads codes from a playing video until one is found, then calls `onCode` once. Returns a function that stops reading. */
export function readCodes(video: HTMLVideoElement, onCode: (text: string) => void): () => void {
  const Reader = (window as unknown as { BarcodeDetector: DetectorClass }).BarcodeDetector;
  const detector = new Reader({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8'] });
  let live = true;
  const tick = async () => {
    if (!live) return;
    try {
      const found = await detector.detect(video);
      const first = found[0];
      if (first !== undefined && first.rawValue !== '') {
        live = false;
        onCode(first.rawValue);
        return;
      }
    } catch {
      // A frame that could not be read: the next one is tried.
    }
    window.setTimeout(() => void tick(), 250);
  };
  void tick();
  return () => {
    live = false;
  };
}
