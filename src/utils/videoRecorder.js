/**
 * CanvasVideoRecorder
 * Multi-threaded hardware video and screen recorder for GarmentsAddiction 3D Studio.
 *
 * Uses an independent Web Worker + OffscreenCanvas WebGL2 thread for Direct Canvas exports
 * so the user can continue editing graphics, colors, and the 3D garment concurrently on the main thread.
 * Falls back cleanly to direct/screen MediaRecorder capture if OffscreenCanvas Workers are unavailable.
 */
export class CanvasVideoRecorder {
  constructor(canvasOrSceneManager) {
    if (canvasOrSceneManager && canvasOrSceneManager.renderer) {
      this.sceneManager = canvasOrSceneManager;
      this.canvas = canvasOrSceneManager.renderer.domElement;
    } else {
      this.sceneManager = null;
      this.canvas = canvasOrSceneManager;
    }

    this.mediaRecorder = null;
    this.recordedChunks = [];
    this.isRecording = false;
    this.progressTimer = null;
    this.stopTimeout = null;
    this.safetyFinalizeTimeout = null;
    this._finalizePromise = null;
    this._onStopExtra = null;
    this.activeStream = null;
    this.activeWorker = null;
    this.isScreenCapture = false;
  }

  /**
   * Selects the highest quality supported MIME type for video recording.
   * Hardware-accelerated H.264/AVC and fast VP8 are prioritized before VP9.
   */
  static getSupportedMimeType(preferredFormat = 'mp4') {
    if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) {
      return '';
    }

    const mp4Candidates = [
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4;codecs=avc1.4D401F',
      'video/mp4;codecs=avc1.640028',
      'video/mp4;codecs=avc1',
      'video/mp4;codecs=h264',
      'video/mp4'
    ];
    for (const mime of mp4Candidates) {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    }

    const fallbackCandidates = [
      'video/webm;codecs=h264',
      'video/webm;codecs=vp8',
      'video/webm',
      'video/webm;codecs=vp9'
    ];
    for (const mime of fallbackCandidates) {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    }

