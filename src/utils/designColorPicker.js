function rgbToHex(r, g, b) {
  const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function normalizeHex(color) {
  if (!color || typeof color !== 'string') return null;
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed.match(/^#(.)(.)(.)$/);
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return null;
}

function hexToRgb(hex) {
  const clean = normalizeHex(hex);
  if (!clean) return null;
  return {
    r: parseInt(clean.slice(1, 3), 16),
    g: parseInt(clean.slice(3, 5), 16),
    b: parseInt(clean.slice(5, 7), 16)
  };
}

function colorDistSq(a, b) {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return dr * dr + dg * dg + db * db;
}

/**
 * Extracts dominant & distinct hex colors from active design layers (images, text, shapes)
 * so the user can match the garment color directly to their artwork.
 */
export function extractColorsFromDesignLayers(layers = [], maxColors = 8) {
  if (!Array.isArray(layers) || layers.length === 0) return [];

  const distinct = [];
  const pushDistinct = (hex) => {
    const rgb = hexToRgb(hex);
    if (!rgb) return;
    if (distinct.some((existing) => colorDistSq(existing.rgb, rgb) < 850)) return;
    distinct.push({ hex: normalizeHex(hex), rgb });
  };

  // Sample pixel colors from uploaded image layers
  const buckets = new Map();
  for (const layer of layers) {
    if (layer.type === 'text' && layer.textColor) {
      pushDistinct(layer.textColor);
    } else if (layer.type === 'shape') {
      if (layer.fillColor) pushDistinct(layer.fillColor);
      if (layer.strokeColor) pushDistinct(layer.strokeColor);
    } else if (layer.type === 'image' && layer.image) {
      try {
        const img = layer.image;
        const w = img.naturalWidth || img.width || 0;
        const h = img.naturalHeight || img.height || 0;
        if (!w || !h) continue;

        const sampleSize = 64;
        const canvas = document.createElement('canvas');
        canvas.width = sampleSize;
        canvas.height = sampleSize;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) continue;

        ctx.clearRect(0, 0, sampleSize, sampleSize);
        ctx.drawImage(img, 0, 0, sampleSize, sampleSize);
        const { data } = ctx.getImageData(0, 0, sampleSize, sampleSize);

        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 80) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];

          // Quantize into 24-step buckets so subtle anti-aliasing doesn't fragment counts
          const qr = Math.min(255, Math.round(r / 24) * 24);
          const qg = Math.min(255, Math.round(g / 24) * 24);
          const qb = Math.min(255, Math.round(b / 24) * 24);
          const key = `${qr},${qg},${qb}`;

          const prev = buckets.get(key) || { count: 0, rSum: 0, gSum: 0, bSum: 0 };
          prev.count += 1;
          prev.rSum += r;
          prev.gSum += g;
          prev.bSum += b;
          buckets.set(key, prev);
        }
      } catch (e) {
        // Skip tainted/unreadable images cleanly
      }
    }
  }

  const sortedBuckets = Array.from(buckets.values()).sort((a, b) => b.count - a.count);
  for (const b of sortedBuckets) {
    if (distinct.length >= maxColors) break;
    const avgHex = rgbToHex(b.rSum / b.count, b.gSum / b.count, b.bSum / b.count);
    pushDistinct(avgHex);
  }

  return distinct.slice(0, maxColors).map((d) => d.hex);
}

/**
 * Samples the exact pixel hex color from an HTMLImageElement / Canvas at normalized coordinates [0..1].
 */
export function samplePixelFromImage(img, normX, normY) {
  if (!img) return null;
  const w = img.naturalWidth || img.width || 0;
  const h = img.naturalHeight || img.height || 0;
  if (!w || !h) return null;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  const px = Math.max(0, Math.min(w - 1, Math.floor(normX * w)));
  const py = Math.max(0, Math.min(h - 1, Math.floor(normY * h)));
  const pixel = ctx.getImageData(px, py, 1, 1).data;
  if (pixel[3] < 16) {
    return { hex: null, isTransparent: true };
  }
  return { hex: rgbToHex(pixel[0], pixel[1], pixel[2]), isTransparent: false };
}
