/** The size an image is shrunk to so its longer side is at most `max`, keeping its shape. A smaller image keeps its size. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  if (!(width > 0) || !(height > 0) || !(max > 0)) return { width: 0, height: 0 };
  const longest = Math.max(width, height);
  if (longest <= max) return { width: Math.round(width), height: Math.round(height) };
  const scale = max / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Whether a picture is worth shrinking at all: a photograph from a phone camera is, a small one or a paper (PDF) is not. */
export function worthShrinking(type: string, bytes: number, minBytes = 400_000): boolean {
  return (type === 'image/jpeg' || type === 'image/png' || type === 'image/webp') && bytes > minBytes;
}