    return '';
  }

  static getTargetDimensions(format, sceneWidth, sceneHeight) {
    if (format === 'mobile') return { width: 720, height: 1280 };
    if (format === 'square') return { width: 720, height: 720 };
    if (format === 'desktop') return { width: 1280, height: 720 };
    return {
      width: (Math.floor(sceneWidth || 1280) & ~1) || 720,
      height: (Math.floor(sceneHeight || 720) & ~1) || 720
    };
  }

  /**
   * Records a MediaStream using a unified MediaRecorder lifecycle.
   */
  _recordStream(
    stream,
    { durationSeconds, format, preferredFormat, isScreen, useManualProgress = true, onProgress, onCleanup }
  ) {
    this.activeStream = stream;
    this.isScreenCapture = isScreen;

    const [streamTrack] = stream.getVideoTracks();
    if (streamTrack) {
      streamTrack.addEventListener('ended', () => {
        this.stopEarly();
      });
    }

    return new Promise((resolve, reject) => {
      try {
        const bitrate = 4000000;
        const selectedMime = CanvasVideoRecorder.getSupportedMimeType(preferredFormat);
        const options = selectedMime
          ? { mimeType: selectedMime, videoBitsPerSecond: bitrate }
          : { videoBitsPerSecond: bitrate };

        this.recordedChunks = [];
        this.mediaRecorder = new MediaRecorder(stream, options);

        let screenWakeLock = null;
        if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
          navigator.wakeLock
            .request('screen')
            .then((lock) => {
              screenWakeLock = lock;
            })
            .catch(() => {});
        }

        const cleanup = () => {
          this.isRecording = false;
          this._onStopExtra = null;
          if (this.activeStream) {
            try {
              this.activeStream.getTracks().forEach((t) => t.stop());
            } catch (e) {}
            this.activeStream = null;
          }
          if (screenWakeLock) {
            screenWakeLock.release().catch(() => {});
            screenWakeLock = null;
          }
          if (this.progressTimer) {
            clearInterval(this.progressTimer);
            this.progressTimer = null;
          }
          if (this.stopTimeout) {
            clearTimeout(this.stopTimeout);
            this.stopTimeout = null;
          }
          if (this.safetyFinalizeTimeout) {
            clearTimeout(this.safetyFinalizeTimeout);
            this.safetyFinalizeTimeout = null;
          }
          if (onCleanup) onCleanup();
        };

        let isFinalized = false;
        const finalize = () => {
          if (isFinalized) return;
          isFinalized = true;
          cleanup();
          onProgress(100, durationSeconds);

          if (this.recordedChunks.length === 0) {
            reject(new Error('No video frames were captured. Please try again.'));
            return;
          }

          const mimeResult = selectedMime || this.mediaRecorder.mimeType || 'video/mp4';
          const blob = new Blob(this.recordedChunks, { type: mimeResult });
          const isMp4 = !mimeResult.includes('webm');
          resolve({ blob, mimeType: mimeResult, isMp4, format, durationSeconds, isScreenCapture: isScreen });
        };

        this._finalizePromise = finalize;

        this.mediaRecorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            this.recordedChunks.push(event.data);
          }
        };

        this.mediaRecorder.onstop = () => {
          finalize();
        };

        this.mediaRecorder.onerror = (err) => {
          cleanup();
          reject(err);
        };

        this.isRecording = true;
        const totalDurationMs = Math.max(1000, durationSeconds * 1000);
        const startTime = performance.now();

        if (useManualProgress) {
          this.progressTimer = setInterval(() => {
            if (!this.isRecording) {
              clearInterval(this.progressTimer);
              return;
            }
            const elapsedMs = performance.now() - startTime;
            const pct = Math.min(99, Math.round((elapsedMs / totalDurationMs) * 100));
            const sec = Math.min(durationSeconds, +(elapsedMs / 1000).toFixed(1));
            onProgress(pct, sec);
          }, 50);

          this.stopTimeout = setTimeout(() => {
            this.stopEarly();
          }, totalDurationMs);
        }

        this.mediaRecorder.start(1000);
      } catch (err) {
        this.isRecording = false;
        if (this.activeStream) {
          try {
            this.activeStream.getTracks().forEach((t) => t.stop());
          } catch (e) {}
          this.activeStream = null;
        }
        if (onCleanup) onCleanup();
        reject(err);
      }
    });
  }

  /**
   * Independent Web Worker + OffscreenCanvas export path.
   * Renders the exported video in a completely separate thread so main UI & live 3D Studio editing stay 100% responsive.
   */
  async _startWorkerExport({ fps, durationSeconds, format, motion, preferredFormat, onProgress }) {
    const snapshot = await this.sceneManager.getExportSnapshot();
    const { width, height } = CanvasVideoRecorder.getTargetDimensions(format, snapshot.width, snapshot.height);

    const hiddenCanvas = document.createElement('canvas');
    hiddenCanvas.width = width;
    hiddenCanvas.height = height;

    const bitmapCtx = hiddenCanvas.getContext('bitmaprenderer');
    const ctx2d = bitmapCtx ? null : hiddenCanvas.getContext('2d');
    if (!bitmapCtx && !ctx2d) {
      if (snapshot.designBitmap) snapshot.designBitmap.close();
      if (snapshot.customBgBitmap) snapshot.customBgBitmap.close();
      throw new Error('Could not create offscreen transfer canvas context.');
    }

    const drawBitmap = (bitmap) => {
      if (!bitmap) return;
      if (bitmapCtx) {
        bitmapCtx.transferFromImageBitmap(bitmap);
      } else if (ctx2d) {
        ctx2d.drawImage(bitmap, 0, 0, width, height);
        bitmap.close();
      }
    };

    const worker = new Worker(new URL('../workers/videoExportWorker.js', import.meta.url), { type: 'module' });
    this.activeWorker = worker;

    const terminateWorker = () => {
      if (this.sceneManager?.setBackgroundExporting) {
        this.sceneManager.setBackgroundExporting(false);
      }
      if (this.activeWorker) {
        try {
          this.activeWorker.postMessage({ type: 'STOP' });
        } catch (e) {}
        try {
          this.activeWorker.terminate();
        } catch (e) {}
        this.activeWorker = null;
      }
    };

    const isMobile =
      typeof window !== 'undefined' &&
      (window.innerWidth < 768 ||
        /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || ''));

    if (this.sceneManager?.setBackgroundExporting) {
      this.sceneManager.setBackgroundExporting(true);
    }

    // Wait for Worker WebGL2 scene & garment model to initialize before starting MediaRecorder clock
    await new Promise((resolve, reject) => {
      const initTimeout = setTimeout(() => {
        terminateWorker();
        reject(new Error('Background worker initialization timed out'));
      }, 15000);

      worker.onmessage = (e) => {
        const msg = e.data || {};
        if (msg.type === 'READY') {
          clearTimeout(initTimeout);
          if (msg.bitmap) drawBitmap(msg.bitmap);
          resolve();
        } else if (msg.type === 'ERROR') {
          clearTimeout(initTimeout);
          terminateWorker();
          reject(new Error(msg.error || 'Background worker error'));
        }
      };

      worker.onerror = (err) => {
        clearTimeout(initTimeout);
        terminateWorker();
        reject(new Error(err?.message || 'Worker execution error'));
      };

      const transferables = [snapshot.designBitmap, snapshot.customBgBitmap].filter(Boolean);
      worker.postMessage(
        { type: 'INIT', snapshot, width, height, fps, durationSeconds, motion, isMobile },
        transferables
      );
    });

    const stream = hiddenCanvas.captureStream(fps);
    this._onStopExtra = () => {
      terminateWorker();
    };

    worker.onmessage = (e) => {
      const msg = e.data || {};
      if (msg.type === 'FRAME') {
        if (msg.bitmap) drawBitmap(msg.bitmap);
        if (typeof msg.progress === 'number') {
          onProgress(msg.progress, msg.elapsedSec || 0);
        }
      } else if (msg.type === 'COMPLETE') {
        this.stopEarly();
      } else if (msg.type === 'ERROR') {
        console.warn('Worker export runtime error:', msg.error);
        this.stopEarly();
      }
    };

    const recordPromise = this._recordStream(stream, {
      durationSeconds,
      format,
      preferredFormat,
      isScreen: false,
      useManualProgress: false,
      onProgress,
      onCleanup: terminateWorker
    });

    // Safety hard-stop timer slightly past duration in case worker loop pauses
    this.stopTimeout = setTimeout(() => {
      this.stopEarly();
    }, Math.max(1000, durationSeconds * 1000) + 500);

    worker.postMessage({ type: 'START' });
    return recordPromise;
  }

  /**
   * Starts recording the 3D studio.
   * For Direct Canvas exports, automatically spawns an independent Web Worker thread so editing continues freely.
   */
  async startRecording(
    {
      fps = 30,
      durationSeconds = 5,
      format = 'desktop',
      motion = 'current',
      source = 'canvas',
      preferredFormat = 'mp4',
      backgroundColor = null,
      cropElement = null
    } = {},
    onProgress = () => {}
  ) {
    if (!this.canvas && !this.sceneManager) {
      throw new Error('Canvas or 3D scene is not available for video recording.');
    }

    const targetFps = Number(fps) || 30;
    let stream = null;
    let isScreen = false;

    // 1. Independent Worker Thread Path for Direct Canvas (allows concurrent editing without blocking!)
    const supportsWorkerExport =
      source === 'canvas' &&
      typeof Worker !== 'undefined' &&
      typeof OffscreenCanvas !== 'undefined' &&
      typeof createImageBitmap === 'function' &&
      this.sceneManager &&
      typeof this.sceneManager.getExportSnapshot === 'function';

    if (supportsWorkerExport) {
      try {
        return await this._startWorkerExport({
          fps: targetFps,
          durationSeconds,
          format,
          motion,
          preferredFormat,
          onProgress
        });
      } catch (workerErr) {
        console.warn('Independent worker video export unavailable, falling back to main canvas stream:', workerErr);
      }
    }

    // 2. Screen Recording via getDisplayMedia (if explicitly chosen)
    if (source === 'screen' && typeof navigator !== 'undefined' && navigator.mediaDevices?.getDisplayMedia) {
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            displaySurface: 'browser',
            frameRate: { ideal: targetFps, max: 60 },
            cursor: 'never'
          },
          audio: false,
          preferCurrentTab: true,
          selfBrowserSurface: 'include'
        });
        isScreen = true;

        const [videoTrack] = stream.getVideoTracks();
        const targetCropEl = cropElement || (this.sceneManager && this.sceneManager.container) || this.canvas;
        if (window.CropTarget && typeof CropTarget.fromElement === 'function' && videoTrack && typeof videoTrack.cropTo === 'function' && targetCropEl) {
          try {
            const cropTarget = await CropTarget.fromElement(targetCropEl);
            await videoTrack.cropTo(cropTarget);
          } catch (cropErr) {}
        }
      } catch (err) {
        if (err.name === 'NotAllowedError' || err.name === 'AbortError') {
          throw new Error('Screen recording permission was cancelled. You can grant permission or switch to Direct Canvas mode.');
        }
        console.warn('Screen recording displayMedia failed, attempting direct canvas stream:', err);
      }
    }

    // 3. Fallback Main-Canvas Path
    if (this.sceneManager && this.sceneManager.startVideoRecording) {
      this.sceneManager.startVideoRecording({
        fps: targetFps,
        durationSeconds,
        format,
        motion,
        backgroundColor,
        isScreenSource: isScreen
      });
    }

    if (!stream) {
      const captureCanvas =
        this.sceneManager && this.sceneManager.recordingCanvas
          ? this.sceneManager.recordingCanvas
          : this.canvas;

      if (captureCanvas && captureCanvas.captureStream) {
        stream = captureCanvas.captureStream(targetFps);
      }
    }

    if (!stream) {
      if (this.sceneManager && this.sceneManager.stopVideoRecording) {
        this.sceneManager.stopVideoRecording();
      }
      throw new Error('Browser does not support canvas or screen video capture.');
    }

    return this._recordStream(stream, {
      durationSeconds,
      format,
      preferredFormat,
      isScreen,
      useManualProgress: true,
      onProgress,
      onCleanup: () => {
        if (this.sceneManager && this.sceneManager.stopVideoRecording) {
          this.sceneManager.stopVideoRecording();
        }
      }
    });
  }

  stopEarly() {
    if (this.isRecording) {
      this.isRecording = false;

      if (this.progressTimer) {
        clearInterval(this.progressTimer);
        this.progressTimer = null;
      }
      if (this.stopTimeout) {
        clearTimeout(this.stopTimeout);
        this.stopTimeout = null;
      }
      if (this._onStopExtra) {
        try {
          this._onStopExtra();
        } catch (e) {}
      }
      if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
        try {
          this.mediaRecorder.stop();
        } catch (err) {}
      }

      // Safety finalization fallback if onstop event stalls on slow hardware
      this.safetyFinalizeTimeout = setTimeout(() => {
        if (typeof this._finalizePromise === 'function') {
          this._finalizePromise();
        }
      }, 5000);
    }
  }

  downloadBlob(blob, filename = 'garmentsaddiction-animation.mp4') {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    }, 250);
  }
}
