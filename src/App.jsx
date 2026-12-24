import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { Maximize2, Minimize2, CheckCircle, Shirt, Video, Move, Hand, ZoomIn, ZoomOut, Loader2, Film, StopCircle } from 'lucide-react';
import { LandingPage } from './components/LandingPage';
import { ProjectManager } from './utils/projectManager';

const SidebarLeft = lazy(() => import('./components/SidebarLeft').then((m) => ({ default: m.SidebarLeft })));
const PositionGuide = lazy(() => import('./components/PositionGuide').then((m) => ({ default: m.PositionGuide })));
const ExportPanel = lazy(() => import('./components/ExportPanel').then((m) => ({ default: m.ExportPanel })));
const ProductsCatalogModal = lazy(() => import('./components/ProductsCatalogModal').then((m) => ({ default: m.ProductsCatalogModal })));
const GetStartedModal = lazy(() => import('./components/GetStartedModal').then((m) => ({ default: m.GetStartedModal })));
const ProjectsModal = lazy(() => import('./components/ProjectsModal').then((m) => ({ default: m.ProjectsModal })));
const StaticGarmentView = lazy(() => import('./components/StaticGarmentView').then((m) => ({ default: m.StaticGarmentView })));
const HeaderNav = lazy(() => import('./components/HeaderNav').then((m) => ({ default: m.HeaderNav })));
const MobileBottomNav = lazy(() => import('./components/MobileBottomNav').then((m) => ({ default: m.MobileBottomNav })));

const garmentNameMap = {
  oversized_tee: 'Oversized Tee',
  hoodie: 'Oversized Hoodie'
};

