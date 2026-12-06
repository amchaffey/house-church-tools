/** Taking and shrinking pictures for a report: a JPEG at most 1600 pixels wide and 1.4 MB (the server accepts 1.5 MB). */

const MAX_WIDTH = 1600;
const MAX_BYTES = 1.4 * 1024 * 1024;

const toBlob = (c: HTMLCanvasElement, q: number) => new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', q));

/** Draws a canvas or image onto a white JPEG-sized canvas, lowering quality and then size until it fits. */
async function shrinkToJpeg(src: CanvasImageSource, w: number, h: number): Promise<Blob> {
  let width = Math.min(w, MAX_WIDTH);
  for (let round = 0; round < 6; round++) {
    const height = Math.max(1, Math.round((h * width) / w));
    const c = document.createElement('canvas');
    c.width = Math.round(width);
    c.height = height;
    const g = c.getContext('2d');
    if (!g) throw new Error('No canvas');
    g.fillStyle = '#ffffff'; // a JPEG has no transparency
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(src, 0, 0, c.width, height);
    for (const q of [0.85, 0.7, 0.55, 0.4]) {
      const b = await toBlob(c, q);
      if (b && b.size <= MAX_BYTES) return b;
    }
    width = Math.round(width * 0.75);
  }
  throw new Error('Picture is too large');
}

/** A picture of what is on screen now. The report dialog and the help sheet carry `data-hct-overlay` and are left out. */
export async function captureScreen(): Promise<Blob> {
  const { domToCanvas } = await import('modern-screenshot'); // loaded only when someone opens the dialog
  const w = window.innerWidth;
  const h = window.innerHeight;
  const bg = getComputedStyle(document.body).backgroundColor;
  const canvas = await domToCanvas(document.body, {
    width: w,
    height: h,
    scale: Math.min(1, MAX_WIDTH / w),
    backgroundColor: bg && bg !== 'rgba(0, 0, 0, 0)' ? bg : '#ffffff',
    style: { margin: '0', transform: `translate(${-window.scrollX}px, ${-window.scrollY}px)`, transformOrigin: '0 0' },
    filter: (node) => !(node instanceof Element && (node.hasAttribute('data-hct-overlay') || node.hasAttribute('data-sonner-toaster'))),
  });
  return shrinkToJpeg(canvas, canvas.width, canvas.height);
}

/** A picture the person picked or pasted, as a JPEG within the limits. */
export async function fileToJpeg(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  try {
    return await shrinkToJpeg(bmp, bmp.width, bmp.height);
  } finally {
    bmp.close();
  }
}

export const blobToBase64 = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onerror = () => rej(r.error);
    r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ''));
    r.readAsDataURL(b);
  });
