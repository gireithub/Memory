/**
 * Compresses an uploaded/pasted image to a lightweight data URL (~25-50KB)
 * so all custom peg images stay compact inside the single iCloud sync bundle.
 */
export async function compressImageFile(file: File, maxDimension = 400, quality = 0.78): Promise<string> {
  const bitmap = await loadImageElement(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布上下文');

  ctx.drawImage(bitmap, 0, 0, width, height);

  // Try WebP first; fall back to JPEG if unsupported
  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp')) {
    return webp;
  }
  return canvas.toDataURL('image/jpeg', quality);
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片读取失败，请确认文件格式'));
    };
    img.src = url;
  });
}