export default function App() {
  const containerRef = useRef(null);
  const sceneManagerRef = useRef(null);
  const fileInputRef = useRef(null);
  const uploadTargetSideRef = useRef('front');
  const artworkCacheRef = useRef({});

  // URL search params support (e.g. ?garment=hoodie or ?page=studio or ?design=...)
  const initialParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
  
  let initialDesignPayload = null;
  try {
    const dParam = initialParams.get('design');
    if (dParam) {
      initialDesignPayload = JSON.parse(decodeURIComponent(atob(dParam)));
    }
  } catch (err) {
    console.warn('Could not decode design parameter:', err);
  }

  const rawGarment = initialDesignPayload?.g || initialParams.get('garment') || 'oversized_tee';
  const initialGarment = (rawGarment === 'hoodie') ? 'hoodie' : 'oversized_tee';
  const initialColor = initialDesignPayload?.c || '#ffffff';
  const initialPage = initialDesignPayload ? 'studio' : (initialParams.get('page') || (initialParams.get('garment') ? 'studio' : 'landing'));

  // App Page Route State ('landing' | 'studio')
  const [currentPage, setCurrentPage] = useState(initialPage);

  // Garment Blank Type State (Oversized T-Shirt Studio)
  const [garmentType, setGarmentType] = useState(initialGarment);
  const [viewMode, setViewMode] = useState('3d'); // '3d' | '2d'
  const [currentCamera, setCurrentCamera] = useState('front');
  const [isZoomed, setIsZoomed] = useState(false); // Default wide view per user request
  const [activeSide, setActiveSide] = useState('front');
  const [productsCatalogOpen, setProductsCatalogOpen] = useState(false);
  const [getStartedOpen, setGetStartedOpen] = useState(false);
  const [projectsModalOpen, setProjectsModalOpen] = useState(false);

  // Theme State ('dark' | 'light')
  const [theme, setTheme] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('vt_theme');
      if (saved) return saved;
    }
    return 'dark';
  });

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  // States matching GarmentsAddiction UI
  const [garmentColor, setGarmentColor] = useState(initialColor); // default clean white or shared color
  const [backdropMode, setBackdropMode] = useState(theme === 'light' ? 'light' : 'dark');
  const [lightingRig, setLightingRig] = useState('studio');
  const [lightingAngle, setLightingAngle] = useState(0);
  const [customBackground, setCustomBackground] = useState(null);
  const [backgroundBlur, setBackgroundBlur] = useState(0);
  const customBgImage = customBackground;

  const handleLightingRigChange = (rigId, angleDeg) => {
    const nextRig = rigId !== undefined ? rigId : lightingRig;
    const nextAngle = angleDeg !== undefined ? angleDeg : lightingAngle;
    setLightingRig(nextRig);
    setLightingAngle(nextAngle);
    if (sceneManagerRef.current && sceneManagerRef.current.setLightingRig) {
      sceneManagerRef.current.setLightingRig(nextRig, nextAngle);
    }
  };

  // Sync theme changes with DOM and backdrop
  useEffect(() => {
    if (typeof document !== 'undefined') {
      if (theme === 'dark') {
        document.documentElement.classList.add('dark');
        document.documentElement.classList.remove('light');
        setBackdropMode((prev) => (prev === 'custom' || prev === 'transparent' ? prev : 'dark'));
      } else {
        document.documentElement.classList.add('light');
        document.documentElement.classList.remove('dark');
        setBackdropMode((prev) => (prev === 'custom' || prev === 'transparent' ? prev : 'light'));
      }
      localStorage.setItem('vt_theme', theme);
    }
  }, [theme]);

  // Sync backdrop lighting with SceneManager
  useEffect(() => {
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setupLighting(backdropMode);
    }
  }, [backdropMode]);

  // Handle uploading custom background from device
  const handleCustomBackgroundUpload = (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      console.warn('Selected file is not an image');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = e.target.result;
      setCustomBackground(dataUrl);
      setBackdropMode('custom');
      if (sceneManagerRef.current) {
        sceneManagerRef.current.setCustomBackground(dataUrl, () => {
          if (sceneManagerRef.current) {
            sceneManagerRef.current.setupLighting('custom');
          }
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveCustomBackground = () => {
    setCustomBackground(null);
    const fallback = theme === 'light' ? 'light' : 'dark';
    setBackdropMode(fallback);
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setCustomBackground(null);
      sceneManagerRef.current.setupLighting(fallback);
    }
  };
  const [animationMode, setAnimationMode] = useState('static');
  const [walkSpeed, setWalkSpeed] = useState(1.0);
  const [cameraAnimationMode, setCameraAnimationMode] = useState('none'); // 'none' | 'rotate' | 'rotatezoom'
  const [acidWash, setAcidWash] = useState(0); // 0 to 1
  const [puffPrint, setPuffPrint] = useState(0); // 0 to 1
  const [interactionMode, setInteractionMode] = useState('orbit'); // 'orbit' | 'dragDesign'
  // Right Drawer Mode: 'design' (PositionGuide) | 'export' (ExportPanel) | null (closed)
  const [rightDrawerMode, setRightDrawerMode] = useState('design');
  const [exportTab, setExportTab] = useState('video');
  const positionGuideOpen = rightDrawerMode === 'design';
  const setPositionGuideOpen = (open) => {
    setRightDrawerMode(open ? 'design' : null);
  };
  const handleOpenExport = (tab = 'video') => {
    setExportTab(typeof tab === 'string' ? tab : 'video');
    setRightDrawerMode('export');
  };
  window.__HANDLE_OPEN_EXPORT__ = handleOpenExport;
  window.__SET_RIGHT_DRAWER_MODE__ = setRightDrawerMode;
  const [mobileFrameGuide, setMobileFrameGuide] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [loadProgress, setLoadProgress] = useState(0);
  window.__IS_LOADED__ = isLoaded;
  const [isGarmentLoading, setIsGarmentLoading] = useState(false);
  const [pendingGarmentType, setPendingGarmentType] = useState(null);
  const [designManager, setDesignManager] = useState(null);
  const [designGestureMode, setDesignGestureMode] = useState('move'); // 'move' | 'resize'

  const handleSetDesignGestureMode = (mode) => {
    setDesignGestureMode(mode);
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setDesignGestureMode(mode);
    }
  };

  // Global Asynchronous Video Export State (Persists across panel open/close)
  const [asyncExportState, setAsyncExportState] = useState({
    isRecording: false,
    progress: 0,
    elapsedSec: 0,
    duration: 5,
    status: 'idle', // 'idle' | 'recording' | 'complete' | 'error'
    fileName: null
  });

  // Auto-dismiss completed export toast after 4 seconds
  useEffect(() => {
    if (asyncExportState.status === 'complete') {
      const timer = setTimeout(() => {
        setAsyncExportState((prev) => ({ ...prev, status: 'idle' }));
      }, 4000);
      return () => clearTimeout(timer);
    }
  }, [asyncExportState.status]);

  // Initialize Three.js Scene strictly when entering 3D Studio (keeps Landing Page & Login instant!)
  useEffect(() => {
    if (currentPage !== 'studio' || !containerRef.current || sceneManagerRef.current) return;
    let cancelled = false;
    let createdSm = null;

    import('./three/SceneManager').then(({ SceneManager }) => {
      if (cancelled || !containerRef.current || sceneManagerRef.current) return;

      const sm = new SceneManager(
        containerRef.current,
        () => {
          setLoadProgress(100);
          setIsLoaded(true);
        },
        garmentType
      );
      createdSm = sm;

      sm.onLoadProgress = (pct) => {
        setLoadProgress(pct);
      };

      sm.onGarmentLoading = (loading, type) => {
        setIsGarmentLoading(loading);
        if (type) setPendingGarmentType(type);
        if (!loading) setPendingGarmentType(null);
      };

      sm.onTurntableAutoPause = () => {
        setAnimationMode('static');
      };

      sm.onDesignGestureModeChange = (mode) => {
        setDesignGestureMode(mode);
      };

      sm.onInteractionModeChange = (mode) => {
        setInteractionMode(mode);
      };

      sceneManagerRef.current = sm;
      window.__SCENE_MANAGER__ = sm;
      setDesignManager(sm.designManager);

      if (garmentColor) sm.setGarmentColor(garmentColor, true);
      if (customBackground) sm.setCustomBackground(customBackground);
      if (backdropMode) sm.setupLighting(backdropMode);
      if (lightingRig || lightingAngle) sm.setLightingRig?.(lightingRig, lightingAngle);
      if (animationMode) sm.setAnimationMode(animationMode);
      if (walkSpeed) sm.setWalkSpeed(walkSpeed);
      if (acidWash) sm.setAcidWash(acidWash);
      if (puffPrint) sm.setPuffPrint(puffPrint);

      // Restore shared design layers if URL contains design payload
      if (initialDesignPayload?.l && Array.isArray(initialDesignPayload.l)) {
        initialDesignPayload.l.forEach((item) => {
          if (item.t === 'text') {
            sm.designManager.addLayer({
              type: 'text',
              side: item.s || 'front',
              text: item.txt || 'CUSTOM TEXT',
              textColor: item.tc || '#000000',
              fontSize: item.fs || 12,
              fontFamily: item.ff || 'Roboto',
              x: item.x || (item.s === 'back' ? 1528 : 480),
              y: item.y || 920,
              scale: item.sc || 1.0,
              rotation: item.r || 0,
              opacity: item.op || 1.0,
              printType: item.pt || 'screen'
            });
          } else if (item.t === 'image' && item.img) {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
              sm.designManager.addLayer({
                type: 'image',
                side: item.s || 'front',
                image: img,
                x: item.x || (item.s === 'back' ? 1528 : 480),
                y: item.y || 920,
                scale: item.sc || 1.0,
                rotation: item.r || 0,
                opacity: item.op || 1.0,
                printType: item.pt || 'screen'
              });
            };
            img.src = item.img;
          }
        });
      }

      if (viewMode !== '3d') {
        sm.pause();
      }
    });

    return () => {
      cancelled = true;
      if (createdSm) {
        createdSm.dispose();
        sceneManagerRef.current = null;
        window.__SCENE_MANAGER__ = null;
        setDesignManager(null);
        setIsLoaded(false);
      }
    };
  }, [currentPage]);

  // Pause/resume WebGL rendering when switching between landing and studio, or changing viewMode
  useEffect(() => {
    if (!sceneManagerRef.current) return;
    if (currentPage === 'studio' && viewMode === '3d') {
      sceneManagerRef.current.resume();
      setTimeout(() => {
        sceneManagerRef.current?.handleResize();
      }, 40);
    } else {
      sceneManagerRef.current.pause();
    }
  }, [currentPage, viewMode]);

  // Pause WebGL rendering when browser tab is inactive/hidden to eliminate CPU/GPU drain
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (!sceneManagerRef.current) return;
      if (document.hidden) {
        sceneManagerRef.current.pause();
      } else if (currentPage === 'studio' && viewMode === '3d') {
        sceneManagerRef.current.resume();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [currentPage, viewMode]);

  // Global Keyboard Shortcuts (Undo/Redo & WCAG 2.1 AA Keyboard 3D Orbit Navigation)
  useEffect(() => {
    const handleKeyDown = (e) => {
      const activeTag = document.activeElement?.tagName?.toLowerCase();
      const isInput = activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select';

      // 1. Undo / Redo Shortcuts (Ctrl+Z, Cmd+Z, Ctrl+Y, Ctrl+Shift+Z)
      if ((e.ctrlKey || e.metaKey) && !isInput) {
        if (e.key === 'z' || e.key === 'Z') {
          e.preventDefault();
          if (e.shiftKey) {
            designManager?.redo?.();
          } else {
            designManager?.undo?.();
          }
          return;
        } else if (e.key === 'y' || e.key === 'Y') {
          e.preventDefault();
          designManager?.redo?.();
          return;
        }
      }

      // 2. WCAG 2.1 AA 15° Keyboard Orbit Controls for 3D Studio
      if (currentPage === 'studio' && viewMode === '3d' && sceneManagerRef.current && !isInput) {
        const controls = sceneManagerRef.current.controls;
        if (!controls) return;
        const ROTATE_STEP = (15 * Math.PI) / 180; // 15 degrees

        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          controls.rotateLeft(ROTATE_STEP);
          controls.update();
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          controls.rotateLeft(-ROTATE_STEP);
          controls.update();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          controls.rotateUp(ROTATE_STEP);
          controls.update();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          controls.rotateUp(-ROTATE_STEP);
          controls.update();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [designManager, currentPage, viewMode]);

  // Handlers
  const handleGarmentTypeChange = (type) => {
    if (type === garmentType) {
      if (sceneManagerRef.current) {
        sceneManagerRef.current.applyGarmentTypeVisibility();
        sceneManagerRef.current.updateDecalVisibility();
      }
      return;
    }
    setIsGarmentLoading(true);
    setPendingGarmentType(type);

    // Cache current garment's artwork before switching (Document 2 non-destructive UX)
    if (designManager) {
      artworkCacheRef.current[garmentType] = [...designManager.layers];
    }

    setGarmentType(type);
    setCurrentCamera('front');
    setIsZoomed(false);
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setGarmentType(type, () => {
        setIsGarmentLoading(false);
        setPendingGarmentType(null);
      });
      sceneManagerRef.current.setCameraPreset('front', false);
      sceneManagerRef.current.handleResize();
    } else {
      setTimeout(() => {
        setIsGarmentLoading(false);
        setPendingGarmentType(null);
      }, 300);
    }

    // Restore cached artwork for the new garment if previously customized;
    // otherwise preserve current artwork so uploaded graphics transfer across garment switches
    if (designManager) {
      const cached = artworkCacheRef.current[type];
      if (cached && cached.length > 0) {
        designManager.layers = [...cached];
        designManager.activeLayerId = cached[0]?.id || null;
        designManager.saveHistory();
        designManager.flush();
      }
    }
  };

  window.__SET_GARMENT_TYPE__ = handleGarmentTypeChange;
  window.__SET_VIEW_MODE__ = setViewMode;

  const handleSelectGarmentFromLanding = (type, color) => {
    const selectedType = (type === 'hoodie') ? 'hoodie' : 'oversized_tee';
    if (selectedType !== garmentType) {
      handleGarmentTypeChange(selectedType);
    } else if (sceneManagerRef.current) {
      sceneManagerRef.current.setGarmentType(selectedType, () => {
        setIsGarmentLoading(false);
        setPendingGarmentType(null);
      });
      sceneManagerRef.current.applyGarmentTypeVisibility();
      sceneManagerRef.current.updateDecalVisibility();
    }
    if (color) {
      handleGarmentColorChange(color);
    }
    setPositionGuideOpen(true);
    setRightDrawerMode('design');
    setCurrentCamera('front');
    setIsZoomed(false);
    setCurrentPage('studio');
  };
  window.__SELECT_GARMENT_FROM_LANDING__ = handleSelectGarmentFromLanding;
  window.__SET_CURRENT_PAGE__ = setCurrentPage;
  window.__SET_RIGHT_DRAWER_MODE__ = setRightDrawerMode;

  const handleResumeStudio = () => {
    setPositionGuideOpen(true);
    setRightDrawerMode('design');
    setCurrentCamera('front');
    setIsZoomed(false);
    setCurrentPage('studio');
    if (sceneManagerRef.current) {
      sceneManagerRef.current.resume();
      sceneManagerRef.current.applyGarmentTypeVisibility();
      sceneManagerRef.current.updateDecalVisibility();
      if (customBackground) {
        sceneManagerRef.current.setCustomBackground(customBackground);
      }
      sceneManagerRef.current.setupLighting(backdropMode);
    }
  };
  window.__RESUME_STUDIO__ = handleResumeStudio;

  const handleBackToLanding = () => {
    // Non-destructive: retain custom designs, background & colors in session so returning to studio keeps work intact
    if (designManager) {
      artworkCacheRef.current[garmentType] = [...designManager.layers];
    }
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setAnimationMode('static');
      sceneManagerRef.current.setCameraPreset('front', true);
    }
    setAnimationMode('static');
    setInteractionMode('orbit');
    setCurrentPage('landing');
  };
  window.__HANDLE_BACK_TO_LANDING__ = handleBackToLanding;

  const handleToggleZoom = async () => {
    const next = !isZoomed;
    setIsZoomed(next);
    if (sceneManagerRef.current) {
      await sceneManagerRef.current.setZoom(next);
    }
    return next;
  };

  const handleSetZoom = async (zoomed) => {
    const val = Boolean(zoomed);
    setIsZoomed(val);
    if (sceneManagerRef.current) {
      await sceneManagerRef.current.setZoom(val);
    }
    return val;
  };
  window.__TOGGLE_ZOOM__ = handleToggleZoom;
  window.__SET_ZOOM__ = handleSetZoom;
  window.__IS_ZOOMED__ = () => isZoomed;

  const handleZoomIn = () => {
    if (sceneManagerRef.current) {
      sceneManagerRef.current.zoomIn(2.0);
    }
  };

  const handleZoomOut = () => {
    if (sceneManagerRef.current) {
      sceneManagerRef.current.zoomOut(2.0);
    }
  };

  const [isComparisonMode, setIsComparisonMode] = useState(false);
  const [blackPreset, setBlackPreset] = useState({
    color: '#24272e',
    roughness: 0.85,
    metalness: 0.0,
    sheen: 1.0,
    sheenRoughness: 0.4,
    sheenColor: '#5a5f6e',
    normalScale: 0.8,
    rimIntensity: 2.5
  });

  const handleToggleComparison = (enabled) => {
    const next = typeof enabled === 'boolean' ? enabled : !isComparisonMode;
    setIsComparisonMode(next);
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setSideBySideComparison(next);
    }
  };

  const handleUpdateBlackPreset = (overrides) => {
    setBlackPreset((prev) => {
      const next = { ...prev, ...overrides };
      if (sceneManagerRef.current) {
        sceneManagerRef.current.updateBlackPreset(next);
      }
      return next;
    });
  };

  if (typeof window !== 'undefined') {
    window.__TOGGLE_COMPARISON__ = handleToggleComparison;
    window.__UPDATE_BLACK_PRESET__ = handleUpdateBlackPreset;
  }

  const handleGarmentColorChange = (hex) => {
    setGarmentColor(hex);
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setGarmentColor(hex);
    }
  };

  const handleAcidWashChange = (val) => {
    setAcidWash(val);
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setAcidWash(val);
    }
  };

  const handlePuffPrintChange = (val) => {
    setPuffPrint(val);
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setPuffPrint(val);
    }
  };

  const handleCameraAnimationModeChange = (mode) => {
    setCameraAnimationMode(mode);
    if (mode !== 'none') {
      // Requirement 4: When camera animation is activated, garment animation is set to static
      setAnimationMode('static');
      if (sceneManagerRef.current) {
        sceneManagerRef.current.setAnimationMode('static');
      }
    }
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setCameraAnimationMode(mode);
    }
  };

  const handleTriggerKnit = () => {
    if (sceneManagerRef.current) {
      sceneManagerRef.current.triggerKnitAnimation();
    }
  };

  const handleAnimationModeChange = (mode) => {
    const normalizedMode = (mode === 'walk') ? 'walking' : (mode === 'none') ? 'static' : (mode === 'wind') ? 'waves' : mode;
    setAnimationMode(normalizedMode);

    // Requirement 4: When animation is on, camera animation should be off.
    // Requirement 5: When static clicked, from the above menu bar, all animation, camera animation should be off.
    setCameraAnimationMode('none');
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setCameraAnimationMode('none');
      sceneManagerRef.current.setAnimationMode(normalizedMode);
    }
  };

  const handleWalkSpeedChange = (speed) => {
    setWalkSpeed(speed);
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setWalkSpeed(speed);
    }
  };

  const handleInteractionModeChange = (mode) => {
    setInteractionMode(mode);
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setInteractionMode(mode);
    }
  };

  const handleCameraChange = (view) => {
    if (view === 'zoom') {
      handleToggleZoom();
      return;
    }
    const targetSide = (view === 'chest') ? 'front' : view;
    setCurrentCamera(targetSide);
    if (targetSide === 'front' || targetSide === 'back') {
      setActiveSide(targetSide);
    }
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setCameraPreset(targetSide, isZoomed);
    }
  };

  const handleSideChange = (side) => {
    setActiveSide(side);
    setCurrentCamera(side);
    if (sceneManagerRef.current && viewMode === '3d') {
      sceneManagerRef.current.setCameraPreset(side, isZoomed);
    }
  };
  window.__SET_ACTIVE_SIDE__ = handleSideChange;

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen();
      setIsFullscreen(true);
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen();
        setIsFullscreen(false);
      }
    }
  };

  const handleTriggerUploadFront = () => {
    uploadTargetSideRef.current = 'front';
    handleCameraChange('front');
    fileInputRef.current?.click();
  };

  const handleTriggerUploadBack = () => {
    uploadTargetSideRef.current = 'back';
    handleCameraChange('back');
    fileInputRef.current?.click();
  };

  const handleTriggerUpload = (side = 'front') => {
    uploadTargetSideRef.current = typeof side === 'string' ? side : 'front';
    handleCameraChange(uploadTargetSideRef.current);
    fileInputRef.current?.click();
  };

  const handleGlobalFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file || !sceneManagerRef.current) return;

    // Security Check 1 (SEC-01): Enforce 15MB file size ceiling
    if (file.size > 15 * 1024 * 1024) {
      alert('File too large (Max 15MB allowed)');
      e.target.value = '';
      return;
    }

    // Security Check 2 (SEC-02): Restrict MIME types to safe raster formats
    const allowedTypes = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      alert('Invalid format. Please upload PNG, JPG, or WebP');
      e.target.value = '';
      return;
    }

    const targetSide = uploadTargetSideRef.current || 'front';
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const isHoodie = garmentType === 'hoodie' || garmentType === 'zip_hoodie';
        sceneManagerRef.current.designManager.addLayer({
          type: 'image',
          side: targetSide,
          image: img,
          x: isHoodie ? (targetSide === 'back' ? 416 : 430) : (targetSide === 'back' ? 1520 : 530),
          y: isHoodie ? (targetSide === 'back' ? 1530 : 730) : 800,
          scale: 1.0,
          rotation: 0,
          printType: 'screen'
        });
        setRightDrawerMode('design');
      };
      img.src = event.target.result;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSelectPresetBg = (url) => {
    setCustomBgImage(url);
    setBackdropMode('custom');
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setCustomBackgroundImage(url);
      sceneManagerRef.current.setupLighting('custom');
    }
  };

  const handleCustomBgUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      alert('Please select a valid image file (PNG, JPG, WebP).');
      return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target.result;
      setCustomBgImage(dataUrl);
      setBackdropMode('custom');
      if (sceneManagerRef.current) {
        sceneManagerRef.current.setCustomBackgroundImage(dataUrl);
        sceneManagerRef.current.setupLighting('custom');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRemoveCustomBg = () => {
    setCustomBgImage(null);
    setBackdropMode('dark');
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setCustomBackgroundImage(null);
      sceneManagerRef.current.setupLighting('dark');
    }
  };

  const handleSaveCurrentProject = () => {
    if (!sceneManagerRef.current) return null;
    const dm = sceneManagerRef.current.designManager;
    if (!dm) return null;
    let thumb = null;
    try {
      thumb = sceneManagerRef.current.captureSnapshot(320, 320, false);
    } catch (e) {
      console.warn('Could not generate project thumbnail:', e);
    }
    const saved = ProjectManager.saveProject({
      name: `${garmentNameMap[garmentType] || 'T-Shirt'} Design`,
      garmentType: garmentType,
      garmentColor: garmentColor,
      backdropMode: backdropMode,
      layers: dm.layers,
      thumbnail: thumb
    });
    return saved;
  };

  const handleLoadProject = (project) => {
    if (!project) return;
    if (project.garmentType) {
      handleGarmentTypeChange(project.garmentType);
    }
    if (project.garmentColor) {
      handleGarmentColorChange(project.garmentColor);
    }
    if (project.backdropMode) {
      setBackdropMode(project.backdropMode);
    }
    const dm = sceneManagerRef.current?.designManager;
    if (dm && Array.isArray(project.layers)) {
      dm.clearAll();
      project.layers.forEach((l) => {
        if (l.type === 'text') {
          dm.addLayer({
            type: 'text',
            side: l.side || 'front',
            text: l.text,
            textColor: l.textColor,
            fontSize: l.fontSize,
            fontFamily: l.fontFamily,
            x: l.x,
            y: l.y,
            scale: l.scale,
            rotation: l.rotation,
            opacity: l.opacity,
            printType: l.printType
          });
        } else if (l.type === 'shape') {
          dm.addLayer({
            type: 'shape',
            shapeType: l.shapeType,
            fillColor: l.fillColor,
            strokeColor: l.strokeColor,
            strokeWidth: l.strokeWidth,
            side: l.side || 'front',
            x: l.x,
            y: l.y,
            scale: l.scale,
            rotation: l.rotation,
            opacity: l.opacity,
            printType: l.printType
          });
        } else if (l.dataUrl || (l.image && typeof l.image === 'string')) {
          const img = new Image();
          img.onload = () => {
            dm.addLayer({
              type: 'image',
              side: l.side || 'front',
              image: img,
              x: l.x,
              y: l.y,
              scale: l.scale,
              rotation: l.rotation,
              opacity: l.opacity,
              printType: l.printType
            });
          };
          img.src = l.dataUrl || l.image;
        }
      });
    }
  };

  // Viewport background style
  const getBackdropClass = () => {
    if (backdropMode === 'dark') {
      return 'bg-[radial-gradient(ellipse_at_center,_#1f2229_0%,_#16181f_45%,_#0f1115_100%)]';
    } else if (backdropMode === 'light') {
      return 'bg-[#e5e7eb]';
    } else if (backdropMode === 'transparent') {
      return 'bg-[linear-gradient(45deg,#1b202c_25%,transparent_25%),linear-gradient(-45deg,#1b202c_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#1b202c_75%),linear-gradient(-45deg,transparent_75%,#1b202c_75%)] bg-[size:24px_24px] bg-[#0f1115]';
    } else if (backdropMode === 'custom') {
      return 'bg-[#121318] bg-cover bg-center bg-no-repeat';
    } else {
      return 'bg-[radial-gradient(ellipse_at_center,_#1f2229_0%,_#16181f_45%,_#0f1115_100%)]';
    }
  };

  // Ensure landing page has active scrollbar, and studio is locked to viewport
  useEffect(() => {
    if (currentPage === 'landing') {
      document.documentElement.style.overflowY = 'auto';
      document.body.style.overflowY = 'auto';
    } else {
      document.documentElement.style.overflowY = 'hidden';
      document.body.style.overflowY = 'hidden';
    }
  }, [currentPage]);

  return (
    <div
      className={`relative w-full ${currentPage === 'landing' ? 'min-h-screen' : 'h-screen w-screen overflow-hidden'} ${getBackdropClass()}`}
      style={backdropMode === 'custom' && customBgImage ? { backgroundImage: `url(${customBgImage})` } : undefined}
    >
      
      {/* Hidden Global File Input (SEC-02: Restricted to safe raster images) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleGlobalFileUpload}
        className="hidden"
      />

      {/* 1. Landing Page View (Default when loading the website) */}
      {currentPage === 'landing' && (
        <LandingPage
          onSelectGarment={handleSelectGarmentFromLanding}
          onResumeStudio={handleResumeStudio}
          hasActiveSession={Boolean(designManager?.layers?.length > 0 || customBackground || garmentColor !== '#ffffff' || garmentType !== 'regular_tee')}
          currentGarmentType={garmentType}
          onOpenPricing={() => setProductsCatalogOpen(true)}
          onOpenCatalog={() => setProductsCatalogOpen(true)}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      )}

      {/* Studio Viewport Background Layer (Studio Presets & Custom Device Background with Depth-of-Field Blur) */}
      {currentPage === 'studio' && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 pointer-events-none overflow-hidden transition-all duration-300 z-0 ${
            backdropMode !== 'custom' ? getBackdropClass() : 'bg-[#0f1115]'
          }`}
        >
          {backdropMode === 'custom' && customBackground && (
            <div
              className="absolute inset-0 bg-cover bg-center bg-no-repeat transition-all duration-300"
              style={{
                backgroundImage: `url(${customBackground})`,
                filter: backgroundBlur > 0 ? `blur(${backgroundBlur}px)` : 'none',
                transform: backgroundBlur > 0 ? 'scale(1.06)' : 'none'
              }}
            />
          )}
          {backdropMode === 'custom' && (
            <div className="absolute inset-0 bg-black/10 pointer-events-none" />
          )}
        </div>
      )}

      {/* 3D WebGL Canvas Viewport (Fixed to viewport bounds so initial allocation matches all devices equally) */}
      <div
        ref={containerRef}
        role="region"
        aria-label="Interactive 3D garment customization studio displaying active streetwear model"
        tabIndex={0}
        className={`fixed inset-0 w-full h-full cursor-grab active:cursor-grabbing z-0 focus:outline-none ${
          currentPage === 'studio' && viewMode === '3d' ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      />

      {/* 3D Viewport Mobile Touch Hint Pill & Drag Design HUD */}
      {currentPage === 'studio' && viewMode === '3d' && (
        <div className="md:hidden absolute top-18 left-1/2 -translate-x-1/2 select-none z-20 animate-fadeIn">
          {interactionMode === 'dragDesign' ? (
            <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-brand-600/95 backdrop-blur-md border border-brand-400/80 text-[11px] font-bold text-white shadow-xl">
              <Move className="size-3.5 animate-pulse shrink-0" />
              <span>Drag graphic to move • Pinch to resize</span>
              <button
                onClick={() => handleInteractionModeChange('orbit')}
                className="ml-1 px-2.5 py-0.5 rounded-full bg-black/40 hover:bg-black/60 text-[10px] font-extrabold uppercase tracking-wider text-white border border-white/20 transition-all pointer-events-auto"
                title="Exit to Orbit Mode"
              >
                Done
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-studio-900/80 backdrop-blur-md border border-studio-800 text-[10px] font-semibold text-studio-300 shadow-lg">
              <span className="size-1.5 rounded-full bg-emerald-400 animate-ping" />
              <span>Swipe to rotate • Pinch to zoom</span>
              <button
                onClick={() => handleInteractionModeChange('dragDesign')}
                className="ml-1.5 px-2 py-0.5 rounded-md bg-brand-500/25 hover:bg-brand-500/40 text-[10px] font-bold text-brand-300 border border-brand-500/40 transition-all pointer-events-auto flex items-center gap-1"
                title="Switch to Move Design Mode"
              >
                <Move className="size-2.5" />
                <span>Move Design</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Flat Studio View (Active when user chooses 2D mode in Studio) */}
      {currentPage === 'studio' && viewMode === '2d' && (
        <Suspense fallback={null}>
          <StaticGarmentView
            garmentType={garmentType}
            garmentColor={garmentColor}
            designManager={designManager}
            sceneManager={sceneManagerRef.current}
            onSwitchTo3D={() => setViewMode('3d')}
            backdropMode={backdropMode}
            customBackground={customBackground}
            customBgImage={customBackground}
            backgroundBlur={backgroundBlur}
            activeSide={activeSide}
            onSideChange={handleSideChange}
            theme={theme}
            onToggleTheme={toggleTheme}
            onOpenExport={handleOpenExport}
          />
        </Suspense>
      )}

      {/* Loading Overlay (Initial Studio Load with real progress across fast & slow networks) */}
      {currentPage === 'studio' && !isLoaded && (
        <div className="fixed inset-0 flex flex-col items-center justify-center bg-[#121318] z-50 text-white select-none px-6">
          <div className="size-12 rounded-full border-4 border-white/20 border-t-[#4f46e5] animate-spin mb-4" />
          <h2 className="text-base font-bold tracking-wide">
            Loading {garmentNameMap[garmentType] || '3D Garment'}... {loadProgress > 0 ? `${loadProgress}%` : ''}
          </h2>
          <p className="text-xs text-gray-400 mt-1">Preparing photorealistic streetwear model</p>
          <div className="w-56 h-1.5 bg-white/10 rounded-full overflow-hidden mt-4">
            <div
              className="h-full bg-gradient-to-r from-[#4f46e5] to-indigo-400 rounded-full transition-all duration-200"
              style={{ width: `${Math.max(8, loadProgress)}%` }}
            />
          </div>
        </div>
      )}

      {/* Garment Switching Loader Overlay */}
      {currentPage === 'studio' && isLoaded && isGarmentLoading && viewMode === '3d' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60 backdrop-blur-md z-40 text-white select-none pointer-events-auto transition-all duration-200">
          <div className="flex flex-col items-center bg-white/95 dark:bg-studio-900/95 border border-gray-200/90 dark:border-studio-700/80 px-8 py-6 rounded-3xl shadow-2xl backdrop-blur-xl max-w-sm mx-4 text-center animate-fadeIn">
            <div className="relative flex items-center justify-center mb-4">
              <div className="size-16 rounded-full border-3 border-gray-200 dark:border-studio-800 border-t-brand-500 border-r-indigo-500 animate-spin" />
              <div className="absolute size-9 rounded-full bg-gradient-to-tr from-brand-600 to-indigo-600 flex items-center justify-center text-white shadow-lg shadow-brand-500/30">
                <Shirt className="size-4 animate-pulse" />
              </div>
            </div>
            
            <div className="space-y-1">
              <h3 className="text-sm font-extrabold tracking-wide uppercase text-gray-900 dark:text-white flex items-center gap-2 justify-center">
                <span>Loading {garmentNameMap[pendingGarmentType || garmentType] || 'Garment'}</span>
                <span className="size-2 rounded-full bg-brand-500 animate-ping" />
              </h3>
              <p className="text-xs text-gray-500 dark:text-studio-400">
                Preparing photorealistic 3D model & fabrics...
              </p>
            </div>

            <div className="w-44 h-1.5 bg-gray-200 dark:bg-studio-800 rounded-full overflow-hidden mt-4">
              <div className="h-full bg-gradient-to-r from-brand-500 to-indigo-600 rounded-full w-full animate-pulse" />
            </div>
          </div>
        </div>
      )}

      {/* Studio UI Controls (Top Menu Bar, Sidebar, Position Guide) */}
      {currentPage === 'studio' && (
        <Suspense fallback={null}>
          {/* Top Menu Bar: Rotate, Design Drag, Camera Presets, Static / 360 Turntable - Strictly in 3D Mode */}
          {viewMode === '3d' && (
            <HeaderNav
              currentGarmentType={garmentType}
              onSelectGarment={handleGarmentTypeChange}
              onOpenProductsCatalog={() => setProductsCatalogOpen(true)}
              interactionMode={interactionMode}
              onInteractionModeChange={handleInteractionModeChange}
              currentCamera={currentCamera}
              onCameraChange={handleCameraChange}
              isZoomed={isZoomed}
              onToggleZoom={handleToggleZoom}
              onZoomIn={handleZoomIn}
              onZoomOut={handleZoomOut}
              animationMode={animationMode}
              onAnimationModeChange={handleAnimationModeChange}
              onToggleTurntable={() => handleAnimationModeChange(animationMode === 'turntable' ? 'static' : 'turntable')}
              cameraAnimationMode={cameraAnimationMode}
              positionGuideOpen={rightDrawerMode === 'design'}
              onTogglePositionGuide={() => setRightDrawerMode(rightDrawerMode === 'design' ? null : 'design')}
              onOpenExport={handleOpenExport}
              onOpenProjects={() => setProjectsModalOpen(true)}
              onBackToLanding={handleBackToLanding}
              isFullscreen={isFullscreen}
              onToggleFullscreen={toggleFullscreen}
              theme={theme}
              onToggleTheme={toggleTheme}
              onUndo={() => designManager?.undo?.()}
              onRedo={() => designManager?.redo?.()}
              canUndo={Boolean(designManager?.canUndo?.())}
              canRedo={Boolean(designManager?.canRedo?.())}
              backdropMode={backdropMode}
              onBackdropModeChange={setBackdropMode}
              customBackground={customBackground}
              onCustomBackgroundUpload={handleCustomBackgroundUpload}
              onRemoveCustomBackground={handleRemoveCustomBackground}
              backgroundBlur={backgroundBlur}
              onBackgroundBlurChange={setBackgroundBlur}
            />
          )}

          {/* Left Floating Menu */}
          <SidebarLeft
            onBackToLanding={handleBackToLanding}
            garmentColor={garmentColor}
            onGarmentColorChange={handleGarmentColorChange}
            isComparisonMode={isComparisonMode}
            onToggleComparison={handleToggleComparison}
            blackPreset={blackPreset}
            onUpdateBlackPreset={handleUpdateBlackPreset}
            backdropMode={backdropMode}
            onBackdropModeChange={setBackdropMode}
            lightingRig={lightingRig}
            lightingAngle={lightingAngle}
            onLightingRigChange={handleLightingRigChange}
            customBackground={customBackground}
            onCustomBackgroundUpload={handleCustomBackgroundUpload}
            onRemoveCustomBackground={handleRemoveCustomBackground}
            backgroundBlur={backgroundBlur}
            onBackgroundBlurChange={setBackgroundBlur}
            customBgImage={customBackground}
            onCustomBgUpload={handleCustomBgUpload}
            onRemoveCustomBg={handleRemoveCustomBg}
            onSelectPresetBg={handleSelectPresetBg}
            animationMode={animationMode}
            onAnimationModeChange={handleAnimationModeChange}
            walkSpeed={walkSpeed}
            onWalkSpeedChange={handleWalkSpeedChange}
            cameraAnimationMode={cameraAnimationMode}
            onCameraAnimationModeChange={handleCameraAnimationModeChange}
            acidWash={acidWash}
            onAcidWashChange={handleAcidWashChange}
            puffPrint={puffPrint}
            onPuffPrintChange={handlePuffPrintChange}
            onTriggerKnit={handleTriggerKnit}
            currentCamera={currentCamera}
            onCameraChange={handleCameraChange}
            isZoomed={isZoomed}
            onToggleZoom={handleToggleZoom}
            onOpenExport={handleOpenExport}
        onOpenPositionGuide={() => setRightDrawerMode(rightDrawerMode === 'design' ? null : 'design')}
        onTriggerUploadFront={handleTriggerUploadFront}
        onTriggerUploadBack={handleTriggerUploadBack}
        designManager={designManager}
        currentGarmentType={garmentType}
        onSelectGarment={handleGarmentTypeChange}
        onOpenProductsCatalog={() => setProductsCatalogOpen(true)}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        activeSide={activeSide}
        onSideChange={handleSideChange}
        isExportStudioOpen={rightDrawerMode === 'export'}
      />

      {/* Right Floating Position Guide (Design & Graphics Studio) */}
      <PositionGuide
        isOpen={rightDrawerMode === 'design'}
        onClose={() => setRightDrawerMode(null)}
        onOpenExport={handleOpenExport}
        designManager={designManager}
        currentGarmentType={garmentType}
        garmentColor={garmentColor}
        onGarmentColorChange={handleGarmentColorChange}
        selectedSide={activeSide}
        onSideChange={handleSideChange}
        onTriggerUpload={handleTriggerUpload}
        onTriggerUploadFront={handleTriggerUploadFront}
        onTriggerUploadBack={handleTriggerUploadBack}
        onCameraChange={handleCameraChange}
      />

      {/* Right Floating Export Panel (Background Worker lets you keep editing while exporting) */}
      <ExportPanel
        isOpen={rightDrawerMode === 'export'}
        onClose={() => setRightDrawerMode(null)}
        defaultTab={exportTab}
        sceneManager={sceneManagerRef.current}
        backdropMode={backdropMode}
        asyncExportState={asyncExportState}
        setAsyncExportState={setAsyncExportState}
      />

      {/* Non-Blocking Background Video Export Progress Pill (Studio Editing Remains 100% Unlocked) */}
      {asyncExportState.isRecording && (
        <div className="fixed top-16 sm:top-20 right-3 sm:right-6 z-40 w-[260px] sm:w-[290px] rounded-2xl bg-gray-950/92 dark:bg-[#12141a]/95 border border-brand-500/40 p-3.5 shadow-2xl backdrop-blur-md text-white animate-fadeIn select-none">
          <div className="flex items-center gap-3">
            {/* Circular Progress Indicator */}
            <div className="relative size-12 shrink-0 flex items-center justify-center">
              <svg className="size-full -rotate-90" viewBox="0 0 100 100">
                <circle
                  cx="50"
                  cy="50"
                  r="42"
                  className="stroke-white/15"
                  strokeWidth="8"
                  fill="none"
                />
                <circle
                  cx="50"
                  cy="50"
                  r="42"
                  className="stroke-brand-500 transition-all duration-200 ease-out"
                  strokeWidth="8"
                  strokeDasharray={264}
                  strokeDashoffset={264 - (264 * Math.min(100, Math.max(0, asyncExportState.progress || 0))) / 100}
                  strokeLinecap="round"
                  fill="none"
                />
              </svg>
              <span className="absolute text-[11px] font-black tracking-tight">
                {Math.round(asyncExportState.progress || 0)}%
              </span>
            </div>

            {/* Info & Live Elapsed Counter */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-white">
                <Film className="size-3.5 text-brand-400 animate-pulse shrink-0" />
                <span className="truncate">Capturing Live Video</span>
              </div>
              <div className="text-[10px] text-emerald-400 font-semibold mt-0.5 truncate">
                Recording your edits • Interact freely
              </div>
              <div className="text-[10px] font-mono text-gray-400 mt-0.5">
                {asyncExportState.elapsedSec.toFixed(1)}s / {asyncExportState.duration}s
              </div>
            </div>

            {/* Stop Early Button */}
            <button
              type="button"
              onClick={() => {
                if (window.__ACTIVE_VIDEO_RECORDER__) {
                  window.__ACTIVE_VIDEO_RECORDER__.stopEarly();
                }
              }}
              className="shrink-0 p-2 rounded-xl bg-red-500/20 hover:bg-red-500/35 border border-red-500/40 text-red-400 hover:text-red-300 transition-all active:scale-95"
              title="Finish & Download Early"
            >
              <StopCircle className="size-4" />
            </button>
          </div>
        </div>
      )}

      {/* Async Video Export Download Success Toast */}
      {asyncExportState.status === 'complete' && asyncExportState.fileName && (
        <div className="fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-50 flex items-center gap-2.5 bg-emerald-600 text-white px-4 py-2.5 rounded-2xl shadow-2xl animate-fadeIn">
          <CheckCircle className="size-4 shrink-0" />
          <div className="flex flex-col">
            <span className="text-xs font-bold leading-tight">Video Export Complete!</span>
            <span className="text-[10px] opacity-90 font-mono truncate max-w-[200px]">{asyncExportState.fileName}</span>
          </div>
        </div>
      )}

      {/* Dedicated Mobile Bottom Action Dock (Persistent across 3D and 2D Studio modes) */}
      {currentPage === 'studio' && (
        <MobileBottomNav
          interactionMode={interactionMode}
          onInteractionModeChange={handleInteractionModeChange}
          currentCamera={currentCamera}
          onCameraChange={handleCameraChange}
          isZoomed={isZoomed}
          onToggleZoom={handleToggleZoom}
          animationMode={animationMode}
          onAnimationModeChange={handleAnimationModeChange}
          rightDrawerMode={rightDrawerMode}
          onToggleDesignGuide={() => setRightDrawerMode(rightDrawerMode === 'design' ? null : 'design')}
          onOpenExport={handleOpenExport}
          garmentType={garmentType}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          selectedSide={activeSide}
          onSideChange={handleSideChange}
        />
      )}

      {/* On-Canvas Graphic Transform HUD (Active when in Drag Design mode in 3D Studio) */}
      {viewMode === '3d' && interactionMode === 'dragDesign' && designManager && (() => {
        const activeLayer = designManager.getActiveLayer() || designManager.layers[0];
        const currentScale = activeLayer ? (activeLayer.scale || 1.0) : 1.0;
        const currentScalePct = Math.round(currentScale * 100);

        return (
          <div id="graphic-transform-hud" className={`fixed ${rightDrawerMode === 'design' ? 'top-16 md:top-auto md:bottom-6' : 'bottom-[4.75rem] md:bottom-6'} left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-1.5 bg-white/95 dark:bg-studio-900/95 backdrop-blur-xl px-3.5 py-2.5 rounded-2xl border border-gray-200/90 dark:border-studio-700 shadow-2xl text-xs select-none animate-fadeIn max-w-[95vw]`}>
            <div className="flex items-center gap-2">
              {/* Mode Switch: Move vs Resize */}
              <div className="flex items-center p-0.5 bg-gray-100 dark:bg-studio-800 rounded-xl border border-gray-200 dark:border-studio-700/60 shrink-0">
                <button
                  type="button"
                  onClick={() => handleSetDesignGestureMode('move')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-all ${
                    designGestureMode === 'move'
                      ? 'bg-brand-500 text-white shadow-sm ring-1 ring-brand-400/40'
                      : 'text-gray-600 dark:text-studio-300 hover:text-black dark:hover:text-white'
                  }`}
                  title="Move Mode: Drag graphic directly on garment"
                >
                  <Move className="size-3.5" />
                  <span>Move</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSetDesignGestureMode('resize')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-all ${
                    designGestureMode === 'resize'
                      ? 'bg-emerald-600 text-white shadow-sm ring-1 ring-emerald-400/40'
                      : 'text-gray-600 dark:text-studio-300 hover:text-black dark:hover:text-white'
                  }`}
                  title="Resize Mode: Drag up/down on canvas or pinch to scale"
                >
                  <ZoomIn className="size-3.5" />
                  <span>Resize</span>
                </button>
              </div>

              {/* Graphic Size Steppers & Slider */}
              <div className="flex items-center gap-1.5 shrink-0 pl-1 border-l border-gray-200 dark:border-studio-700">
                <button
                  type="button"
                  onClick={() => {
                    if (activeLayer) {
                      const newScale = Math.max(0.15, currentScale - 0.1);
                      designManager.updateLayer(activeLayer.id, { scale: parseFloat(newScale.toFixed(2)) }, true);
                    }
                  }}
                  className="size-8 rounded-xl bg-gray-100 dark:bg-studio-800 hover:bg-gray-200 dark:hover:bg-studio-700 active:scale-95 flex items-center justify-center font-bold text-base text-gray-800 dark:text-white transition-all shadow-sm"
                  title="Decrease Graphic Size (-10%)"
                >
                  -
                </button>

                <input
                  type="range"
                  min="15"
                  max="300"
                  value={currentScalePct}
                  onChange={(e) => {
                    if (activeLayer) {
                      const newScale = parseInt(e.target.value) / 100;
                      designManager.updateLayer(activeLayer.id, { scale: newScale }, true);
                    }
                  }}
                  className="w-20 sm:w-28 accent-brand-500 cursor-pointer h-2 bg-gray-200 dark:bg-studio-700 rounded-lg"
                />

                <button
                  type="button"
                  onClick={() => {
                    if (activeLayer) {
                      const newScale = Math.min(3.5, currentScale + 0.1);
                      designManager.updateLayer(activeLayer.id, { scale: parseFloat(newScale.toFixed(2)) }, true);
                    }
                  }}
                  className="size-8 rounded-xl bg-gray-100 dark:bg-studio-800 hover:bg-gray-200 dark:hover:bg-studio-700 active:scale-95 flex items-center justify-center font-bold text-base text-gray-800 dark:text-white transition-all shadow-sm"
                  title="Increase Graphic Size (+10%)"
                >
                  +
                </button>

                <span className="text-xs font-mono font-bold text-brand-600 dark:text-brand-400 min-w-[42px] text-right">
                  {currentScalePct}%
                </span>
              </div>
            </div>

            {/* Interactive Gesture Hint Pill */}
            <div className="text-[10px] text-gray-500 dark:text-studio-400 flex items-center gap-1.5 font-medium">
              <span className="inline-block size-1.5 rounded-full bg-brand-500 animate-pulse" />
              <span>
                {designGestureMode === 'resize'
                  ? 'Resize Mode: Drag up/down or pinch to scale • Double-tap to Move'
                  : 'Move Mode: Drag graphic to reposition • Double-tap to Resize'}
              </span>
            </div>
          </div>
        );
      })()}
      </Suspense>
      )}

      {/* Products & Garment Blanks Catalog Modal */}
      {(productsCatalogOpen || getStartedOpen || projectsModalOpen) && (
        <Suspense fallback={null}>
          <ProductsCatalogModal
            isOpen={productsCatalogOpen}
            onClose={() => setProductsCatalogOpen(false)}
            currentGarmentType={garmentType}
            onSelectGarment={handleGarmentTypeChange}
            onGetStarted={() => setGetStartedOpen(true)}
          />

          <GetStartedModal
            isOpen={getStartedOpen}
            onClose={() => setGetStartedOpen(false)}
            currentGarmentType={garmentType}
            onSelectGarment={handleGarmentTypeChange}
            onTriggerUploadFront={handleTriggerUploadFront}
            onOpenCatalog={() => setProductsCatalogOpen(true)}
          />

          <ProjectsModal
            isOpen={projectsModalOpen}
            onClose={() => setProjectsModalOpen(false)}
            onLoadProject={handleLoadProject}
            onSaveCurrentProject={handleSaveCurrentProject}
            currentGarmentType={garmentType}
            currentGarmentColor={garmentColor}
          />
        </Suspense>
      )}

    </div>
  );
}
