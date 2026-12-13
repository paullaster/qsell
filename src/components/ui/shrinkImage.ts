import { fitWithin, worthShrinking } from '@/lib/image-fit';

/**
 * Shrinks a photograph on the phone before it is sent, so a delivery note taken in a yard with weak signal goes up in seconds.
 * The server still checks whatever arrives. Anything that cannot be shrunk, or does not get smaller, is sent as it was.
 */
export async function shrinkImage(file: File, max = 1600, quality = 0.8): Promise<File> {
  if (!worthShrinking(file.type, file.size)) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const size = fitWithin(bitmap.width, bitmap.height, max);
    if (size.width === 0) return file;
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (context === null) return file;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob === null || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}
