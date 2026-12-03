/**
 * Compresses an uploaded/pasted image to a lightweight data URL (~25-50KB)
 * so all custom peg images stay compact inside the single iCloud sync bundle.
 */
export async function compressImageFile(file: File, maxDimension = 400, quality = 0.78): Promise<string> {
  const bitmap = await loadImageElement(file);
  const srcWidth = bitmap.naturalWidth || bitmap.width;
  const srcHeight = bitmap.naturalHeight || bitmap.height;
  if (!Number.isFinite(srcWidth) || !Number.isFinite(srcHeight) || srcWidth <= 0 || srcHeight <= 0) {
    throw new Error('图片尺寸无效，请选择有效的图片文件');
  }

  const scale = Math.min(1, maxDimension / Math.max(srcWidth, srcHeight));
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    throw new Error('无法创建画布上下文');
  }

  try {
    ctx.drawImage(bitmap, 0, 0, width, height);

    // Try WebP first; fall back to JPEG (with white backdrop for transparent PNGs)
    const webp = canvas.toDataURL('image/webp', quality);
    if (webp.startsWith('data:image/webp')) {
      return webp;
    }

    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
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
    img.onabort = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片加载已中止'));
    };
    img.src = url;
  });
}
