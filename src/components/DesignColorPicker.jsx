import React, { useMemo, useState, useRef, useEffect } from 'react';
import { Pipette, Sparkles, Check, X } from 'lucide-react';
import { extractColorsFromDesignLayers, samplePixelFromImage } from '../utils/designColorPicker';

export function DesignColorPicker({
  layers = [],
  garmentColor = '#ffffff',
  onSelectColor
}) {
  const imageLayers = useMemo(
    () => layers.filter((l) => l.type === 'image' && l.image),
    [layers]
  );

  const extractedColors = useMemo(
    () => extractColorsFromDesignLayers(layers, 8),
    [layers]
  );

  const [isSamplerOpen, setIsSamplerOpen] = useState(false);
  const [selectedImgIdx, setSelectedImgIdx] = useState(0);
  const [hoverHex, setHoverHex] = useState(null);
  const [isEyedropperBusy, setIsEyedropperBusy] = useState(false);
  const previewCanvasRef = useRef(null);

  const safeImgIdx = selectedImgIdx < imageLayers.length ? selectedImgIdx : 0;
  const activeImageLayer = imageLayers[safeImgIdx] || null;

  // Render active artwork onto crisp canvas so pixel sampling is exact regardless of aspect ratio
  useEffect(() => {
    if (!isSamplerOpen || !activeImageLayer?.image || !previewCanvasRef.current) return;
    const canvas = previewCanvasRef.current;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const img = activeImageLayer.image;
    const w = img.naturalWidth || img.width || 256;
    const h = img.naturalHeight || img.height || 256;
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
  }, [isSamplerOpen, activeImageLayer]);

  const sampleCanvasAtEvent = (e, shouldApply = false) => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const clientX = e.clientX ?? e.touches?.[0]?.clientX;
    const clientY = e.clientY ?? e.touches?.[0]?.clientY;
    if (clientX === undefined || clientY === undefined) return;

    const normX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const normY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const sampled = samplePixelFromImage(canvas, normX, normY);
    if (sampled && !sampled.isTransparent && sampled.hex) {
      setHoverHex(sampled.hex);
      if (shouldApply && onSelectColor) {
        onSelectColor(sampled.hex);
      }
    }
  };

  const handleScreenEyedropper = async () => {
    if (typeof window === 'undefined' || typeof window.EyeDropper !== 'function') return;
    setIsEyedropperBusy(true);
    try {
      const eyeDropper = new window.EyeDropper();
      const result = await eyeDropper.open();
      if (result?.sRGBHex && onSelectColor) {
        onSelectColor(result.sRGBHex);
      }
    } catch (e) {
      // User cancelled eyedropper cleanly
    } finally {
      setIsEyedropperBusy(false);
    }
  };

  const hasEyeDropperApi = typeof window !== 'undefined' && typeof window.EyeDropper === 'function';

  return (
    <div className="pt-2.5 border-t border-gray-100 dark:border-studio-800 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-[11px] font-bold text-gray-800 dark:text-studio-200 flex items-center gap-1.5">
          <Sparkles className="size-3 text-brand-600 dark:text-brand-accent" />
          <span>Pick from Design</span>
        </span>

        <div className="flex items-center gap-1">
          {imageLayers.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setHoverHex(null);
                setIsSamplerOpen((v) => !v);
              }}
              className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 border transition-all ${
                isSamplerOpen
                  ? 'bg-brand-500 text-white border-brand-500 shadow-xs'
                  : 'bg-gray-100 dark:bg-studio-800 hover:bg-gray-200 dark:hover:bg-studio-750 text-gray-800 dark:text-studio-200 border-gray-200 dark:border-studio-700'
              }`}
              title="Tap or click directly on your uploaded artwork to pick a garment color"
            >
              <Pipette className="size-3" />
              <span>{isSamplerOpen ? 'Hide' : 'Eyedropper'}</span>
            </button>
          )}

          {hasEyeDropperApi && (
            <button
              type="button"
              disabled={isEyedropperBusy}
              onClick={handleScreenEyedropper}
              className="px-2 py-1 rounded-lg text-[10px] font-bold bg-gray-100 dark:bg-studio-800 hover:bg-gray-200 dark:hover:bg-studio-750 text-gray-800 dark:text-studio-200 border border-gray-200 dark:border-studio-700 flex items-center gap-1 transition-all disabled:opacity-50"
              title="Sample any color directly from your screen"
            >
              <Pipette className="size-3 text-brand-600 dark:text-brand-400" />
              <span>Screen</span>
            </button>
          )}
        </div>
      </div>

      {/* Auto-extracted Design Palette Swatches */}
      {extractedColors.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {extractedColors.map((hex) => {
            const isSelected = garmentColor?.toLowerCase() === hex.toLowerCase();
            return (
              <button
                key={hex}
                type="button"
                onClick={() => onSelectColor && onSelectColor(hex)}
                className={`size-6 rounded-full border transition-all flex items-center justify-center ${
                  isSelected
                    ? 'border-brand-500 ring-2 ring-brand-500/40 scale-110'
                    : 'border-gray-300 dark:border-studio-600 hover:scale-110'
                }`}
                style={{ backgroundColor: hex }}
                title={`Match garment to design color ${hex.toUpperCase()}`}
              >
                {isSelected && (
                  <Check className="size-3 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]" />
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-[10px] text-gray-500 dark:text-studio-400">
          Upload an artwork or add text to pick matching garment colors directly from your design.
        </p>
      )}

      {/* Interactive Pixel Eyedropper on Uploaded Design */}
      {isSamplerOpen && activeImageLayer && (
        <div className="p-2 rounded-xl bg-gray-100 dark:bg-studio-850 border border-gray-200 dark:border-studio-700 space-y-2 animate-fadeIn">
          <div className="flex items-center justify-between text-[10px] font-bold text-gray-700 dark:text-studio-200">
            <span>Tap anywhere on design to pick color</span>
            <button
              type="button"
              onClick={() => setIsSamplerOpen(false)}
              className="text-gray-500 hover:text-gray-900 dark:text-studio-400 dark:hover:text-white p-0.5"
              title="Close color sampler"
            >
              <X className="size-3" />
            </button>
          </div>

          {imageLayers.length > 1 && (
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {imageLayers.map((l, idx) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setSelectedImgIdx(idx)}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${
                    idx === safeImgIdx
                      ? 'bg-brand-500 text-white'
                      : 'bg-white dark:bg-studio-800 text-gray-700 dark:text-studio-300 border border-gray-200 dark:border-studio-700'
                  }`}
                >
                  Graphic #{idx + 1}
                </button>
              ))}
            </div>
          )}

          <div
            className="relative w-full h-32 rounded-lg overflow-hidden border border-gray-300 dark:border-studio-700 flex items-center justify-center cursor-crosshair touch-none"
            style={{
              backgroundImage:
                'linear-gradient(45deg, #cbd5e1 25%, transparent 25%), linear-gradient(-45deg, #cbd5e1 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #cbd5e1 75%), linear-gradient(-45deg, transparent 75%, #cbd5e1 75%)',
              backgroundSize: '12px 12px',
              backgroundPosition: '0 0, 0 6px, 6px -6px, -6px 0'
            }}
          >
            <canvas
              ref={previewCanvasRef}
              onPointerMove={(e) => sampleCanvasAtEvent(e, false)}
              onPointerDown={(e) => sampleCanvasAtEvent(e, true)}
              className="max-w-full max-h-full object-contain cursor-crosshair"
            />
          </div>

          <div className="flex items-center justify-between text-[10px]">
            <span className="text-gray-600 dark:text-studio-400">
              {hoverHex ? 'Sampled color:' : 'Hover or tap a pixel above'}
            </span>
            <span className="flex items-center gap-1.5 font-mono font-bold text-gray-900 dark:text-white uppercase">
              <span
                className="size-3.5 rounded-full border border-gray-300 dark:border-studio-600 inline-block"
                style={{ backgroundColor: hoverHex || garmentColor }}
              />
              {hoverHex || garmentColor}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
