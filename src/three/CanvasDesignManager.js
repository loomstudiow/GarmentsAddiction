import * as THREE from 'three';
import { isGarmentDark, getContrastedSvg, svgToImage } from '../utils/presetGraphics';

/**
 * Manages the master 2048x2048 texture canvas that is mapped directly onto the 3D T-shirt.
 * Eliminates floating decals by baking artwork, text, and colors directly into the UV map.
 */
export class CanvasDesignManager {
  constructor(garmentColor = '#ffffff') {
    const isMobile = typeof window !== 'undefined' && (
      window.innerWidth < 768 ||
      /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || '')
    );
    this.logicalSize = 2048;
    // 1024px mipmapped live canvas on mobile saves 75% GPU upload bandwidth & RAM while keeping 2048px print exports
    this.scaleFactor = isMobile ? 0.5 : 1;
    this.size = isMobile ? 1024 : 2048;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.size;
    this.canvas.height = this.size;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: false });

    this.garmentColor = garmentColor;
    this.zoneColors = {
      leftSleeve: null,
      rightSleeve: null,
      collarRib: null,
      hood: null,
      pocket: null,
      cuffsRib: null,
      backBody: null
    };
    this.fabricFinish = 'cotton'; // 'cotton' | 'acid_wash' | 'vintage_fade'
    this.garmentType = 'oversized_tee';

    // Artwork and Text layers
    this.layers = [];
    this.activeLayerId = null;
    this.listeners = [];
    this._rafId = null;

    // Three.js Texture (Mipmapped for crisp rendering and 10x lower mobile GPU memory bandwidth)
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.flipY = false; // Required for GLTF UV coordinates
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = true;
    this.texture.anisotropy = 4;

    // Dedicated Transparent Decal Texture (Zero background patch on 3D meshes)
    this.decalCanvas = document.createElement('canvas');
    this.decalCanvas.width = this.size;
    this.decalCanvas.height = this.size;
    this.decalCtx = this.decalCanvas.getContext('2d', { willReadFrequently: false });

    this.decalTexture = new THREE.CanvasTexture(this.decalCanvas);
    this.decalTexture.flipY = false;
    this.decalTexture.colorSpace = THREE.SRGBColorSpace;
    this.decalTexture.minFilter = THREE.LinearMipmapLinearFilter;
    this.decalTexture.magFilter = THREE.LinearFilter;
    this.decalTexture.generateMipmaps = true;
    this.decalTexture.anisotropy = 4;

    // Cached static base fabric canvas (avoids 2048x2048 soft-light/multiply re-blending during drag)
    this.baseCacheCanvas = document.createElement('canvas');
    this.baseCacheCanvas.width = this.size;
    this.baseCacheCanvas.height = this.size;
    this.baseCacheCtx = this.baseCacheCanvas.getContext('2d', { willReadFrequently: false });
    this._baseCacheKey = null;

    // Command Pattern Undo / Redo history engine (Ctrl+Z / Ctrl+Shift+Z)
    this.history = [];
    this.historyIndex = -1;
    this._isUndoRedoing = false;

    // Initial render
    this.render();
    this.saveHistory();
  }

  subscribe(cb) {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((fn) => fn !== cb);
    };
  }

  notify() {
    this.listeners.forEach((fn) => {
      try {
        fn(this);
      } catch (err) {
        console.error('Listener callback error:', err);
      }
    });
  }

  getActiveLayer() {
    return this.layers.find((l) => l.id === this.activeLayerId) || this.layers[0] || null;
  }

  setActiveLayer(id) {
    this.activeLayerId = id;
    this.notify();
  }

  loadGuideImage(url) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      this.guideImage = img;
      this.render();
      this.notify();
    };
    img.src = url;
  }

  setGarmentColor(hex) {
    this.garmentColor = hex;
    this.render();
    this.notify();
  }

  setZoneColor(zone, hexOrNull) {
    if (!this.zoneColors) this.zoneColors = {};
    this.zoneColors[zone] = hexOrNull || null;
    this._baseCacheKey = null;
    this.saveHistory();
    this.render();
    this.notify();
  }

  setZoneColors(zoneMap = {}) {
    this.zoneColors = { ...this.zoneColors, ...zoneMap };
    this._baseCacheKey = null;
    this.saveHistory();
    this.render();
    this.notify();
  }

  resetZoneColors() {
    this.zoneColors = {
      leftSleeve: null,
      rightSleeve: null,
      collarRib: null,
      hood: null,
      pocket: null,
      cuffsRib: null,
      backBody: null
    };
    this._baseCacheKey = null;
    this.saveHistory();
    this.render();
    this.notify();
  }

  setFabricFinish(finish) {
    this.fabricFinish = finish;
    this.render();
    this.notify();
  }

  /**
   * Adds an artwork layer (image or text)
   */
  addLayer(layer) {
    const side = layer.side || 'front';
    const isHoodie = this.garmentType === 'hoodie' || this.garmentType === 'zip_hoodie';
    let defaultX = 480;
    let defaultY = 720;

    if (side === 'back') {
      defaultX = isHoodie ? 416 : 1528;
      defaultY = isHoodie ? 1530 : 1528;
    } else if (side === 'left_sleeve') {
      defaultX = 1660;
      defaultY = 770;
    } else if (side === 'right_sleeve') {
      defaultX = 1660;
      defaultY = 1520;
    } else {
      defaultX = isHoodie ? 430 : 480;
      defaultY = isHoodie ? 730 : 720;
    }

    // Auto-contrast default text/shape color for dark garment shades
    const defaultTextColor = isGarmentDark(this.garmentColor) ? '#ffffff' : '#000000';
    const defaultShapeFill = isGarmentDark(this.garmentColor) ? '#ffffff' : '#111827';
    const defaultShapeStroke = isGarmentDark(this.garmentColor) ? '#374151' : '#e5e7eb';

    const defaultLayer = {
      id: 'layer_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
      type: 'image', // 'image' | 'text' | 'shape'
      side: side, // 'front' | 'back' | 'left_sleeve' | 'right_sleeve'
      image: null, // HTMLImageElement or dataUrl
      text: 'GARMENTS ADDICTION',
      textColor: defaultTextColor,
      textStrokeColor: defaultTextColor === '#ffffff' ? '#000000' : '#ffffff',
      textStrokeWidth: 0,
      textCurve: 0, // -100 to +100 circular arc
      letterSpacing: 0,
      distress: 0, // 0 to 1 vintage cracked screen print wear
      fontSize: 12,
      fontFamily: 'Roboto',
      shapeType: 'rectangle', // 'rectangle' | 'circle' | 'star' | 'triangle' | 'badge'
      fillColor: defaultShapeFill,
      strokeColor: defaultShapeStroke,
      strokeWidth: 2,
      width: 280,
      height: 180,
      x: defaultX,
      y: defaultY,
      scale: 1.0,
      rotation: 0, // degrees
      opacity: 1.0,
      printType: 'screen' // 'screen' | 'puff' | 'embroidery' | 'metallic' | 'reflective' | 'gloss'
    };

    const newLayer = { ...defaultLayer, ...layer };

    // If layer has a preset SVG and is placed on dark garment, ensure light contrasted print
    if (newLayer.presetSvg && isGarmentDark(this.garmentColor) && !newLayer._hasContrasted) {
      newLayer._hasContrasted = true;
      svgToImage(newLayer.presetSvg, this.garmentColor).then(({ img, dataUrl }) => {
        newLayer.image = img;
        newLayer.dataUrl = dataUrl;
        this.scheduleRender();
        this.notify();
      }).catch(console.error);
    }

    this.layers.push(newLayer);
    this.activeLayerId = newLayer.id;
    this.render();
    this.saveHistory();
    this.notify();
    return newLayer;
  }

  getLayersBySide(side) {
    return this.layers.filter((l) => (l.side || 'front') === side);
  }

  setGarmentType(type) {
    if (this.garmentType !== type) {
      this.garmentType = type;
      this.render();
      this.notify();
    }
  }

  updateLayer(id, updates, immediate = false) {
    const idx = this.layers.findIndex((l) => l.id === id);
    if (idx !== -1) {
      this.layers[idx] = { ...this.layers[idx], ...updates };
      if (immediate) {
        this.saveHistory();
        this.flush();
      } else {
        this.scheduleRender();
      }
    }
  }

  scheduleRender() {
    if (this._rafId) return;
    this._rafId = requestAnimationFrame(() => {
      this._rafId = null;
      this.render();
      this.notify();
    });
  }

  flush() {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this.render();
    this.notify();
  }

  removeLayer(id) {
    this.layers = this.layers.filter((l) => l.id !== id);
    if (this.activeLayerId === id) {
      this.activeLayerId = this.layers[0]?.id || null;
    }
    this.saveHistory();
    this.flush();
  }

  clearLayersBySide(side) {
    this.layers = this.layers.filter((l) => (l.side || 'front') !== side);
    if (!this.layers.find((l) => l.id === this.activeLayerId)) {
      this.activeLayerId = this.layers[0]?.id || null;
    }
    this.saveHistory();
    this.flush();
  }

  clearLayers() {
    this.layers = [];
    this.activeLayerId = null;
    this.saveHistory();
    this.flush();
  }

  saveHistory() {
    if (this._isUndoRedoing) return;
    if (this.historyIndex < this.history.length - 1) {
      this.history = this.history.slice(0, this.historyIndex + 1);
    }
    const snapshot = {
      layers: this.layers.map((l) => ({ ...l })),
      activeLayerId: this.activeLayerId,
      garmentColor: this.garmentColor,
      zoneColors: { ...(this.zoneColors || {}) }
    };
    this.history.push(snapshot);
    if (this.history.length > 40) {
      this.history.shift();
    }
    this.historyIndex = this.history.length - 1;
  }

  canUndo() {
    return this.historyIndex > 0;
  }

  canRedo() {
    return this.historyIndex < this.history.length - 1;
  }

  undo() {
    if (!this.canUndo()) return false;
    this.historyIndex--;
    this._restoreHistory(this.history[this.historyIndex]);
    return true;
  }

  redo() {
    if (!this.canRedo()) return false;
    this.historyIndex++;
    this._restoreHistory(this.history[this.historyIndex]);
    return true;
  }

  _restoreHistory(snapshot) {
    if (!snapshot) return;
    this._isUndoRedoing = true;
    this.layers = snapshot.layers.map((l) => ({ ...l }));
    this.activeLayerId = snapshot.activeLayerId;
    if (snapshot.garmentColor && snapshot.garmentColor !== this.garmentColor) {
      this.garmentColor = snapshot.garmentColor;
    }
    if (snapshot.zoneColors) {
      this.zoneColors = { ...snapshot.zoneColors };
      this._baseCacheKey = null;
    }
    this.flush();
    this._isUndoRedoing = false;
  }

  initFabricPattern() {
    if (typeof document === 'undefined') return;
    const P = 128;
    const pCanvas = document.createElement('canvas');
    pCanvas.width = P;
    pCanvas.height = P;
    const pCtx = pCanvas.getContext('2d');
    if (!pCtx) return;

    pCtx.fillStyle = '#808080';
    pCtx.fillRect(0, 0, P, P);

    const imgData = pCtx.getImageData(0, 0, P, P);
    const data = imgData.data;

    // Realistic fine woven cotton yarn structure
    const freq = 0.45;
    for (let y = 0; y < P; y++) {
      for (let x = 0; x < P; x++) {
        const idx = (y * P + x) * 4;
        const threadX = Math.sin(x * freq) * 0.5 + 0.5;
        const threadY = Math.cos(y * freq) * 0.5 + 0.5;
        const diag = Math.sin((x + y) * freq * 0.75) * 0.2;
        const noise = (Math.random() - 0.5) * 0.1;
        const yarn = threadX * 0.45 + threadY * 0.45 + diag + noise;
        const val = Math.min(255, Math.max(0, Math.round(128 + (yarn - 0.5) * 55)));

        data[idx] = val;
        data[idx + 1] = val;
        data[idx + 2] = val;
        data[idx + 3] = 255;
      }
    }
    pCtx.putImageData(imgData, 0, 0);

    this.fabricPatternCanvas = pCanvas;
    this.fabricPattern = this.ctx.createPattern(pCanvas, 'repeat');
  }

  /**
   * Renders athletic French terry sweat t-shirt / sweatshirt details:
   * Authentic athletic V-notch triangle twin-stitch at front center neckline.
   */
  drawSweatshirtDetails(ctx, S) {
    ctx.save();
    const vx = 488;
    const vy = 605;
    const vw = 38;
    const vh = 60;

    // Outer V stitch groove
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(vx - vw, vy);
    ctx.lineTo(vx, vy + vh);
    ctx.lineTo(vx + vw, vy);
    ctx.stroke();

    // Inner parallel stitch
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.12)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(vx - vw + 6, vy);
    ctx.lineTo(vx, vy + vh - 8);
    ctx.lineTo(vx + vw - 6, vy);
    ctx.stroke();

    // Subtle highlight stitch for 3D ridge depth
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(vx - vw + 2, vy + 2);
    ctx.lineTo(vx, vy + vh + 2);
    ctx.lineTo(vx + vw - 2, vy + 2);
    ctx.stroke();

    ctx.restore();
  }

  render() {
    const ctx = this.ctx;
    const dCtx = this.decalCtx;
    const S = this.size;

    // Enable ultra-high quality smoothing for razor-sharp artwork
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (dCtx) {
      dCtx.imageSmoothingEnabled = true;
      dCtx.imageSmoothingQuality = 'high';
    }

    // 1. Render or reuse cached static garment base + weave (eliminates 2048x2048 blend passes on drag)
    if (!this.fabricPattern) {
      this.initFabricPattern();
    }
    const zKey = JSON.stringify(this.zoneColors || {});
    const cacheKey = `${this.garmentColor}|${zKey}|${this.fabricFinish}|${this.garmentType}|${Boolean(this.fabricPattern)}`;
    if (this._baseCacheKey !== cacheKey && this.baseCacheCtx) {
      const bCtx = this.baseCacheCtx;
      bCtx.fillStyle = this.garmentColor;
      bCtx.fillRect(0, 0, S, S);
      this._drawZoneColorBlocks(bCtx);
      if (this.garmentType === 'sweatshirt' || this.garmentType === 'sweat_tshirt') {
        this.drawSweatshirtDetails(bCtx, S);
      }

      if (this.fabricPattern) {
        bCtx.save();
        if (isGarmentDark(this.garmentColor)) {
          bCtx.globalAlpha = 0.05;
          bCtx.globalCompositeOperation = 'soft-light';
          bCtx.fillStyle = this.fabricPattern;
          bCtx.fillRect(0, 0, S, S);
        } else {
          bCtx.globalAlpha = (this.fabricFinish === 'heavy_terry' || this.garmentType === 'sweatshirt' || this.garmentType === 'sweat_tshirt') ? 0.10 : 0.05;
          bCtx.globalCompositeOperation = 'multiply';
          bCtx.fillStyle = this.fabricPattern;
          bCtx.fillRect(0, 0, S, S);

          bCtx.globalAlpha = 0.03;
          bCtx.globalCompositeOperation = 'soft-light';
          bCtx.fillStyle = this.fabricPattern;
          bCtx.fillRect(0, 0, S, S);
        }

        if (this.fabricFinish === 'mineral_wash') {
          bCtx.globalAlpha = 0.18;
          bCtx.globalCompositeOperation = 'overlay';
          const grad = bCtx.createRadialGradient(S * 0.5, S * 0.4, 50, S * 0.5, S * 0.5, S * 0.7);
          grad.addColorStop(0, 'rgba(255,255,255,0.4)');
          grad.addColorStop(0.5, 'rgba(180,180,180,0.1)');
          grad.addColorStop(1, 'rgba(0,0,0,0.25)');
          bCtx.fillStyle = grad;
          bCtx.fillRect(0, 0, S, S);
        }
        bCtx.restore();
      }
      this._baseCacheKey = cacheKey;
    }

    if (this.baseCacheCanvas) {
      ctx.drawImage(this.baseCacheCanvas, 0, 0);
    }

    // 2. Only render to decalCanvas if the active garment actually uses 3D floating decals (hoodie, pants, cap, regular tee)
    const isDecalGarment = this.garmentType && (
      this.garmentType === 'hoodie' ||
      this.garmentType === 'zip_hoodie' ||
      this.garmentType === 'hanging_hoodie' ||
      this.garmentType === 'regular_tee'
    );

    if (isDecalGarment && dCtx) {
      dCtx.clearRect(0, 0, S, S);
    }

    // 3. Render all design layers to target canvases with authentic print finishes
    const targets = (isDecalGarment && dCtx) ? [ctx, dCtx] : [ctx];

    this.layers.forEach((layer) => {
      targets.forEach((targetCtx) => {
        this._renderLayerToContext(targetCtx, layer, this.scaleFactor, true);
      });
    });

    // Notify Three.js that the primary garment texture has been updated
    if (this.texture) {
      this.texture.needsUpdate = true;
    }
    // Only upload decalTexture when active garment requires it
    if (isDecalGarment && this.decalTexture) {
      this.decalTexture.needsUpdate = true;
    }
  }

  /**
   * Paints independent garment color zones (sleeves, collar rib, hood, pocket, cuffs, back)
   * onto the base fabric texture before weave & shading overlays so seams look crisp.
   */
  _drawZoneColorBlocks(bCtx) {
    const z = this.zoneColors || {};
    const hasAnyZone = Object.values(z).some(Boolean);
    if (!hasAnyZone) return;

    bCtx.save();
    if (this.scaleFactor !== 1) {
      bCtx.scale(this.scaleFactor, this.scaleFactor);
    }

    const fillRects = (color, rects) => {
      if (!color) return;
      bCtx.fillStyle = color;
      for (const [x, y, w, h] of rects) {
        bCtx.fillRect(x, y, w, h);
      }
    };

    const isHoodie = this.garmentType === 'hoodie' || this.garmentType === 'zip_hoodie';
    if (isHoodie) {
      // Exact verified UV islands of garmentsaddiction_hoodie.glb in 2048x2048 space
      fillRects(z.backBody, [[0, 1210, 860, 838]]);
      fillRects(z.rightSleeve, [[800, 600, 670, 720], [415, 0, 300, 110]]);
      fillRects(z.leftSleeve, [[790, 1320, 670, 728], [70, 0, 305, 110]]);
      fillRects(z.hood, [[1450, 990, 598, 1058]]);
      fillRects(z.pocket, [[880, 255, 490, 320]]);
      fillRects(z.cuffsRib, [
        [70, 0, 645, 110],
        [70, 190, 700, 105],
        [775, 0, 695, 115]
      ]);
    } else {
      // Exact verified UV islands of tshirt-sizingtest.gltf in 2048x2048 space
      fillRects(z.backBody, [[1024, 600, 1024, 1050]]);
      fillRects(z.rightSleeve, [[140, 1710, 700, 338]]);
      fillRects(z.leftSleeve, [[1200, 1710, 700, 338]]);
      fillRects(z.collarRib, [
        [340, 440, 295, 185],
        [1400, 540, 300, 85]
      ]);
    }

    bCtx.restore();
  }

  _ensureDistressPattern() {
    if (this._distressPattern) return this._distressPattern;
    if (typeof document === 'undefined') return null;
    const size = 128;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const dCtx = c.getContext('2d');
    if (!dCtx) return null;

    // Deterministic distressed screen-print speckles & micro-cracks
    for (let y = 0; y < size; y += 2) {
      for (let x = 0; x < size; x += 2) {
        const seed = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        const n = seed - Math.floor(seed);
        if (n > 0.62) {
          dCtx.fillStyle = `rgba(0,0,0,${Math.min(1, (n - 0.62) * 2.6).toFixed(2)})`;
          const crackW = n > 0.88 ? 6 : 2;
          dCtx.fillRect(x, y, crackW, 2);
        }
      }
    }
    this._distressPattern = dCtx.createPattern(c, 'repeat');
    return this._distressPattern;
  }

  _renderLayerToContext(targetCtx, layer, scaleFactor = 1, includeFinishEffects = true) {
    const distress = Math.max(0, Math.min(1, Number(layer.distress || 0)));

    if (distress > 0.01 && typeof document !== 'undefined') {
      // Render distressed layer via offscreen buffer so destination-out only affects this layer
      const box = Math.round(900 * (layer.scale || 1.0));
      const padSize = Math.max(256, Math.min(1400, box));
      if (!this._scratchCanvas) {
        this._scratchCanvas = document.createElement('canvas');
      }
      this._scratchCanvas.width = padSize;
      this._scratchCanvas.height = padSize;
      const sCtx = this._scratchCanvas.getContext('2d');
      if (sCtx) {
        sCtx.clearRect(0, 0, padSize, padSize);
        sCtx.save();
        sCtx.translate(padSize / 2, padSize / 2);
        this._drawLayerContent(sCtx, layer, includeFinishEffects);
        sCtx.restore();

        const pat = this._ensureDistressPattern();
        if (pat) {
          sCtx.save();
          sCtx.globalCompositeOperation = 'destination-out';
          sCtx.globalAlpha = Math.min(0.92, distress * 0.92);
          sCtx.fillStyle = pat;
          sCtx.fillRect(0, 0, padSize, padSize);
          sCtx.restore();
        }

        targetCtx.save();
        if (scaleFactor !== 1) targetCtx.scale(scaleFactor, scaleFactor);
        targetCtx.globalAlpha = layer.opacity || 1.0;
        targetCtx.translate(layer.x, layer.y);
        if (layer.rotation) targetCtx.rotate((layer.rotation * Math.PI) / 180);
        targetCtx.drawImage(this._scratchCanvas, -padSize / 2, -padSize / 2);
        targetCtx.restore();
        return;
      }
    }

    targetCtx.save();
    if (scaleFactor !== 1) {
      targetCtx.scale(scaleFactor, scaleFactor);
    }
    targetCtx.globalAlpha = layer.opacity || 1.0;
    targetCtx.translate(layer.x, layer.y);
    if (layer.rotation) {
      targetCtx.rotate((layer.rotation * Math.PI) / 180);
    }
    this._drawLayerContent(targetCtx, layer, includeFinishEffects);
    targetCtx.restore();
  }

  _drawStyledText(ctx, layer, pType, isStrokePass = false) {
    const text = layer.text || '';
    if (!text) return;

    const fontSize = ((layer.fontSize || 12) * 4) * (layer.scale || 1.0);
    const spacing = (layer.letterSpacing || 0) * (layer.scale || 1.0);
    const curve = Number(layer.textCurve || 0);
    const strokeW = (layer.textStrokeWidth || 0) * (layer.scale || 1.0);

    ctx.font = `bold ${fontSize}px "${layer.fontFamily || 'Roboto'}", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const drawChar = (ch, x, y, angle = 0) => {
      ctx.save();
      ctx.translate(x, y);
      if (angle) ctx.rotate(angle);
      if (strokeW > 0 && isStrokePass) {
        ctx.lineJoin = 'round';
        ctx.lineWidth = strokeW * 2;
        ctx.strokeStyle = layer.textStrokeColor || '#ffffff';
        ctx.strokeText(ch, 0, 0);
      }
      if (!isStrokePass) {
        ctx.fillText(ch, 0, 0);
        if (pType === 'embroidery') {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
          ctx.lineWidth = 1.5;
          ctx.strokeText(ch, 0, 0);
        } else if (pType === 'gloss' || pType === 'reflective') {
          ctx.strokeStyle = pType === 'reflective' ? 'rgba(255, 255, 255, 0.72)' : 'rgba(255, 255, 255, 0.4)';
          ctx.lineWidth = pType === 'reflective' ? 1.8 : 1;
          ctx.strokeText(ch, 0, -0.8);
        }
      }
      ctx.restore();
    };

    if (Math.abs(curve) < 2 && Math.abs(spacing) < 0.5) {
      drawChar(text, 0, 0, 0);
      return;
    }

    const chars = Array.from(text);
    const widths = chars.map((ch) => ctx.measureText(ch).width);
    const totalW = widths.reduce((sum, w) => sum + w, 0) + spacing * Math.max(0, chars.length - 1);

    if (Math.abs(curve) < 2) {
      let cursor = -totalW / 2;
      for (let i = 0; i < chars.length; i++) {
        const cx = cursor + widths[i] / 2;
        drawChar(chars[i], cx, 0, 0);
        cursor += widths[i] + spacing;
      }
      return;
    }

    // Circular arc layout: +curve bends downward at edges (rainbow arch), -curve bends upward (smile)
    const sign = curve > 0 ? 1 : -1;
    const strength = Math.min(100, Math.abs(curve)) / 100;
    const radius = Math.max(totalW * 0.42, (totalW * 1.65) / (strength * Math.PI));
    const totalAngle = totalW / radius;
    let angleCursor = -totalAngle / 2;

    for (let i = 0; i < chars.length; i++) {
      const charSpan = (widths[i] + (i < chars.length - 1 ? spacing : 0)) / radius;
      const charAngle = angleCursor + (widths[i] / radius) / 2;
      const rx = Math.sin(charAngle) * radius;
      const ry = sign * (radius - Math.cos(charAngle) * radius);
      drawChar(chars[i], rx, ry, sign * charAngle);
      angleCursor += charSpan;
    }
  }

  _drawLayerContent(targetCtx, layer, includeFinishEffects = true) {
    const pType = includeFinishEffects ? (layer.printType || 'screen') : 'screen';

    if (layer.type === 'image' && layer.image) {
      const img = layer.image;
      const baseW = 420;
      const aspect = img.width && img.height ? img.width / img.height : 1;
      const w = baseW * (layer.scale || 1.0);
      const h = w / aspect;

      if (pType === 'puff') {
        targetCtx.save();
        targetCtx.shadowColor = 'rgba(0, 0, 0, 0.45)';
        targetCtx.shadowBlur = 6;
        targetCtx.shadowOffsetX = 0;
        targetCtx.shadowOffsetY = 3;
        targetCtx.drawImage(img, -w / 2, -h / 2, w, h);
        targetCtx.shadowColor = 'rgba(255, 255, 255, 0.35)';
        targetCtx.shadowBlur = 2;
        targetCtx.shadowOffsetY = -1.5;
        targetCtx.drawImage(img, -w / 2, -h / 2, w, h);
        targetCtx.restore();
      } else if (pType === 'embroidery') {
        targetCtx.save();
        targetCtx.shadowColor = 'rgba(0, 0, 0, 0.38)';
        targetCtx.shadowBlur = 3;
        targetCtx.shadowOffsetY = 1.5;
        targetCtx.drawImage(img, -w / 2, -h / 2, w, h);
        targetCtx.globalCompositeOperation = 'source-atop';
        targetCtx.globalAlpha = 0.24;
        targetCtx.fillStyle = '#ffffff';
        const stitchStep = Math.max(3, Math.round(4 * (layer.scale || 1.0)));
        for (let sy = -h / 2; sy < h / 2; sy += stitchStep * 2) {
          targetCtx.fillRect(-w / 2, sy, w, stitchStep);
        }
        targetCtx.restore();
      } else if (pType === 'metallic') {
        targetCtx.save();
        targetCtx.drawImage(img, -w / 2, -h / 2, w, h);
        targetCtx.globalCompositeOperation = 'source-atop';
        targetCtx.globalAlpha = 0.48;
        const foilGrad = targetCtx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
        foilGrad.addColorStop(0, '#ffd700');
        foilGrad.addColorStop(0.3, '#ffffff');
        foilGrad.addColorStop(0.6, '#d4af37');
        foilGrad.addColorStop(1, '#fff8dc');
        targetCtx.fillStyle = foilGrad;
        targetCtx.fillRect(-w / 2, -h / 2, w, h);
        targetCtx.restore();
      } else if (pType === 'reflective') {
        // 3M retroreflective silver glass-bead flash look
        targetCtx.save();
        targetCtx.shadowColor = 'rgba(226, 232, 240, 0.55)';
        targetCtx.shadowBlur = 10;
        targetCtx.drawImage(img, -w / 2, -h / 2, w, h);
        targetCtx.globalCompositeOperation = 'source-atop';
        targetCtx.globalAlpha = 0.58;
        const refGrad = targetCtx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
        refGrad.addColorStop(0, '#e2e8f0');
        refGrad.addColorStop(0.45, '#ffffff');
        refGrad.addColorStop(0.55, '#cbd5e1');
        refGrad.addColorStop(1, '#f8fafc');
        targetCtx.fillStyle = refGrad;
        targetCtx.fillRect(-w / 2, -h / 2, w, h);
        targetCtx.restore();
      } else if (pType === 'gloss') {
        targetCtx.save();
        targetCtx.shadowColor = 'rgba(0, 0, 0, 0.25)';
        targetCtx.shadowBlur = 4;
        targetCtx.shadowOffsetY = 2;
        targetCtx.drawImage(img, -w / 2, -h / 2, w, h);
        targetCtx.globalCompositeOperation = 'source-atop';
        targetCtx.globalAlpha = 0.28;
        const glossGrad = targetCtx.createLinearGradient(0, -h / 2, 0, h / 2);
        glossGrad.addColorStop(0, 'rgba(255,255,255,0.7)');
        glossGrad.addColorStop(0.4, 'rgba(255,255,255,0.1)');
        glossGrad.addColorStop(0.7, 'transparent');
        targetCtx.fillStyle = glossGrad;
        targetCtx.fillRect(-w / 2, -h / 2, w, h);
        targetCtx.restore();
      } else {
        targetCtx.drawImage(img, -w / 2, -h / 2, w, h);
      }
    } else if (layer.type === 'text' && layer.text) {
      const fontSize = ((layer.fontSize || 12) * 4) * (layer.scale || 1.0);
      if ((layer.textStrokeWidth || 0) > 0) {
        this._drawStyledText(targetCtx, layer, pType, true);
      }

      if (pType === 'puff') {
        targetCtx.save();
        targetCtx.shadowColor = 'rgba(0, 0, 0, 0.45)';
        targetCtx.shadowBlur = 6;
        targetCtx.shadowOffsetY = 3;
        targetCtx.fillStyle = layer.textColor || '#000000';
        this._drawStyledText(targetCtx, layer, pType, false);
        targetCtx.shadowColor = 'rgba(255, 255, 255, 0.35)';
        targetCtx.shadowBlur = 2;
        targetCtx.shadowOffsetY = -1.5;
        this._drawStyledText(targetCtx, layer, pType, false);
        targetCtx.restore();
      } else if (pType === 'embroidery') {
        targetCtx.save();
        targetCtx.shadowColor = 'rgba(0, 0, 0, 0.38)';
        targetCtx.shadowBlur = 3;
        targetCtx.shadowOffsetY = 1.5;
        targetCtx.fillStyle = layer.textColor || '#000000';
        this._drawStyledText(targetCtx, layer, pType, false);
        targetCtx.restore();
      } else if (pType === 'metallic') {
        targetCtx.save();
        const textW = Math.max(200, (layer.text.length || 4) * fontSize * 0.65);
        const textGrad = targetCtx.createLinearGradient(-textW / 2, -fontSize / 2, textW / 2, fontSize / 2);
        textGrad.addColorStop(0, '#ffd700');
        textGrad.addColorStop(0.3, '#ffffff');
        textGrad.addColorStop(0.6, '#d4af37');
        textGrad.addColorStop(1, '#fff8dc');
        targetCtx.fillStyle = textGrad;
        targetCtx.shadowColor = 'rgba(212, 175, 55, 0.4)';
        targetCtx.shadowBlur = 5;
        this._drawStyledText(targetCtx, layer, pType, false);
        targetCtx.restore();
      } else if (pType === 'reflective') {
        targetCtx.save();
        const textW = Math.max(200, (layer.text.length || 4) * fontSize * 0.65);
        const refGrad = targetCtx.createLinearGradient(-textW / 2, -fontSize / 2, textW / 2, fontSize / 2);
        refGrad.addColorStop(0, '#cbd5e1');
        refGrad.addColorStop(0.5, '#ffffff');
        refGrad.addColorStop(1, '#e2e8f0');
        targetCtx.fillStyle = refGrad;
        targetCtx.shadowColor = 'rgba(255, 255, 255, 0.75)';
        targetCtx.shadowBlur = 10;
        this._drawStyledText(targetCtx, layer, pType, false);
        targetCtx.restore();
      } else if (pType === 'gloss') {
        targetCtx.save();
        targetCtx.shadowColor = 'rgba(0, 0, 0, 0.25)';
        targetCtx.shadowBlur = 4;
        targetCtx.shadowOffsetY = 2;
        targetCtx.fillStyle = layer.textColor || '#000000';
        this._drawStyledText(targetCtx, layer, pType, false);
        targetCtx.restore();
      } else {
        targetCtx.fillStyle = layer.textColor || '#000000';
        this._drawStyledText(targetCtx, layer, pType, false);
      }
    } else if (layer.type === 'shape') {
      const w = (layer.width || 300) * (layer.scale || 1.0);
      const h = (layer.height || (layer.shapeType === 'circle' ? w : 200)) * (layer.scale || 1.0);
      const shape = layer.shapeType || 'rectangle';
      const fill = layer.fillColor || '#ffffff';
      const stroke = layer.strokeColor || '#000000';
      const strokeW = (layer.strokeWidth || 0) * (layer.scale || 1.0);

      targetCtx.save();
      if (pType === 'metallic') {
        const g = targetCtx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
        g.addColorStop(0, '#ffd700');
        g.addColorStop(0.5, '#ffffff');
        g.addColorStop(1, '#d4af37');
        targetCtx.fillStyle = g;
      } else if (pType === 'reflective') {
        targetCtx.shadowColor = 'rgba(255,255,255,0.65)';
        targetCtx.shadowBlur = 10;
        targetCtx.fillStyle = '#e2e8f0';
      } else {
        targetCtx.fillStyle = fill;
        if (pType === 'puff') {
          targetCtx.shadowColor = 'rgba(0,0,0,0.4)';
          targetCtx.shadowBlur = 6;
          targetCtx.shadowOffsetY = 3;
        }
      }
      targetCtx.strokeStyle = stroke;
      targetCtx.lineWidth = strokeW;

      if (shape === 'rectangle') {
        targetCtx.beginPath();
        targetCtx.rect(-w / 2, -h / 2, w, h);
        targetCtx.fill();
        if (strokeW > 0) targetCtx.stroke();
      } else if (shape === 'circle') {
        targetCtx.beginPath();
        targetCtx.arc(0, 0, w / 2, 0, Math.PI * 2);
        targetCtx.fill();
        if (strokeW > 0) targetCtx.stroke();
      } else if (shape === 'star') {
        targetCtx.beginPath();
        const spikes = 5;
        const outerRadius = w / 2;
        const innerRadius = outerRadius * 0.45;
        let rot = (Math.PI / 2) * 3;
        const step = Math.PI / spikes;
        targetCtx.moveTo(0, -outerRadius);
        for (let i = 0; i < spikes; i++) {
          targetCtx.lineTo(Math.cos(rot) * outerRadius, Math.sin(rot) * outerRadius);
          rot += step;
          targetCtx.lineTo(Math.cos(rot) * innerRadius, Math.sin(rot) * innerRadius);
          rot += step;
        }
        targetCtx.lineTo(0, -outerRadius);
        targetCtx.closePath();
        targetCtx.fill();
        if (strokeW > 0) targetCtx.stroke();
      } else if (shape === 'triangle') {
        targetCtx.beginPath();
        targetCtx.moveTo(0, -h / 2);
        targetCtx.lineTo(w / 2, h / 2);
        targetCtx.lineTo(-w / 2, h / 2);
        targetCtx.closePath();
        targetCtx.fill();
        if (strokeW > 0) targetCtx.stroke();
      } else if (shape === 'badge') {
        targetCtx.beginPath();
        targetCtx.moveTo(0, -h / 2);
        targetCtx.lineTo(w / 2, -h / 3);
        targetCtx.lineTo(w / 2, h / 6);
        targetCtx.quadraticCurveTo(w / 2, h / 2, 0, h / 2);
        targetCtx.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 6);
        targetCtx.lineTo(-w / 2, -h / 3);
        targetCtx.closePath();
        targetCtx.fill();
        if (strokeW > 0) targetCtx.stroke();
      }
      targetCtx.restore();
    }
  }

  /**
   * Generates a high-resolution, print-ready isolated artwork PNG on transparent background
   * containing only the designs (front, back, or sleeves) without the garment background.
   */
  exportPrintReadyArtwork(side = 'front') {
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = this.logicalSize;
    exportCanvas.height = this.logicalSize;
    const expCtx = exportCanvas.getContext('2d');
    if (!expCtx) return null;

    expCtx.imageSmoothingEnabled = true;
    expCtx.imageSmoothingQuality = 'high';

    const sideLayers = this.layers.filter((l) => (l.side || 'front') === side);
    sideLayers.forEach((layer) => {
      this._renderLayerToContext(expCtx, layer, 1, false);
    });

    return exportCanvas.toDataURL('image/png');
  }

  dispose() {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this.listeners = [];
  }
}
