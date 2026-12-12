/**
 * Artwork Tools, Print Finishes, Lighting Rigs & Physical Print Dimension Constants
 * Shared across CanvasDesignManager, FabricShader, SceneManager, SidebarLeft & PositionGuide.
 */

export const PRINT_FINISH_OPTIONS = [
  { id: 'screen', label: 'Screen Ink', desc: 'Matte plastisol' },
  { id: 'puff', label: '3D Puff', desc: 'Raised silicone relief' },
  { id: 'embroidery', label: 'Embroidery', desc: 'Satin stitch texture' },
  { id: 'metallic', label: 'Metallic Foil', desc: 'Gold/chrome shimmer' },
  { id: 'reflective', label: '3M Reflective', desc: 'High-vis silver flash' }
];

export const LIGHTING_RIG_PRESETS = [
  { id: 'studio', label: 'Studio Pro', keyColor: '#ffffff', fillColor: '#f0f4ff', rimColor: '#9db0ff', keyMult: 1.0, rimMult: 1.0, preview: 'linear-gradient(135deg,#ffffff,#9db0ff)' },
  { id: 'daylight', label: 'Daylight', keyColor: '#fffdf7', fillColor: '#e6f0ff', rimColor: '#cfe2ff', keyMult: 1.12, rimMult: 0.72, preview: 'linear-gradient(135deg,#fffdf7,#cfe2ff)' },
  { id: 'sunset', label: 'Golden Hour', keyColor: '#ffd29d', fillColor: '#fca5a5', rimColor: '#f97316', keyMult: 1.08, rimMult: 1.15, preview: 'linear-gradient(135deg,#ffd29d,#f97316)' },
  { id: 'neon', label: 'Neon Cyber', keyColor: '#a5f3fc', fillColor: '#e879f9', rimColor: '#22d3ee', keyMult: 1.02, rimMult: 1.35, preview: 'linear-gradient(135deg,#22d3ee,#e879f9)' },
  { id: 'editorial', label: 'Editorial Contrast', keyColor: '#ffffff', fillColor: '#64748b', rimColor: '#e2e8f0', keyMult: 1.25, rimMult: 1.4, preview: 'linear-gradient(135deg,#ffffff,#334155)' }
];

/**
 * Computes physical print size in inches and cm based on 2048px UV panel calibration.
 * Oversized chest panel (~18" garment width across ~680 UV pixels) -> ~37.8 UV px per inch.
 */
export function calculatePhysicalDimensions(layer, garmentType = 'oversized_tee') {
  if (!layer) return { widthIn: 0, heightIn: 0, widthCm: 0, heightCm: 0 };
  const pxPerInch = garmentType === 'hoodie' ? 35.5 : 37.8;
  const scale = layer.scale || 1.0;

  let uvW = 280 * scale;
  let uvH = 280 * scale;

  if (layer.type === 'image' && layer.image) {
    const aspect = (layer.image.width && layer.image.height) ? (layer.image.width / layer.image.height) : 1;
    uvW = 420 * scale;
    uvH = uvW / Math.max(0.1, aspect);
  } else if (layer.type === 'text') {
    const fontPx = ((layer.fontSize || 12) * 4) * scale;
    const chars = Math.max(1, (layer.text || 'TEXT').length);
    const spacing = (layer.letterSpacing || 0) * scale;
    uvW = Math.max(fontPx, chars * (fontPx * 0.58 + spacing));
    uvH = fontPx * 1.15;
  } else if (layer.type === 'shape') {
    uvW = (layer.width || 300) * scale;
    uvH = (layer.height || (layer.shapeType === 'circle' ? 300 : 200)) * scale;
  }

  const widthIn = Math.max(0.5, +(uvW / pxPerInch).toFixed(1));
  const heightIn = Math.max(0.5, +(uvH / pxPerInch).toFixed(1));
  return {
    widthIn,
    heightIn,
    widthCm: +(widthIn * 2.54).toFixed(1),
    heightCm: +(heightIn * 2.54).toFixed(1)
  };
}

/**
 * Corner-seeded flood-fill background remover with smooth anti-aliased edge feathering.
 * Preserves interior light/dark artwork details that aren't connected to the outer border.
 */
