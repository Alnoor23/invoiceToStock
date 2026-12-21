/**
 * Phone cameras make pictures of 4 to 12 MB. The server reads the QR code at 2400 pixels and keeps a 2000 pixel copy,
 * so anything bigger only costs mobile data and time. Larger pictures are shrunk here first, upright and as JPEG.
 * If the browser cannot do it (or the picture is already small), the original goes as it is.
 */
const MAX_SIDE = 2600;
const LEAVE_ALONE_BELOW = 1_500_000;

export async function prepareUpload(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) return file;
  if (file.size <= LEAVE_ALONE_BELOW && (file.type === 'image/jpeg' || file.type === 'image/png')) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return file;
    // Transparent areas would turn black in a JPEG.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}