export function removeImageBackground(img, { tolerance = 38, feather = 22 } = {}) {
  return new Promise((resolve, reject) => {
    try {
      const srcW = img.naturalWidth || img.width || 0;
      const srcH = img.naturalHeight || img.height || 0;
      if (!srcW || !srcH) {
        reject(new Error('Invalid artwork image'));
        return;
      }

      const maxDim = 1024;
      const ratio = Math.min(1, maxDim / Math.max(srcW, srcH));
      const w = Math.max(1, Math.round(srcW * ratio));
      const h = Math.max(1, Math.round(srcH * ratio));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      const imgData = ctx.getImageData(0, 0, w, h);
      const data = imgData.data;

      // Estimate background color from outer corners
      const cornerCoords = [
        [0, 0],
        [w - 1, 0],
        [0, h - 1],
        [w - 1, h - 1],
        [Math.floor(w / 2), 0],
        [Math.floor(w / 2), h - 1]
      ];
      let bgR = 0, bgG = 0, bgB = 0, samples = 0;
      for (const [cx, cy] of cornerCoords) {
        const idx = (cy * w + cx) * 4;
        if (data[idx + 3] > 200) {
          bgR += data[idx];
          bgG += data[idx + 1];
          bgB += data[idx + 2];
          samples++;
        }
      }
      if (samples === 0) {
        // Already transparent background
        const url = canvas.toDataURL('image/png');
        resolve({ img, dataUrl: url, removedPixels: 0 });
        return;
      }
      bgR = Math.round(bgR / samples);
      bgG = Math.round(bgG / samples);
      bgB = Math.round(bgB / samples);

      const maxDist = tolerance + feather;
      const maxDistSq = maxDist * maxDist;
      const tolSq = tolerance * tolerance;
      const visited = new Uint8Array(w * h);
      const queue = new Int32Array(w * h);
      let head = 0;
      let tail = 0;

      const trySeed = (x, y) => {
        const p = y * w + x;
        if (visited[p]) return;
        const idx = p * 4;
        if (data[idx + 3] < 20) {
          visited[p] = 1;
          queue[tail++] = p;
          return;
        }
        const dr = data[idx] - bgR;
        const dg = data[idx + 1] - bgG;
        const db = data[idx + 2] - bgB;
        if (dr * dr + dg * dg + db * db <= maxDistSq) {
          visited[p] = 1;
          queue[tail++] = p;
        }
      };

      for (let x = 0; x < w; x++) {
        trySeed(x, 0);
        trySeed(x, h - 1);
      }
      for (let y = 1; y < h - 1; y++) {
        trySeed(0, y);
        trySeed(w - 1, y);
      }

      let removedPixels = 0;
      while (head < tail) {
        const p = queue[head++];
        const idx = p * 4;
        const dr = data[idx] - bgR;
        const dg = data[idx + 1] - bgG;
        const db = data[idx + 2] - bgB;
        const distSq = dr * dr + dg * dg + db * db;

        if (distSq <= tolSq) {
          data[idx + 3] = 0;
          removedPixels++;
        } else {
          const dist = Math.sqrt(distSq);
          const alphaFactor = Math.min(1, Math.max(0, (dist - tolerance) / Math.max(1, feather)));
          data[idx + 3] = Math.round(data[idx + 3] * alphaFactor);
          removedPixels++;
        }

        const x = p % w;
        const y = (p - x) / w;
        if (x > 0) trySeed(x - 1, y);
        if (x < w - 1) trySeed(x + 1, y);
        if (y > 0) trySeed(x, y - 1);
        if (y < h - 1) trySeed(x, y + 1);
      }

      ctx.putImageData(imgData, 0, 0);
      const dataUrl = canvas.toDataURL('image/png');
      const cleanedImg = new Image();
      cleanedImg.onload = () => resolve({ img: cleanedImg, dataUrl, removedPixels });
      cleanedImg.onerror = () => reject(new Error('Failed to decode cleaned PNG'));
      cleanedImg.src = dataUrl;
    } catch (err) {
      reject(err);
    }
  });
}
