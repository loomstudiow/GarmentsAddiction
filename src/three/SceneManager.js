import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { CanvasDesignManager } from './CanvasDesignManager';
import { ApparelMeshBuilder } from './ApparelMesh';
import { getAssetUrl } from '../utils/assets';
import { getDarkenedInsideColor, applyInsideFabricShader, createStudioLights } from './fabricShader';

export { getDarkenedInsideColor };

if (typeof window !== 'undefined') {
  window.__THREE__ = THREE;
  // Enable Three.js in-memory cache for consistent, fast asset & texture reuse across devices
  THREE.Cache.enabled = true;
}




/**
 * Photorealistic 3D Scene Manager for GarmentsAddiction 3D Studio.
 */
export class SceneManager {
  constructor(canvasContainer, onLoaded = () => {}, initialGarmentType = 'oversized_tee') {
    this.container = canvasContainer;
    this.width = Math.max(canvasContainer.clientWidth || 0, (typeof window !== 'undefined' ? window.innerWidth : 800) || 800);
    this.height = Math.max(canvasContainer.clientHeight || 0, (typeof window !== 'undefined' ? window.innerHeight : 600) || 600);
    this.onLoaded = onLoaded;
    this.onLoadProgress = null;
    this.loadProgress = 0;
    this.isPaused = false;
    this.renderFramesRemaining = 60;
    this.isBackgroundExporting = false;
    this._lastBgExportRenderTime = 0;

    const isMobile = typeof window !== 'undefined' && (
      window.innerWidth < 768 ||
      /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || '')
    );
    this.isMobileDevice = isMobile;

    // 1. Renderer (Disable heavy 4x MSAA tile resolve on mobile GPUs while keeping crisp pixel density)
    this.renderer = new THREE.WebGLRenderer({
      antialias: !isMobile,
      preserveDrawingBuffer: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setSize(this.width, this.height);
    this.unifiedMaxPixelRatio = isMobile ? 1.25 : 1.5;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.unifiedMaxPixelRatio));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.style.touchAction = 'none';
    this.container.appendChild(this.renderer.domElement);

    // 2. Scene
    this.scene = new THREE.Scene();

    // 3. Camera (Default to Zoom view for instant close-up inspection)
    this.camera = new THREE.PerspectiveCamera(42, this.width / this.height, 0.1, 100);
    this.camera.position.set(0, 0.75, 14.2);

    // 4. Orbit Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    const isMobilePortrait = typeof window !== 'undefined' && window.innerWidth < 768;
    this.controls.minDistance = isMobilePortrait ? 6.5 : 5.0;
    this.controls.maxDistance = 38;
    this.controls.target.set(0, 0.75, 0);
    this.controls.addEventListener('change', () => {
      this.markNeedsRender(6);
    });

    // Auto-pause turntable spin on canvas touch/pointer interaction to eliminate rotation fight
    this.onTurntableAutoPause = null;
    this.handleCanvasPointerDown = () => {
      this.markNeedsRender(45);
      if (this.animationMode === 'turntable') {
        this.setAnimationMode('static');
        if (this.onTurntableAutoPause) {
          this.onTurntableAutoPause();
        }
      }
    };
    this.renderer.domElement.addEventListener('pointerdown', this.handleCanvasPointerDown, { passive: true });
    this.renderer.domElement.addEventListener('wheel', () => this.markNeedsRender(30), { passive: true });

    // Zoom state (independent toggle: default wide/unzoomed per user request)
    this.isZoomed = false;
    this.currentCameraView = 'front';

    // 5. Canvas Design Manager (Mipmapped dynamic texture with cached base weave)
    this.designManager = new CanvasDesignManager('#ffffff');
    this.designManager.setGarmentType(initialGarmentType);
    this.designManager.subscribe(() => {
      this.updateDecalVisibility();
      this.markNeedsRender(8);
    });

    // 6. 3D Model references & animations
    this.tshirtPivot = null;
    this.tshirtStatic = null;
    this.tshirtOversizedGeometry = null;
    this.tshirtRegularGeometry = null;
    this.tshirtWaves = null;
    this.tshirtWalking = null;
    this.mixer = null;
    this.actions = {};
    this.animationMode = 'static'; // 'static' | 'waves' | 'walking' | 'turntable'
    this.turntableSpeed = 0.8;

    // Apparel styling & fit options
    this.garmentType = initialGarmentType;
    this.attachmentsGroup = null;
    this.garmentColor = '#ffffff';
    this.currentColor = new THREE.Color(this.garmentColor);
    this.currentSheenColor = new THREE.Color('#5a5f6e');
    this.currentRoughness = 0.98;
    this.currentSheen = 0.15;
    this.currentSheenRoughness = 0.75;
    this.currentNormalScale = 0.22;
    this.acidWash = 0.0;
    this.puffPrint = 0.0;
    this.onGarmentLoading = null;

    // Custom background from device
    this.backdropMode = 'dark';
    this.customBackground = null;
    this.customBackgroundTexture = null;
    this.customBackgroundImage = null;

    // On-demand model loading status
    this.modelsLoading = {
      tshirt: false,
      tshirtAnimations: false,
      regular_tee: false,
      hoodie: false,
      pants: false,
      cap: false
    };
    this.modelsLoaded = {
      tshirt: false,
      tshirtAnimations: false,
      regular_tee: false,
      hoodie: false,
      pants: false,
      cap: false
    };
    this.tshirtCallbacks = [];
    this.tshirtAnimationCallbacks = [];
    this.regularTeeCallbacks = [];
    this.hoodieCallbacks = [];

    // Authentic Regular T-shirt 3D Model
    this.regularTeeRoot = null;
    this.regularTeeMesh = null;
    this.regularTeeMaterial = null;
    this.regularTeeDecalsGroup = null;

    // Real 3D Garment Models (Hoodie GLB)
    this.realHoodieRoot = null;
    this.hoodieDecalMeshFront = null;
    this.hoodieDecalMeshBack = null;
    this.hoodieDecalsGroup = null;
    this.hoodieMixer = null;
    this.hoodieWalkAction = null;
    this.hoodieIdleAction = null;
    this.hoodieWalkClip = null;
    this.hoodieIdleClip = null;
    this.hoodieSpine2Bone = null;
    this.hoodieSpine2M0 = null;
    this.hoodieInvSpine2M0 = null;
    this.tempScale = new THREE.Vector3();
    this.invRealHoodieRootMatrix = new THREE.Matrix4();
    this.currentSpine2LocalMatrix = new THREE.Matrix4();
    this.hoodieDeltaMatrix = new THREE.Matrix4();
    this.hoodieFabricMaterial = null;
    this.pantsDecalMeshThigh = null;
    this.pantsDecalMeshPocket = null;
    this.capDecalMeshFront = null;

    // Camera animation mode: 'none' | 'rotate' | 'rotatezoom'
    this.cameraAnimationMode = 'none';
    this.cameraAngle = 0;
    this.cameraZoomTime = 0;

    // Video recording state & deterministic showcase engine
    this.isRecordingVideo = false;
    this.recordingMotion = 'showcase360';
    this.recordingDuration = 5;
    this.recordingAngularSpeed = 0;
    this.recordingElapsedSec = 0;
    this.onRecordingFrame = null;
    this.preRecordState = null;

    // Material Presets calibrated for soft matte textile finish
    this.blackPreset = {
      color: '#24272e',
      roughness: 0.98,
      metalness: 0.0,
      sheen: 0.15,
      sheenRoughness: 0.75,
      sheenColor: '#3a3a40',
      normalScale: 0.22,
      rimIntensity: 1.2
    };
    this.bluePreset = {
      color: '#192848',
      roughness: 0.98,
      metalness: 0.0,
      sheen: 0.15,
      sheenRoughness: 0.75,
      sheenColor: '#304060',
      normalScale: 0.22
    };
    this.defaultPreset = {
      roughness: 0.98,
      metalness: 0.0,
      sheen: 0.15,
      sheenRoughness: 0.75,
      normalScale: 0.22
    };
    this.targetMaterialProps = null;

    // Contact shadow & Side-by-side comparison state
    this.contactShadow = null;
    this.comparisonContactShadow = null;
    this.isSideBySideComparison = false;
    this.comparisonShirtMesh = null;
    this.comparisonShirtMaterial = null;
    this.savedCameraState = null;

    // Fit state for t-shirt family (oversized vs regular)
    this.currentTshirtFit = (initialGarmentType === 'regular_tee') ? 'regular' : 'oversized';
    this._hasAppliedFit = false;
    this.originalTshirtStaticPositions = null;
    this.originalTshirtStaticNormals = null;
    this.originalTshirtWavesPositions = null;
    this.originalTshirtWavesNormals = null;
    this.originalTshirtWalkingPositions = null;
    this.originalTshirtWalkingNormals = null;

    // Custom background image from device
    this.customBgImage = null;
    this.customBgTexture = null;

    // 7. Lighting
    this.lights = {};
    this.setupLighting('studio');

    // 8. Materials & Procedural Attachments (instant synchronous setup)
    this.hasTriggeredLoaded = false;
    this.initMaterials();
    this.setupGarmentAttachments();
    this.setupContactShadow();

    // 9. Load ONLY the active garment model on demand (avoid downloading unused models upfront)
    this.ensureGarmentModelLoaded(this.garmentType);

    // Network-error recovery fallback (25s): keeps loader visible with progress on slow mobile 4G networks
    this._loadFallbackTimer = setTimeout(() => {
      this.triggerLoadedIfReady(true);
    }, 25000);

    // Loop
    this.clock = new THREE.Clock();
    this.isDisposed = false;
    this.animFrameId = null;

    this.handleResize = this.handleResize.bind(this);
    window.addEventListener('resize', this.handleResize);

    this.setupInteractions();

    this.animate = this.animate.bind(this);
    this.animFrameId = requestAnimationFrame(this.animate);

    // Global debugging hook for inspecting meshes in console
    if (typeof window !== 'undefined') {
      window.__SCENE_MANAGER__ = this;
      window.__INSPECT_SCENE_MESHES__ = (label) => this.inspectSceneMeshes(label);
      window.__AUDIT_SCENE_MATERIALS__ = () => this.auditSceneMaterialsAndStrayPieces();
      window.__TOGGLE_COMPARISON__ = (enable) => this.setSideBySideComparison(enable);
      window.__UPDATE_BLACK_PRESET__ = (overrides) => this.updateBlackPreset(overrides);
      window.__BLACK_PRESET__ = this.blackPreset;
    }
  }

  initMaterials() {
    // Texture maps (mark render dirty on async completion for idle-skipping loop)
    const onTexReady = () => this.markNeedsRender(4);
    const textureLoader = new THREE.TextureLoader();
    const normalMap = textureLoader.load(getAssetUrl('/models/normaldetailsv2.jpg'), onTexReady);
    normalMap.wrapS = THREE.ClampToEdgeWrapping;
    normalMap.wrapT = THREE.ClampToEdgeWrapping;
    normalMap.flipY = false;

    // Authentic woven cotton micro-normal map for realistic textile drape & specular response
    const fabricMicroNormalMap = textureLoader.load(getAssetUrl('/models/NormalFabric.png'), onTexReady);
    fabricMicroNormalMap.wrapS = THREE.RepeatWrapping;
    fabricMicroNormalMap.wrapT = THREE.RepeatWrapping;
    fabricMicroNormalMap.repeat.set(36, 36);

    const aoTexture = textureLoader.load(getAssetUrl('/models/ao_tshirt_outside.jpg'), onTexReady);
    aoTexture.flipY = false;

    const maxAniso = Math.min(this.renderer ? this.renderer.capabilities.getMaxAnisotropy() : 4, 4);
    normalMap.anisotropy = maxAniso;
    fabricMicroNormalMap.anisotropy = maxAniso;
    aoTexture.anisotropy = maxAniso;
    aoTexture.colorSpace = THREE.LinearSRGBColorSpace;
    if (this.designManager.texture) {
      this.designManager.texture.anisotropy = maxAniso;
      this.designManager.texture.colorSpace = THREE.SRGBColorSpace;
    }
    if (this.designManager.decalTexture) {
      this.designManager.decalTexture.anisotropy = maxAniso;
      this.designManager.decalTexture.colorSpace = THREE.SRGBColorSpace;
    }

    this.fabricMicroNormalMap = fabricMicroNormalMap;

    // Load Studio HDR environment map for authentic studio reflections and balanced contrast
    if (this.renderer) {
      try {
        const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
        pmremGenerator.compileEquirectangularShader();
        const rgbeLoader = new RGBELoader();
        rgbeLoader.load(
          getAssetUrl('/models/studio_env.hdr'),
          (hdrTexture) => {
            const envMap = pmremGenerator.fromEquirectangular(hdrTexture).texture;
            this.scene.environment = envMap;
            hdrTexture.dispose();
            pmremGenerator.dispose();
            this.markNeedsRender(4);
          },
          undefined,
          (err) => {
            console.warn('Studio HDR environment fallback to standard studio lighting:', err);
          }
        );
      } catch (e) {
        console.warn('HDR environment init note:', e);
      }
    }

    this.jerseyNormalMap = normalMap;
    this.aoTexture = aoTexture;

    // Clean, photorealistic soft matte cotton cloth material with dynamic canvas
    this.shirtMaterial = new THREE.MeshPhysicalMaterial({
      map: this.designManager.texture,
      color: new THREE.Color(0xffffff),
      roughness: 0.94,
      metalness: 0.0,
      sheen: 0.95,
      sheenRoughness: 0.48,
      specularIntensity: 0.18,
      clearcoat: 0.0,
      normalMap: normalMap,
      normalScale: new THREE.Vector2(0.35, 0.35),
      aoMap: aoTexture,
      aoMapIntensity: 0.55,
      side: THREE.DoubleSide
    });
    applyInsideFabricShader(this.shirtMaterial, () => this.garmentColor, null, fabricMicroNormalMap);

    this.fabricMaterial = new THREE.MeshPhysicalMaterial({
      map: this.designManager.texture,
      color: new THREE.Color(0xffffff),
      roughness: 0.94,
      metalness: 0.0,
      sheen: 0.95,
      sheenRoughness: 0.48,
      specularIntensity: 0.18,
      clearcoat: 0.0,
      normalMap: normalMap,
      normalScale: new THREE.Vector2(0.35, 0.35),
      aoMap: aoTexture,
      aoMapIntensity: 0.55,
      side: THREE.DoubleSide
    });
    applyInsideFabricShader(this.fabricMaterial, () => this.garmentColor, null, fabricMicroNormalMap);

    this.setGarmentColor(this.garmentColor, true);

    // Soft matte screen-print ink finish on decals (zero gloss/shine)
    this.decalMaterial = new THREE.MeshStandardMaterial({
      map: this.designManager.decalTexture,
      roughness: 0.98,
      metalness: 0.0,
      normalMap: normalMap,
      normalScale: new THREE.Vector2(0.18, 0.18),
      side: THREE.FrontSide,
      transparent: true,
      opacity: 1.0,
      alphaTest: 0.005,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -8.0,
      polygonOffsetUnits: -8.0
    });
  }

  markNeedsRender(frames = 8) {
    this.renderFramesRemaining = Math.max(this.renderFramesRemaining || 0, frames);
  }

  setBackgroundExporting(active) {
    this.isBackgroundExporting = Boolean(active);
    this._lastBgExportRenderTime = 0;
  }

  triggerLoadedIfReady(force = false) {
    if (this.hasTriggeredLoaded) return;
    const ready = force || this.isGarmentModelLoaded(this.garmentType);

    if (ready) {
      this.hasTriggeredLoaded = true;
      if (this._loadFallbackTimer) {
        clearTimeout(this._loadFallbackTimer);
        this._loadFallbackTimer = null;
      }
      this.loadProgress = 100;
      if (this.onLoadProgress) {
        this.onLoadProgress(100);
      }
      this.markNeedsRender(12);
      if (this.onLoaded) {
        this.onLoaded();
      }
    }
  }

  getGarmentFamily(type) {
    const t = type || this.garmentType || 'regular_tee';
    if (t === 'regular_tee') return 'regular_tee';
    if (t === 'hoodie' || t === 'zip_hoodie') return 'hoodie';
    return 'tshirt';
  }

  isGarmentModelLoaded(type) {
    const family = this.getGarmentFamily(type);
    return !!this.modelsLoaded[family];
  }

  ensureGarmentModelLoaded(type, onComplete) {
    const family = this.getGarmentFamily(type);
    if (this.modelsLoaded[family]) {
      if (onComplete) onComplete();
      return;
    }

    if (family === 'hoodie') {
      this.loadHoodieModel(() => {
        this.applyGarmentTypeVisibility();
        this.triggerLoadedIfReady();
        if (onComplete) onComplete();
      });
    } else if (family === 'regular_tee') {
      this.loadRegularTeeModel(() => {
        this.applyGarmentTypeVisibility();
        this.triggerLoadedIfReady();
        if (onComplete) onComplete();
      });
    } else {
      this.loadTshirtModel(() => {
        this.applyGarmentTypeVisibility();
        this.triggerLoadedIfReady();
        if (onComplete) onComplete();
      });
    }
  }

  scheduleBackgroundPreloading() {
    // Heavy models load strictly on-demand when selected to avoid network and CPU strain
  }

  preloadAllGarmentModels() {
    this.scheduleBackgroundPreloading();
  }

  createDracoGLTFLoader() {
    const dracoLoader = new DRACOLoader();
    const dracoPath = getAssetUrl('/draco/gltf/').split('?')[0].replace(/\/+$/, '') + '/';
    dracoLoader.setDecoderPath(dracoPath);
    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(dracoLoader);
    return gltfLoader;
  }

  configureTshirtMesh(mesh, { position, rotation, scale, visible }) {
    if (!mesh) return;
    if (mesh.geometry && mesh.geometry.attributes.uv && !mesh.geometry.attributes.uv2) {
      mesh.geometry.attributes.uv2 = mesh.geometry.attributes.uv;
    }
    mesh.material = this.shirtMaterial;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.position.set(...position);
    mesh.rotation.set(...rotation);
    mesh.scale.set(...scale);
    mesh.visible = visible;
  }

  loadModel(onDone) {
    return this.loadTshirtModel(onDone);
  }

  loadTshirtModel(onDone) {
    if (this.modelsLoaded.tshirt) {
      if (onDone) onDone();
      return;
    }
    if (this.modelsLoading.tshirt) {
      if (onDone) this.tshirtCallbacks.push(onDone);
      return;
    }
    this.modelsLoading.tshirt = true;
    if (onDone) this.tshirtCallbacks.push(onDone);

    const loader = this.createDracoGLTFLoader();
    loader.load(
      getAssetUrl('/models/tshirt-static.glb'),
      (gltf) => {
        this.gltfScene = gltf.scene;

        this.tshirtStatic = gltf.scene.getObjectByName('tshirt_static');
        this.tshirtPivot = gltf.scene.getObjectByName('tshirt_pivot') || gltf.scene;
        if (this.tshirtPivot) {
          this.tshirtPivot.position.set(0, 0, 0);
          this.tshirtPivot.scale.set(1, 1, 1);
        }

        // 1. Static T-shirt model (millimeter coords, rotated 90deg X, scale 0.01)
        if (this.tshirtStatic) {
          this.configureTshirtMesh(this.tshirtStatic, {
            position: [0, -0.427445, 0],
            rotation: [Math.PI / 2, 0, 0],
            scale: [0.01, 0.01, 0.01],
            visible: true
          });

          // Reuse static geometry reference directly without duplicating 62k vertices in mobile RAM
          if (this.tshirtStatic.geometry) {
            this.tshirtOversizedGeometry = this.tshirtStatic.geometry;
            this.tshirtRegularGeometry = this.tshirtStatic.geometry;
          }
        }

        this.scene.add(gltf.scene);
        this.modelsLoaded.tshirt = true;
        this.modelsLoading.tshirt = false;
        this.setAnimationMode(this.animationMode);
        this.applyGarmentTypeVisibility();
        this.triggerLoadedIfReady();
        this.auditSceneMaterialsAndStrayPieces();
        this.inspectSceneMeshes('T-shirt Static Model Loaded: ' + this.garmentType);

        const cbs = [...this.tshirtCallbacks];
        this.tshirtCallbacks = [];
        cbs.forEach(cb => cb());
      },
      (xhr) => {
        if (xhr && xhr.lengthComputable && xhr.total > 0) {
          const pct = Math.min(99, Math.round((xhr.loaded / xhr.total) * 100));
          this.loadProgress = pct;
          if (this.onLoadProgress) this.onLoadProgress(pct);
        }
      },
      (err) => {
        console.warn('⚠️ GLTF apparel model load error, creating procedural garment fallback:', err);
        if (!this.tshirtStatic) {
          const fallbackGeo = ApparelMeshBuilder.createTShirtGeometry('oversized');
          this.tshirtStatic = new THREE.Mesh(fallbackGeo, this.fabricMaterial || this.shirtMaterial);
          this.tshirtStatic.name = 'tshirt_static';
          this.tshirtStatic.position.set(0, -0.427445, 0);
          this.tshirtStatic.scale.set(0.72, 0.72, 0.72);
          this.tshirtStatic.visible = true;
          this.tshirtOversizedGeometry = fallbackGeo;
          this.tshirtRegularGeometry = this.createRegularFitGeometry(fallbackGeo);
        }
        this.modelsLoaded.tshirt = true;
        this.modelsLoading.tshirt = false;
        this.applyGarmentTypeVisibility();
        this.triggerLoadedIfReady(true);
        const cbs = [...this.tshirtCallbacks];
        this.tshirtCallbacks = [];
        cbs.forEach(cb => cb());
      }
    );
  }

  loadTshirtAnimations(onDone) {
    if (this.modelsLoaded.tshirtAnimations) {
      if (onDone) onDone();
      return;
    }
    if (this.modelsLoading.tshirtAnimations) {
      if (onDone) this.tshirtAnimationCallbacks.push(onDone);
      return;
    }
    if (!this.modelsLoaded.tshirt) {
      if (onDone) this.tshirtAnimationCallbacks.push(onDone);
      this.loadTshirtModel(() => {
        const queued = [...this.tshirtAnimationCallbacks];
        this.tshirtAnimationCallbacks = [];
        this.loadTshirtAnimations(() => queued.forEach(cb => cb()));
      });
      return;
    }

    this.modelsLoading.tshirtAnimations = true;
    if (onDone) this.tshirtAnimationCallbacks.push(onDone);

    const loader = new GLTFLoader();
    loader.load(
      getAssetUrl('/models/tshirt-sizingtest.gltf'),
      (animGltf) => {
        const targetParent = this.tshirtPivot || this.gltfScene || this.scene;
        const wavesMesh = animGltf.scene.getObjectByName('tshirt_waves');
        const walkMesh = animGltf.scene.getObjectByName('tshirt_walking');

        if (wavesMesh) {
          this.tshirtWaves = wavesMesh;
          targetParent.add(wavesMesh);
          this.configureTshirtMesh(this.tshirtWaves, {
            position: [7.041597, -0.387188, 0.135978],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            visible: false
          });
        }

        if (walkMesh) {
          this.tshirtWalking = walkMesh;
          targetParent.add(walkMesh);
          this.configureTshirtMesh(this.tshirtWalking, {
            position: [-7.923582, -0.137349, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            visible: false
          });
        }

        if (animGltf.animations && animGltf.animations.length > 0) {
          this.mixer = new THREE.AnimationMixer(this.gltfScene || targetParent);
          animGltf.animations.forEach((clip) => {
            if (clip.name === 'tshirt_waves') {
              const action = this.mixer.clipAction(clip);
              action.setLoop(THREE.LoopRepeat, Infinity);
              this.actions[clip.name] = action;
            } else if (clip.name === 'tshirt_walking') {
              const numTargets = 16;
              const duration = 0.96;
              const dt = duration / (numTargets - 1);
              const times = new Float32Array(numTargets);
              const values = new Float32Array(numTargets * numTargets);

              for (let i = 0; i < numTargets; i++) {
                times[i] = i * dt;
                for (let m = 0; m < numTargets; m++) {
                  values[i * numTargets + m] = (m === i) ? 1.0 : 0.0;
                }
              }

              const track = new THREE.NumberKeyframeTrack(
                'tshirt_walking.morphTargetInfluences',
                times,
                values
              );

              const smoothClip = new THREE.AnimationClip(
                'tshirt_walking_smooth',
                duration,
                [track]
              );

              const action = this.mixer.clipAction(smoothClip);
              action.setLoop(THREE.LoopRepeat, Infinity);
              action.setEffectiveTimeScale(this.walkSpeed || 1.0);
              this.actions['tshirt_walking'] = action;
            }
          });
        }

        animGltf.scene.traverse((child) => {
          if (child.isMesh && child !== this.tshirtWaves && child !== this.tshirtWalking) {
            if (child.geometry) child.geometry.dispose();
          }
        });

        this.modelsLoaded.tshirtAnimations = true;
        this.modelsLoading.tshirtAnimations = false;
        this.applyGarmentTypeVisibility();
        this.markNeedsRender(12);

        const cbs = [...this.tshirtAnimationCallbacks];
        this.tshirtAnimationCallbacks = [];
        cbs.forEach(cb => cb());
      },
      undefined,
      (err) => {
        console.warn('⚠️ On-demand tshirt animations load error:', err);
        this.modelsLoading.tshirtAnimations = false;
        const cbs = [...this.tshirtAnimationCallbacks];
        this.tshirtAnimationCallbacks = [];
        cbs.forEach(cb => cb());
      }
    );
  }

  createRegularFitGeometry(sourceGeometry) {
    const geo = sourceGeometry.clone();
    return geo;
  }

  loadRegularTeeModel(onDone) {
    if (this.modelsLoaded.regular_tee) {
      if (onDone) onDone();
      return;
    }
    if (this.modelsLoading.regular_tee) {
      if (onDone) this.regularTeeCallbacks.push(onDone);
      return;
    }
    this.modelsLoading.regular_tee = true;
    if (onDone) this.regularTeeCallbacks.push(onDone);

    const gltfLoader = this.createDracoGLTFLoader();

    // Dedicated soft matte textile finish for regular t-shirt
    this.regularTeeMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(this.garmentColor || '#ffffff'),
      roughness: 0.94,
      metalness: 0.0,
      sheen: 0.95,
      sheenRoughness: 0.48,
      specularIntensity: 0.18,
      clearcoat: 0.0,
      normalMap: this.jerseyNormalMap || null,
      normalScale: new THREE.Vector2(0.35, 0.35),
      side: THREE.DoubleSide
    });

    applyInsideFabricShader(
      this.regularTeeMaterial,
      () => this.garmentColor || '#ffffff',
      () => this.acidWashIntensity || 0,
      this.fabricMicroNormalMap,
      false
    );

    let meshFinalized = false;
    let fallbackSafetyTimer = null;

    const finalizeMesh = (mesh) => {
      if (meshFinalized) return;
      meshFinalized = true;
      if (fallbackSafetyTimer) {
        clearTimeout(fallbackSafetyTimer);
        fallbackSafetyTimer = null;
      }

      this.regularTeeRoot = new THREE.Group();
      this.regularTeeRoot.name = 'regular_tee_root';

      this.regularTeeMesh = mesh;
      this.regularTeeMesh.name = 'regular_tee_mesh';
      this.regularTeeMesh.material = this.regularTeeMaterial;
      this.regularTeeMesh.castShadow = true;
      this.regularTeeMesh.receiveShadow = true;

      if (this.regularTeeMesh.geometry && this.regularTeeMesh.geometry.attributes.uv && !this.regularTeeMesh.geometry.attributes.uv2) {
        this.regularTeeMesh.geometry.attributes.uv2 = this.regularTeeMesh.geometry.attributes.uv;
      }

      if (!this.originalRegularTeePositions && this.regularTeeMesh.geometry?.attributes?.position) {
        this.originalRegularTeePositions = new Float32Array(this.regularTeeMesh.geometry.attributes.position.array);
      }
      if (!this.originalRegularTeeNormals && this.regularTeeMesh.geometry?.attributes?.normal) {
        this.originalRegularTeeNormals = new Float32Array(this.regularTeeMesh.geometry.attributes.normal.array);
      }

      // Proportions, scale and positioning matching reference application and centered in viewport
      this.regularTeeRoot.scale.set(12.0, 12.0, 12.0);
      this.regularTeeRoot.position.set(0, 1.25, 0);
      this.regularTeeRoot.rotation.set(0, 0, 0);
      this.regularTeeRoot.add(this.regularTeeMesh);

      // Decals group for authentic design and logo placement
      this.regularTeeDecalsGroup = new THREE.Group();
      this.regularTeeDecalsGroup.name = 'regular_tee_decals_group';
      this.regularTeeRoot.add(this.regularTeeDecalsGroup);

      this.scene.add(this.regularTeeRoot);
      this.modelsLoaded.regular_tee = true;
      this.modelsLoading.regular_tee = false;

      this.applyGarmentTypeVisibility();
      this.setGarmentColor(this.garmentColor, true);
      this.updateRegularTeeDecals();
      this.triggerLoadedIfReady();

      const cbs = [...this.regularTeeCallbacks];
      this.regularTeeCallbacks = [];
      cbs.forEach(cb => cb());
    };

    const fallbackLoad = () => {
      if (meshFinalized) return;
      fetch(getAssetUrl('/models/tshirt-tdesigner-geo.json'))
        .then(res => res.json())
        .then(geoData => {
          if (meshFinalized) return;
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(geoData.positions, 3));
          geo.setAttribute('normal', new THREE.Float32BufferAttribute(geoData.normals, 3));
          geo.setAttribute('uv', new THREE.Float32BufferAttribute(geoData.uvs, 2));
          geo.setAttribute('uv2', new THREE.Float32BufferAttribute(geoData.uvs, 2));
          geo.setIndex(new THREE.Uint32BufferAttribute(geoData.indices, 1));
          geo.computeVertexNormals();

          const mesh = new THREE.Mesh(geo, this.regularTeeMaterial);
          finalizeMesh(mesh);
        })
        .catch(err => {
          if (meshFinalized) return;
          console.warn('Fallback regular tee load error:', err);
          this.modelsLoaded.regular_tee = true;
          this.modelsLoading.regular_tee = false;
          const cbs = [...this.regularTeeCallbacks];
          this.regularTeeCallbacks = [];
          cbs.forEach(cb => cb());
        });
    };

    fallbackSafetyTimer = setTimeout(() => {
      if (!meshFinalized && !this.modelsLoaded.regular_tee) {
        fallbackLoad();
      }
    }, 2000);

    gltfLoader.load(
      getAssetUrl('/models/tshirt-tdesigner.glb'),
      (gltf) => {
        let foundMesh = null;
        gltf.scene.traverse((child) => {
          if (child.isMesh && !foundMesh) {
            foundMesh = child;
          }
        });
        if (foundMesh) {
          finalizeMesh(foundMesh);
        } else {
          fallbackLoad();
        }
      },
      undefined,
      (err) => {
        console.warn('Loading via DRACO GLB had error, switching to fast geometry asset:', err);
        fallbackLoad();
      }
    );
  }

  getActiveMesh() {
    const t = this.garmentType || 'regular_tee';
    if (t === 'regular_tee') {
      if (this.animationMode === 'waves' && this.tshirtWaves) return this.tshirtWaves;
      if ((this.animationMode === 'walking' || this.animationMode === 'rotate_walk') && this.tshirtWalking) return this.tshirtWalking;
      return this.regularTeeMesh || this.regularTeeRoot;
    }
    if (t === 'hoodie' || t === 'zip_hoodie' || t === 'hanging_hoodie') {
      const hoodieMesh = this.realHoodieRoot?.getObjectByName('Hoodie');
      return hoodieMesh || this.realHoodieRoot;
    }
    if (this.animationMode === 'waves' && this.tshirtWaves) return this.tshirtWaves;
    if ((this.animationMode === 'walking' || this.animationMode === 'rotate_walk') && this.tshirtWalking) return this.tshirtWalking;
    return this.tshirtStatic;
  }

  setInteractionMode(mode) {
    this.interactionMode = mode;
    if (mode === 'orbit') {
      this.controls.enabled = true;
      if (this.renderer) this.renderer.domElement.style.cursor = 'grab';
    } else {
      this.controls.enabled = false;
      if (this.renderer) this.renderer.domElement.style.cursor = (this.designGestureMode === 'resize') ? 'nwse-resize' : 'move';
    }
    if (this.onInteractionModeChange) {
      this.onInteractionModeChange(mode);
    }
  }

  setDesignGestureMode(mode) {
    this.designGestureMode = mode; // 'move' | 'resize'
    if (this.renderer && this.renderer.domElement && this.interactionMode === 'dragDesign') {
      this.renderer.domElement.style.cursor = (mode === 'resize') ? 'nwse-resize' : 'move';
    }
    if (this.onDesignGestureModeChange) {
      this.onDesignGestureModeChange(mode);
    }
  }

  setupInteractions() {
    this.interactionMode = 'orbit'; // 'orbit' | 'dragDesign'
    this.designGestureMode = 'move'; // 'move' | 'resize'
    this.onDesignGestureModeChange = null;
    this.onInteractionModeChange = null;
    this.longPressTimeout = null;
    this.isLongPressed = false;
    this.pointerDownTime = 0;
    this.pointerDownPos = { x: 0, y: 0 };
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;

    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();
    this.is3DDragging = false;
    this.dragStart = null;

    const dom = this.renderer.domElement;

    // Double-click / double-tap handler: activates moving and resizing of designs upon garments
    const handleDesignDoubleClick = (clientX, clientY) => {
      if (!this.designManager || !this.designManager.layers || this.designManager.layers.length === 0) {
        return;
      }

      const rect = dom.getBoundingClientRect();
      this.mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      this.mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.mouse, this.camera);

      const mesh = this.getActiveMesh();
      let matchedLayer = null;

      if (mesh) {
        const intersects = this.raycaster.intersectObject(mesh, false);
        if (intersects.length > 0 && intersects[0].uv) {
          const uv = intersects[0].uv;
          const hitX = Math.round(uv.x * 2048);
          const hitY = Math.round(uv.y * 2048);
          const isHoodieFamily = (this.garmentType === 'hoodie' || this.garmentType === 'zip_hoodie');
          const hitSide = isHoodieFamily
            ? (intersects[0].point.z < 0 ? 'back' : 'front')
            : (hitX < 1024 ? 'front' : 'back');

          const sideLayers = this.designManager.layers.filter(l => (l.side || 'front') === hitSide);
          if (sideLayers.length > 0) {
            let closestDist = Infinity;
            for (const layer of sideLayers) {
              const d = Math.hypot(hitX - layer.x, hitY - layer.y);
              const halfDim = Math.max(((layer.width || 400) * (layer.scale || 1.0)) / 2, 220);
              if (d < halfDim && d < closestDist) {
                closestDist = d;
                matchedLayer = layer;
              }
            }
            if (!matchedLayer) {
              matchedLayer = sideLayers.reduce((prev, curr) => {
                const dPrev = Math.hypot(hitX - prev.x, hitY - prev.y);
                const dCurr = Math.hypot(hitX - curr.x, hitY - curr.y);
                return dCurr < dPrev ? curr : prev;
              });
            }
          }
        }
      }

      if (!matchedLayer) {
        matchedLayer = this.designManager.getActiveLayer() || this.designManager.layers[this.designManager.layers.length - 1];
      }

      if (matchedLayer) {
        this.designManager.setActiveLayer(matchedLayer.id);

        if (this.interactionMode === 'dragDesign') {
          // If already in drag mode, double click toggles between Move and Resize
          const nextGesture = (this.designGestureMode === 'resize') ? 'move' : 'resize';
          this.setDesignGestureMode(nextGesture);
        } else {
          // Enable design move & resize upon garments
          this.setInteractionMode('dragDesign');
          this.setDesignGestureMode('move');
          if (this.onInteractionModeChange) {
            this.onInteractionModeChange('dragDesign');
          }
        }

        // Initialize immediate drag so user can drag right away
        this.controls.enabled = false;
        this.is3DDragging = true;
        this.pointerDownTime = performance.now();
        this.pointerDownPos = { x: clientX, y: clientY };
        this.dragStart = {
          clientX,
          clientY,
          startX: matchedLayer.x,
          startY: matchedLayer.y,
          startScale: matchedLayer.scale || 1.0,
          layerId: matchedLayer.id,
          side: matchedLayer.side || 'front',
          isResizing: this.designGestureMode === 'resize'
        };

        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          try { navigator.vibrate([30, 40, 30]); } catch (err) {}
        }
      }
    };

    // Desktop double-click
    dom.addEventListener('dblclick', (e) => {
      handleDesignDoubleClick(e.clientX, e.clientY);
    });

    // Mobile 2-finger pinch-to-resize gesture on garments & touchstart double-tap
    let pinchStartDist = 0;
    let pinchStartScale = 1.0;
    let lastTouchStartTime = 0;
    let lastTouchStartX = 0;
    let lastTouchStartY = 0;

    dom.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length === 1) {
        const touch = e.touches[0];
        const now = performance.now();
        const dist = Math.hypot(touch.clientX - lastTouchStartX, touch.clientY - lastTouchStartY);
        if (now - lastTouchStartTime < 450 && dist < 50) {
          lastTouchStartTime = 0;
          handleDesignDoubleClick(touch.clientX, touch.clientY);
          return;
        }
        lastTouchStartTime = now;
        lastTouchStartX = touch.clientX;
        lastTouchStartY = touch.clientY;
      }

      if (this.interactionMode === 'dragDesign' && e.touches && e.touches.length === 2) {
        pinchStartDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        const activeLayer = this.designManager?.getActiveLayer() || this.designManager?.layers[0];
        pinchStartScale = activeLayer ? (activeLayer.scale || 1.0) : 1.0;
      }
    }, { passive: true });

    dom.addEventListener('touchmove', (e) => {
      if (this.interactionMode === 'dragDesign') {
        if (e.cancelable) {
          e.preventDefault();
        }
        if (e.touches && e.touches.length === 2 && pinchStartDist > 0) {
          const currentDist = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
          const scaleChange = (currentDist - pinchStartDist) * 0.004;
          const activeLayer = this.designManager?.getActiveLayer() || this.designManager?.layers[0];
          if (activeLayer) {
            const newScale = Math.max(0.15, Math.min(3.5, pinchStartScale + scaleChange));
            this.designManager.updateLayer(activeLayer.id, { scale: parseFloat(newScale.toFixed(2)) }, true);
          }
        }
      }
    }, { passive: false });

    dom.addEventListener('pointerdown', (e) => {
      // Mobile / Touch double-tap detection (<450ms, <50px)
      const now = performance.now();
      const distFromLastTap = Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY);
      if (now - lastTapTime < 450 && distFromLastTap < 50) {
        lastTapTime = 0;
        handleDesignDoubleClick(e.clientX, e.clientY);
        try { dom.setPointerCapture(e.pointerId); } catch (err) {}
        return;
      }
      lastTapTime = now;
      lastTapX = e.clientX;
      lastTapY = e.clientY;

      // Direct 3D dragging when interactionMode is 'dragDesign' or when holding Shift
      if (this.interactionMode === 'dragDesign' || e.shiftKey) {
        const activeLayer = this.designManager?.getActiveLayer() || this.designManager?.layers[0];
        if (!activeLayer) return;

        if (this.designManager.activeLayerId !== activeLayer.id) {
          this.designManager.setActiveLayer(activeLayer.id);
        }

        this.controls.enabled = false;
        this.is3DDragging = true;
        this.pointerDownTime = performance.now();
        this.pointerDownPos = { x: e.clientX, y: e.clientY };
        this.isLongPressed = false;
        try { dom.setPointerCapture(e.pointerId); } catch (err) {}

        this.dragStart = {
          clientX: e.clientX,
          clientY: e.clientY,
          startX: activeLayer.x,
          startY: activeLayer.y,
          startScale: activeLayer.scale || 1.0,
          layerId: activeLayer.id,
          side: activeLayer.side || 'front',
          isResizing: this.designGestureMode === 'resize' || e.altKey || false
        };

        // Long-press detection (380ms) enables Move Mode
        if (this.longPressTimeout) clearTimeout(this.longPressTimeout);
        this.longPressTimeout = setTimeout(() => {
          this.isLongPressed = true;
          this.designGestureMode = 'move';
          if (this.renderer && this.renderer.domElement) {
            this.renderer.domElement.style.cursor = 'move';
          }
          if (this.dragStart) {
            this.dragStart.isResizing = false;
          }
          if (typeof navigator !== 'undefined' && navigator.vibrate) {
            try { navigator.vibrate(35); } catch (err) {}
          }
          if (this.onDesignGestureModeChange) {
            this.onDesignGestureModeChange('move');
          }
        }, 380);

        // If direct UV hit on mesh, also snap to raycast position
        const rect = dom.getBoundingClientRect();
        this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.mouse, this.camera);
        const mesh = this.getActiveMesh();
        if (mesh && !e.altKey && this.designGestureMode === 'move') {
          const intersects = this.raycaster.intersectObject(mesh, false);
          if (intersects.length > 0 && intersects[0].uv) {
            const uv = intersects[0].uv;
            const x = Math.round(uv.x * 2048);
            const y = Math.round(uv.y * 2048);
            const isHoodieFamily = (this.garmentType === 'hoodie' || this.garmentType === 'zip_hoodie');
            const side = isHoodieFamily
              ? (intersects[0].point.z < 0 ? 'back' : 'front')
              : (x < 1024 ? 'front' : 'back');
            this.dragStart.startX = x;
            this.dragStart.startY = y;
            this.dragStart.side = side;
            this.designManager.updateLayer(activeLayer.id, { x, y, side }, true);
          }
        }
      }
    });

    dom.addEventListener('pointermove', (e) => {
      if (this.is3DDragging && this.dragStart) {
        if (e.cancelable) e.preventDefault();
        const deltaX = (e.clientX - this.dragStart.clientX);
        const deltaY = (e.clientY - this.dragStart.clientY);
        const distFromStart = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);

        if (distFromStart > 8 && !this.isLongPressed && this.longPressTimeout) {
          clearTimeout(this.longPressTimeout);
          this.longPressTimeout = null;
        }

        // Resize mode (via Mode toggle, or Alt+Drag, or designGestureMode === 'resize')
        if (this.dragStart.isResizing || this.designGestureMode === 'resize' || e.altKey) {
          // Dragging right/up increases size; dragging left/down decreases size
          const scaleFactor = (deltaX - deltaY) * 0.005;
          const newScale = Math.max(0.15, Math.min(3.5, (this.dragStart.startScale || 1.0) + scaleFactor));
          this.designManager.updateLayer(this.dragStart.layerId, { scale: parseFloat(newScale.toFixed(2)) }, true);
          return;
        }

        // Move mode: direct 3D raycast surface tracking with delta fallback
        const isHoodieFamily = (this.garmentType === 'hoodie' || this.garmentType === 'zip_hoodie');
        const mesh = this.getActiveMesh();
        let hitProcessed = false;

        if (mesh) {
          const rect = dom.getBoundingClientRect();
          this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          this.raycaster.setFromCamera(this.mouse, this.camera);
          const intersects = this.raycaster.intersectObject(mesh, false);
          if (intersects.length > 0 && intersects[0].uv) {
            const uv = intersects[0].uv;
            const hitX = Math.round(uv.x * 2048);
            const hitY = Math.round(uv.y * 2048);
            const hitSide = isHoodieFamily
              ? (intersects[0].point.z < 0 ? 'back' : 'front')
              : (hitX < 1024 ? 'front' : 'back');
            this.designManager.updateLayer(this.dragStart.layerId, { x: hitX, y: hitY, side: hitSide }, true);
            hitProcessed = true;
          }
        }

        if (!hitProcessed) {
          const isBackView = this.camera.position.z < 0;
          const factorX = isBackView ? -2.2 : 2.2;
          const factorY = 2.2;

          let newX = Math.round(this.dragStart.startX + deltaX * factorX);
          let newY = Math.round(this.dragStart.startY + deltaY * factorY);

          if (!isHoodieFamily) {
            if (this.dragStart.side === 'front') {
              newX = Math.max(100, Math.min(924, newX));
            } else {
              newX = Math.max(1124, Math.min(1948, newX));
            }
          }
          newY = Math.max(100, Math.min(1948, newY));

          this.designManager.updateLayer(this.dragStart.layerId, { x: newX, y: newY }, true);
        }
      }
    });

    const stop3DDrag = (e) => {
      if (this.longPressTimeout) {
        clearTimeout(this.longPressTimeout);
        this.longPressTimeout = null;
      }

      if (this.is3DDragging) {
        this.is3DDragging = false;
        this.dragStart = null;
        if (this.designManager && this.designManager.flush) {
          this.designManager.flush();
        }
        try { dom.releasePointerCapture(e.pointerId); } catch (err) {}
        this.controls.enabled = (this.interactionMode !== 'dragDesign');
      }
    };

    dom.addEventListener('pointerup', stop3DDrag);
    dom.addEventListener('pointercancel', stop3DDrag);

    // Mouse wheel resizing when in Drag Design mode
    dom.addEventListener('wheel', (e) => {
      if (this.interactionMode === 'dragDesign') {
        const activeLayer = this.designManager?.getActiveLayer() || this.designManager?.layers[0];
        if (activeLayer) {
          e.preventDefault();
          const zoomDelta = -Math.sign(e.deltaY) * 0.05;
          const newScale = Math.max(0.15, Math.min(3.5, (activeLayer.scale || 1.0) + zoomDelta));
          this.designManager.updateLayer(activeLayer.id, { scale: parseFloat(newScale.toFixed(2)) });
        }
      }
    }, { passive: false });
  }

  setWalkSpeed(speed) {
    this.walkSpeed = speed;
    if (this.actions['tshirt_walking']) {
      this.actions['tshirt_walking'].setEffectiveTimeScale(speed);
    }
    if (this.hoodieWalkAction) {
      this.hoodieWalkAction.setEffectiveTimeScale(speed);
    }
  }

  setupLighting(preset = 'studio') {
    this.backdropMode = preset;
    Object.values(this.lights).forEach((l) => this.scene.remove(l));
    const coolRimIntensity = (this.blackPreset && this.blackPreset.rimIntensity !== undefined) ? this.blackPreset.rimIntensity : 2.5;
    this.lights = createStudioLights(this.scene, preset, coolRimIntensity, {
      rigId: this.lightingRig || 'studio',
      angleDeg: this.lightingAngle || 0
    });

    // Apply custom background image texture if custom mode is selected
    if (preset === 'custom' && this.customBgTexture) {
      this.scene.background = this.customBgTexture;
    } else if (this.isRecordingVideo && !this.isScreenRecordingSession) {
      this.scene.background = new THREE.Color(preset === 'light' ? '#f3f4f6' : '#121318');
    } else if (preset !== 'custom' && this.scene.background === this.customBgTexture) {
      this.scene.background = null;
    }
    this.markNeedsRender(6);
  }

  setLightingRig(rigId = 'studio', angleDeg = null) {
    this.lightingRig = rigId || 'studio';
    if (angleDeg !== null && angleDeg !== undefined) {
      this.lightingAngle = Number(angleDeg) || 0;
    }
    this.setupLighting(this.backdropMode || 'dark');
  }

  setCustomBackgroundImage(imageUrl) {
    this.customBgImage = imageUrl;
    if (imageUrl) {
      const loader = new THREE.TextureLoader();
      loader.setCrossOrigin('anonymous');
      loader.load(
        imageUrl,
        (texture) => {
          texture.colorSpace = THREE.SRGBColorSpace;
          this.customBgTexture = texture;
          if (this.backdropMode === 'custom') {
            this.scene.background = texture;
          }
          this.markNeedsRender(6);
        },
        undefined,
        (err) => {
          console.warn('Failed to load custom background texture:', err);
        }
      );
    } else {
      this.customBgTexture = null;
      if (this.backdropMode === 'custom') {
        this.scene.background = null;
      }
      this.markNeedsRender(6);
    }
  }

  setCustomBackground(dataUrl, onDone) {
    this.customBackground = dataUrl || null;
    if (this.customBackgroundTexture) {
      this.customBackgroundTexture.dispose();
      this.customBackgroundTexture = null;
    }
    this.customBackgroundImage = null;

    if (!dataUrl) {
      if (this.backdropMode === 'custom') {
        this.scene.background = null;
      }
      if (onDone) onDone();
      return;
    }

    const loader = new THREE.TextureLoader();
    loader.load(
      dataUrl,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        this.customBackgroundTexture = tex;
        const img = new Image();
        img.onload = () => {
          this.customBackgroundImage = img;
          if (onDone) onDone();
        };
        img.src = dataUrl;
      },
      undefined,
      (err) => {
        console.warn('Could not load custom background texture:', err);
        if (onDone) onDone();
      }
    );
  }

  fitTextureCover(texture, imgW, imgH, canvasW, canvasH) {
    if (!texture || !imgW || !imgH || !canvasW || !canvasH) return;
    const imgAspect = imgW / imgH;
    const canvasAspect = canvasW / canvasH;
    texture.matrixAutoUpdate = false;
    if (imgAspect > canvasAspect) {
      const scale = canvasAspect / imgAspect;
      texture.repeat.set(scale, 1);
      texture.offset.set((1 - scale) / 2, 0);
    } else {
      const scale = imgAspect / canvasAspect;
      texture.repeat.set(1, scale);
      texture.offset.set(0, (1 - scale) / 2);
    }
    texture.updateMatrix();
  }

  setAcidWash(intensity) {
    this.acidWash = Math.max(0, Math.min(1, intensity));
    const updateShader = (mat) => {
      if (mat?.userData?.shader?.uniforms?.uAcidWash) {
        mat.userData.shader.uniforms.uAcidWash.value = this.acidWash;
      }
    };
    updateShader(this.shirtMaterial);
    if (this.tshirtWaves) updateShader(this.tshirtWaves.material);
    if (this.tshirtWalking) updateShader(this.tshirtWalking.material);
    this.markNeedsRender(8);
  }

  setPuffPrint(intensity) {
    this.puffPrint = Math.max(0, Math.min(1, intensity));
    const scaleVal = 0.25 + this.puffPrint * 0.75;
    if (this.shirtMaterial) {
      this.shirtMaterial.normalScale.set(scaleVal, scaleVal);
      this.shirtMaterial.needsUpdate = true;
    }
    this.markNeedsRender(8);
  }

  setCameraAnimationMode(mode) {
    this.cameraAnimationMode = mode;
    if (mode === 'none') {
      this.controls.enabled = (this.interactionMode === 'orbit');
      this.setCameraPreset(this.currentCameraView || 'front', this.isZoomed);
    } else {
      this.controls.enabled = false;
      this.cameraAngle = 0;
      this.cameraZoomTime = 0;
      // Requirement 4: When camera animation is activated, garment animation is set to static
      if (this.animationMode !== 'static') {
        this.setAnimationMode('static');
      }
    }
    this.markNeedsRender(8);
  }

  getActiveGarmentRoot() {
    const t = this.garmentType || 'regular_tee';
    if (t === 'regular_tee') {
      const isWalkingOrWaves = (this.animationMode === 'walking' || this.animationMode === 'rotate_walk' || this.animationMode === 'waves');
      if (isWalkingOrWaves) return this.tshirtPivot;
      return this.regularTeeRoot;
    }
    if (t === 'hoodie' || t === 'zip_hoodie') {
      return this.realHoodieRoot;
    }
    return this.tshirtPivot;
  }

  triggerKnitAnimation() {
    // Procedural line-by-line thread weaving growth simulation
    this.knitTime = 0;
    this.knitProgress = 0.0;
    const updateShaderKnit = (p) => {
      [this.shirtMaterial, this.hoodieFabricMaterial, this.fabricMaterial, this.decalMaterial, this.regularTeeMaterial].forEach((mat) => {
        if (mat?.userData?.shader?.uniforms?.uKnitProgress) {
          mat.userData.shader.uniforms.uKnitProgress.value = p;
        }
      });
      if (this.regularTeeDecalsGroup) {
        this.regularTeeDecalsGroup.children.forEach((c) => {
          if (c.material) {
            c.material.opacity = p > 0.85 ? Math.min(1.0, (p - 0.85) / 0.15) : 0.0;
            c.material.transparent = true;
          }
        });
      }
    };
    updateShaderKnit(0.0);

    const activeRoot = this.getActiveGarmentRoot();
    const startT = performance.now();
    const duration = 2.4; // 2.4 seconds authentic line-by-line thread weaving

    const knitInterval = (now) => {
      if (this.animationMode !== 'knit') {
        updateShaderKnit(1.0);
        return;
      }
      const elapsed = (now - startT) / 1000;
      const p = Math.min(elapsed / duration, 1.0);
      this.knitProgress = p;
      updateShaderKnit(p);

      if (activeRoot) {
        // Elastic fabric tension breathing
        const pulse = 1.0 - Math.pow(1.0 - p, 2) * 0.04;
        activeRoot.scale.set(pulse, pulse, pulse);
      }

      if (p < 1.0) {
        requestAnimationFrame(knitInterval);
      } else {
        // Reached top: keep fully woven
        updateShaderKnit(1.0);
        if (activeRoot) {
          activeRoot.scale.set(1, 1, 1);
        }
      }
    };
    requestAnimationFrame(knitInterval);
  }


  isBlackColor(hex) {
    if (!hex) return false;
    const h = hex.toLowerCase();
    if (h === '#24272e' || h === '#14161b' || h === '#000000' || h === '#111111' || h === '#181818' || h === '#1a1a1a') return true;
    try {
      const c = new THREE.Color(hex);
      const hsl = {};
      c.getHSL(hsl);
      // Strictly achromatic and low lightness only: saturation must be very low (< 0.14) so colors like navy and violet are NEVER treated as black
      return hsl.s < 0.14 && hsl.l < 0.14;
    } catch (e) {
      return false;
    }
  }

  isBlueColor(hex) {
    if (!hex) return false;
    const h = hex.toLowerCase();
    if (h === '#192848' || h === '#1e3a8a' || h === '#172554' || h === '#1a243f' || h === '#15254a' || h === '#1b2a59' || h === '#162752') return true;
    try {
      const c = new THREE.Color(hex);
      const hsl = {};
      c.getHSL(hsl);
      return hsl.h >= 0.52 && hsl.h < 0.72 && hsl.s > 0.14;
    } catch (e) {
      return false;
    }
  }

  isVioletColor(hex) {
    if (!hex) return false;
    const h = hex.toLowerCase();
    if (h === '#3b185f' || h === '#2e1065' || h === '#2b0938' || h === '#4a1d75' || h === '#3c1b63' || h === '#371858' || h === '#431f6d') return true;
    try {
      const c = new THREE.Color(hex);
      const hsl = {};
      c.getHSL(hsl);
      return hsl.h >= 0.72 && hsl.h <= 0.86 && hsl.s > 0.14;
    } catch (e) {
      return false;
    }
  }

  getMaterialPresetForColor(hex) {
    if (!hex) return { ...this.defaultPreset, color: '#ffffff' };
    
    // Check if black / dark neutral
    if (this.isBlackColor(hex)) {
      return {
        color: this.blackPreset.color || '#24272e',
        roughness: 0.94,
        metalness: 0.0,
        sheen: 0.85,
        sheenRoughness: 0.48,
        sheenColor: this.blackPreset.sheenColor || '#424652',
        specularIntensity: 0.18,
        normalScale: 0.35,
        aoMapIntensity: 0.55
      };
    }

    // Check if blue / navy (authentic heavy cotton cloth blue)
    if (this.isBlueColor(hex)) {
      const c = new THREE.Color(hex);
      const hsl = {};
      c.getHSL(hsl);
      // Lift deep navy so it preserves rich dyed cotton chroma under PBR studio lighting
      const calibratedL = Math.max(hsl.l, 0.042);
      const calibratedS = Math.max(hsl.s, 0.65);
      const clothColor = new THREE.Color().setHSL(hsl.h, calibratedS, calibratedL);
      // Micro-fiber sheen glow in indigo/navy dyed cloth tone
      const clothSheen = new THREE.Color().setHSL(hsl.h, Math.max(hsl.s, 0.75), Math.min(calibratedL + 0.048, 0.12));
      return {
        color: '#' + clothColor.getHexString(),
        roughness: 0.94,
        metalness: 0.0,
        sheen: 0.95,
        sheenRoughness: 0.48,
        sheenColor: '#' + clothSheen.getHexString(),
        specularIntensity: 0.16,
        normalScale: 0.35,
        aoMapIntensity: 0.55
      };
    }

    // Check if violet / purple (authentic heavy cotton cloth violet)
    if (this.isVioletColor(hex)) {
      const c = new THREE.Color(hex);
      const hsl = {};
      c.getHSL(hsl);
      // Lift deep violet so it preserves rich royal purple/violet dye chroma under PBR studio lighting
      const calibratedL = Math.max(hsl.l, 0.046);
      const calibratedS = Math.max(hsl.s, 0.65);
      const clothColor = new THREE.Color().setHSL(hsl.h, calibratedS, calibratedL);
      // Micro-fiber sheen glow in rich royal violet dyed cloth tone
      const clothSheen = new THREE.Color().setHSL(hsl.h, Math.max(hsl.s, 0.75), Math.min(calibratedL + 0.052, 0.13));
      return {
        color: '#' + clothColor.getHexString(),
        roughness: 0.94,
        metalness: 0.0,
        sheen: 0.95,
        sheenRoughness: 0.48,
        sheenColor: '#' + clothSheen.getHexString(),
        specularIntensity: 0.16,
        normalScale: 0.35,
        aoMapIntensity: 0.55
      };
    }

    // Authentic matte woven cloth finish for all other garment colors
    const col = new THREE.Color(hex);
    const hsl = {};
    col.getHSL(hsl);
    // Sheen highlights the cloth micro-fibers with dyed fabric tone
    const sheenColor = col.clone().lerp(new THREE.Color(0xffffff), hsl.l < 0.15 ? 0.25 : 0.15);
    return {
      color: hex,
      roughness: 0.94,
      metalness: 0.0,
      sheen: 0.90,
      sheenRoughness: 0.48,
      sheenColor: '#' + sheenColor.getHexString(),
      specularIntensity: 0.18,
      normalScale: 0.35,
      aoMapIntensity: 0.55
    };
  }

  applyMaterialProps(props) {
    if (!props) return;
    const { color, sheenColor, roughness, sheen, sheenRoughness, normalScale, aoMapIntensity } = props;

    const colorObj = color instanceof THREE.Color ? color : (color ? new THREE.Color(color) : null);
    const parseColorSafe = (val) => {
      if (!val) return null;
      if (val instanceof THREE.Color) return val;
      if (typeof val === 'string') {
        const hex = val.startsWith('#') ? val : '#' + val;
        try { return new THREE.Color(hex); } catch (e) { return null; }
      }
      try { return new THREE.Color(val); } catch (e) { return null; }
    };
    const sheenColorObj = parseColorSafe(sheenColor);

    const applyToMaterial = (mat) => {
      if (!mat || mat === this.decalMaterial) return;
      const mName = (mat.name || '').toLowerCase();
      if (mName.includes('slider') || mName.includes('metal') || mName.includes('button')) return;

      const hasDynamicCanvas = (mat === this.shirtMaterial || mat === this.fabricMaterial || mat.map === this.designManager?.texture);
      if (colorObj && mat.color) {
        if (hasDynamicCanvas) {
          mat.color.setHex(0xffffff);
        } else {
          mat.color.copy(colorObj);
        }
      }
      if (roughness !== undefined && mat.roughness !== undefined) {
        mat.roughness = roughness;
      }
      if (sheen !== undefined && mat.sheen !== undefined) {
        mat.sheen = sheen;
      }
      if (sheenRoughness !== undefined && mat.sheenRoughness !== undefined) {
        mat.sheenRoughness = sheenRoughness;
      }
      if (sheenColorObj && mat.sheenColor) {
        mat.sheenColor.copy(sheenColorObj);
      }
      if (normalScale !== undefined && mat.normalScale) {
        mat.normalScale.set(normalScale, normalScale);
      }
      if (aoMapIntensity !== undefined && mat.aoMapIntensity !== undefined) {
        mat.aoMapIntensity = aoMapIntensity;
      }
      if (props.specularIntensity !== undefined && mat.specularIntensity !== undefined) {
        mat.specularIntensity = props.specularIntensity;
      }
      if (sheenColorObj && mat.specularColor) {
        mat.specularColor.copy(sheenColorObj);
      }
      mat.metalness = 0.0;
      if (mat.clearcoat !== undefined) mat.clearcoat = 0.0;
      mat.side = THREE.DoubleSide;
      mat.needsUpdate = true;

      if (mat.userData?.shader?.uniforms?.uInsideColor && colorObj) {
        mat.userData.shader.uniforms.uInsideColor.value.copy(getDarkenedInsideColor(colorObj));
      }
    };

    applyToMaterial(this.regularTeeMaterial);
    applyToMaterial(this.shirtMaterial);
    applyToMaterial(this.fabricMaterial);
    applyToMaterial(this.hoodieFabricMaterial);

    const updateMeshColors = (root) => {
      if (!root) return;
      root.traverse((c) => {
        if (c === this.regularTeeDecalsGroup || c.parent === this.regularTeeDecalsGroup || c.name?.includes('decal')) {
          return;
        }
        if (c.isMesh && c.material && c !== this.comparisonShirtMesh) {
          if (Array.isArray(c.material)) {
            c.material.forEach(applyToMaterial);
          } else {
            applyToMaterial(c.material);
          }
        }
      });
    };

    updateMeshColors(this.regularTeeRoot);
    updateMeshColors(this.gltfScene);
    updateMeshColors(this.realHoodieRoot);
    updateMeshColors(this.attachmentsGroup);
  }

  setGarmentColor(hex, immediate = false) {
    let resolvedHex = hex || '#ffffff';
    if (this.isBlackColor(resolvedHex)) {
      resolvedHex = this.blackPreset.color || '#24272e';
    }
    const preset = this.getMaterialPresetForColor(resolvedHex);
    this.garmentColor = resolvedHex;

    if (this.designManager) {
      this.designManager.setGarmentColor(preset.color || resolvedHex);
    }

    const targetColor = new THREE.Color(preset.color);
    const sheenHex = typeof preset.sheenColor === 'string'
      ? (preset.sheenColor.startsWith('#') ? preset.sheenColor : '#' + preset.sheenColor)
      : (preset.sheenColor || '#5a5f6e');
    const targetSheenColor = new THREE.Color(sheenHex);

    if (immediate) {
      if (this.currentColor) this.currentColor.copy(targetColor);
      else this.currentColor = targetColor.clone();
      if (this.currentSheenColor) this.currentSheenColor.copy(targetSheenColor);
      else this.currentSheenColor = targetSheenColor.clone();
      this.currentRoughness = preset.roughness;
      this.currentSheen = preset.sheen;
      this.currentSheenRoughness = preset.sheenRoughness;
      this.currentNormalScale = preset.normalScale;
      this.applyMaterialProps({
        color: targetColor,
        sheenColor: targetSheenColor,
        roughness: preset.roughness,
        sheen: preset.sheen,
        sheenRoughness: preset.sheenRoughness,
        normalScale: preset.normalScale,
        aoMapIntensity: preset.aoMapIntensity,
        specularIntensity: preset.specularIntensity !== undefined ? preset.specularIntensity : 0.18
      });
      this.targetMaterialProps = null;
    } else {
      this.targetMaterialProps = {
        color: targetColor,
        sheenColor: targetSheenColor,
        roughness: preset.roughness,
        sheen: preset.sheen,
        sheenRoughness: preset.sheenRoughness,
        normalScale: preset.normalScale,
        aoMapIntensity: preset.aoMapIntensity,
        specularIntensity: preset.specularIntensity !== undefined ? preset.specularIntensity : 0.18
      };
    }
    this.markNeedsRender(12);
  }

  setupContactShadow() {
    if (this.contactShadow) {
      this.scene.remove(this.contactShadow);
      if (this.contactShadow.geometry) this.contactShadow.geometry.dispose();
      if (this.contactShadow.material) {
        if (this.contactShadow.material.map) this.contactShadow.material.map.dispose();
        this.contactShadow.material.dispose();
      }
      this.contactShadow = null;
    }

    if (typeof document === 'undefined') return;

    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 256;
    shadowCanvas.height = 256;
    const ctx = shadowCanvas.getContext('2d');
    const grad = ctx.createRadialGradient(128, 128, 10, 128, 128, 125);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.38)');
    grad.addColorStop(0.35, 'rgba(0, 0, 0, 0.18)');
    grad.addColorStop(0.70, 'rgba(0, 0, 0, 0.04)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
    const shadowGeo = new THREE.PlaneGeometry(5.6, 3.4);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTexture,
      transparent: true,
      opacity: 0.40,
      depthWrite: false
    });

    this.contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
    this.contactShadow.name = 'garment_contact_shadow';
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.position.set(0, -4.32, 0);
    this.scene.add(this.contactShadow);
  }

  auditSceneMaterialsAndStrayPieces() {
    // Explicitly identify and hide stray meshes, detached cuffs, floating collar rings, and bottom discs
    const strayNames = [
      'env_sphere', 'cameradefault_bg', 'camrotate_bg', 'camrotatezoom_bg', '3Dmodelexport',
      'Plane.002', 'Plane.003', 'Plane.004', 'Plane.017'
    ];
    const issuesFound = [];

    this.scene.traverse((obj) => {
      if (obj.isMesh && obj !== this.contactShadow && obj !== this.comparisonContactShadow) {
        const name = (obj.name || '').toLowerCase();
        const isGarmentAttachmentMesh = name.includes('sweatshirt') || name.includes('relax_');
        const isStray = !isGarmentAttachmentMesh && (strayNames.some(s => name === s.toLowerCase() || name.includes(s.toLowerCase())) ||
          (name.includes('cuff') && !name.includes('hoodie')) ||
          (name.includes('sleeve_extension')) ||
          (name.includes('crew_collar') && !name.includes('hoodie')) ||
          (name.includes('waist_hem') && !name.includes('hoodie')) ||
          (name.includes('bottom_disc')) ||
          (name.includes('collar_ring')));
        if (isStray) {
          obj.visible = false;
          if (obj.parent && obj.parent !== this.scene) {
            try { obj.parent.remove(obj); } catch (e) {}
          }
          issuesFound.push({ type: 'Floating collar/bottom disc/stray piece hidden & removed', name: obj.name });
          return;
        }

        if (!obj.material) {
          console.warn('⚠️ [Scene Audit] Mesh has NO material! Assigning shared fabric material:', obj.name);
          obj.material = this.fabricMaterial || this.shirtMaterial;
          obj.visible = true;
          issuesFound.push({ type: 'Missing material fixed', name: obj.name });
        } else {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach(mat => {
            if (mat !== this.decalMaterial && !mat.name?.toLowerCase().includes('button')) {
              mat.side = THREE.DoubleSide;
              if (mat.map && mat.map.colorSpace !== THREE.SRGBColorSpace) {
                mat.map.colorSpace = THREE.SRGBColorSpace;
              }
              mat.needsUpdate = true;
            }
          });
        }
      }
    });

    console.group('🔍 [Scene Audit: Materials & Stray Pieces]');
    if (issuesFound.length > 0) {
      console.table(issuesFound);
    } else {
      console.log('✅ All scene garment meshes have valid PBR materials, DoubleSide enabled, and stray pieces hidden.');
    }
    console.groupEnd();

    return issuesFound;
  }

  setSideBySideComparison(enable) {
    this.isSideBySideComparison = !!enable;

    if (!this.tshirtStatic && !this.realHoodieRoot) {
      console.warn('Model not loaded yet for side-by-side comparison');
      return;
    }

    if (this.isSideBySideComparison) {
      // 1. Prepare comparison material for black
      if (!this.comparisonShirtMaterial) {
        this.comparisonShirtMaterial = new THREE.MeshPhysicalMaterial({
          map: this.designManager?.texture || null,
          color: new THREE.Color(this.blackPreset.color || '#24272e'),
          roughness: this.blackPreset.roughness !== undefined ? this.blackPreset.roughness : 0.85,
          metalness: 0.0,
          sheen: this.blackPreset.sheen !== undefined ? this.blackPreset.sheen : 1.0,
          sheenRoughness: this.blackPreset.sheenRoughness !== undefined ? this.blackPreset.sheenRoughness : 0.4,
          sheenColor: new THREE.Color(this.blackPreset.sheenColor || '#5a5f6e'),
          normalMap: this.jerseyNormalMap || null,
          normalScale: new THREE.Vector2(this.blackPreset.normalScale || 0.8, this.blackPreset.normalScale || 0.8),
          aoMap: this.aoTexture || null,
          aoMapIntensity: 0.75,
          side: THREE.DoubleSide
        });
        applyInsideFabricShader(this.comparisonShirtMaterial, () => this.blackPreset.color || '#24272e', null, this.fabricMicroNormalMap);
      }

      // 2. Prepare comparison mesh (Black on the right: X = +2.85)
      if (!this.comparisonShirtMesh && this.tshirtStatic) {
        this.comparisonShirtMesh = new THREE.Mesh(this.tshirtStatic.geometry, this.comparisonShirtMaterial);
        this.comparisonShirtMesh.name = 'comparison_shirt_black';
        this.comparisonShirtMesh.rotation.copy(this.tshirtStatic.rotation);
        this.comparisonShirtMesh.scale.copy(this.tshirtStatic.scale);
        this.scene.add(this.comparisonShirtMesh);
      }

      if (this.comparisonShirtMesh && this.tshirtStatic) {
        this.comparisonShirtMesh.geometry = this.tshirtStatic.geometry;
        this.comparisonShirtMesh.position.set(2.85, this.tshirtStatic.position.y, this.tshirtStatic.position.z);
        this.comparisonShirtMesh.visible = true;
      }

      // 3. Primary shirt (Blue on the left: X = -2.85)
      if (this.tshirtPivot) {
        this.tshirtPivot.position.x = -2.85;
      } else if (this.tshirtStatic) {
        this.tshirtStatic.position.x = -2.85;
      }
      this.setGarmentColor('#192848', true);

      // 4. Contact shadows at -2.85 and +2.85
      if (this.contactShadow) {
        this.contactShadow.position.x = -2.85;
      }
      if (!this.comparisonContactShadow && this.contactShadow) {
        this.comparisonContactShadow = this.contactShadow.clone();
        this.comparisonContactShadow.name = 'comparison_contact_shadow';
        this.scene.add(this.comparisonContactShadow);
      }
      if (this.comparisonContactShadow) {
        this.comparisonContactShadow.position.set(2.85, -4.32, 0);
        this.comparisonContactShadow.visible = true;
      }

      // 5. Camera framing symmetrically to inspect both garments
      if (this.camera && this.controls) {
        if (!this.savedCameraState) {
          this.savedCameraState = {
            camPos: this.camera.position.clone(),
            target: this.controls.target.clone()
          };
        }
        this.camera.position.set(0, 0.75, 18.5);
        this.controls.target.set(0, 0.75, 0);
        this.controls.update();
      }
    } else {
      // Restore single garment view
      if (this.comparisonShirtMesh) {
        this.comparisonShirtMesh.visible = false;
      }
      if (this.comparisonContactShadow) {
        this.comparisonContactShadow.visible = false;
      }
      if (this.tshirtPivot) {
        this.tshirtPivot.position.x = 0;
      } else if (this.tshirtStatic) {
        this.tshirtStatic.position.x = 0;
      }
      if (this.contactShadow) {
        this.contactShadow.position.x = 0;
      }

      // Restore camera
      if (this.savedCameraState && this.camera && this.controls) {
        this.camera.position.copy(this.savedCameraState.camPos);
        this.controls.target.copy(this.savedCameraState.target);
        this.controls.update();
        this.savedCameraState = null;
      }

      // Restore garment color
      this.setGarmentColor(this.garmentColor, true);
    }
  }

  updateBlackPreset(overrides) {
    if (!overrides) return;
    this.blackPreset = { ...this.blackPreset, ...overrides };

    if (this.isBlackColor(this.garmentColor)) {
      this.setGarmentColor(this.blackPreset.color || '#24272e', true);
    }

    if (this.comparisonShirtMaterial) {
      if (overrides.color) {
        this.comparisonShirtMaterial.color.set(overrides.color);
        if (this.comparisonShirtMaterial.userData?.shader?.uniforms?.uInsideColor) {
          this.comparisonShirtMaterial.userData.shader.uniforms.uInsideColor.value.copy(getDarkenedInsideColor(overrides.color));
        }
      }
      if (overrides.roughness !== undefined) {
        this.comparisonShirtMaterial.roughness = overrides.roughness;
      }
      if (overrides.sheen !== undefined) {
        this.comparisonShirtMaterial.sheen = overrides.sheen;
      }
      if (overrides.sheenRoughness !== undefined) {
        this.comparisonShirtMaterial.sheenRoughness = overrides.sheenRoughness;
      }
      if (overrides.sheenColor) {
        this.comparisonShirtMaterial.sheenColor.set(overrides.sheenColor);
      }
      if (overrides.normalScale !== undefined && this.comparisonShirtMaterial.normalScale) {
        this.comparisonShirtMaterial.normalScale.set(overrides.normalScale, overrides.normalScale);
      }
      this.comparisonShirtMaterial.needsUpdate = true;
    }

    if (overrides.rimIntensity !== undefined && this.lights.rim) {
      this.lights.rim.intensity = overrides.rimIntensity;
    }
  }

  // --- Dynamic Garment Type Switching (All 9 Garments in 3D) ---
  setGarmentType(type, onComplete) {
    this.garmentType = type || 'oversized_tee';
    if (this.designManager && this.designManager.setGarmentType) {
      this.designManager.setGarmentType(this.garmentType);
    }

    const family = this.getGarmentFamily(this.garmentType);
    const isAlreadyLoaded = !!this.modelsLoaded[family];

    if (this.onGarmentLoading) {
      this.onGarmentLoading(true, this.garmentType);
    }

    const finish = () => {
      this.applyGarmentTypeVisibility();
      this.setGarmentColor(this.garmentColor, true);
      this.updateDecalVisibility();
      this.setAnimationMode(this.animationMode);
      this.triggerLoadedIfReady(true);
      if (this.controls && this.camera) {
        this.setCameraPreset(this.currentCameraView || 'front', this.isZoomed);
      }
      if (this.onGarmentLoading) {
        this.onGarmentLoading(false, this.garmentType);
      }
      this.inspectSceneMeshes('Garment Selected: ' + this.garmentType);
      if (onComplete) onComplete();
    };

    if (isAlreadyLoaded) {
      this.applyGarmentTypeVisibility();
      setTimeout(finish, 100);
    } else {
      this.ensureGarmentModelLoaded(this.garmentType, () => {
        finish();
      });
    }

    // Auto adjust camera focus & framing per garment silhouette respecting isZoomed state
    if (this.controls && this.camera) {
      this.setCameraPreset(this.currentCameraView || 'front', this.isZoomed);
    }
  }

  setupGarmentAttachments() {
    if (this.attachmentsGroup) {
      this.scene.remove(this.attachmentsGroup);
    }

    this.attachmentsGroup = new THREE.Group();
    this.attachmentsGroup.name = 'garment_attachments';
    this.attachmentsGroup.scale.set(1, 1, 1);
    this.attachmentsGroup.visible = false;

    this.setupSweatshirtAttachments();
    this.setupRelaxLongSleeveAttachments();

    this.scene.add(this.attachmentsGroup);
    this.applyGarmentTypeVisibility();
  }

  setupSweatshirtAttachments() {
    this.sweatshirtGroup = new THREE.Group();
    this.sweatshirtGroup.name = 'garment_sweatshirt_attachments';
    this.sweatshirtGroup.position.set(0, -0.427445, 0);
    this.sweatshirtGroup.visible = false;

    // High tactile 2x2 ribbed knit canvas texture
    let sweatRibMat;
    if (typeof document !== 'undefined') {
      const ribCanvas = document.createElement('canvas');
      ribCanvas.width = 128;
      ribCanvas.height = 128;
      const rCtx = ribCanvas.getContext('2d');
      rCtx.fillStyle = '#ffffff';
      rCtx.fillRect(0, 0, 128, 128);
      // Vertical athletic rib wales
      rCtx.fillStyle = 'rgba(0, 0, 0, 0.12)';
      for (let rx = 0; rx < 128; rx += 8) {
        rCtx.fillRect(rx, 0, 3, 128);
      }
      const ribTex = new THREE.CanvasTexture(ribCanvas);
      ribTex.wrapS = THREE.RepeatWrapping;
      ribTex.wrapT = THREE.RepeatWrapping;
      ribTex.repeat.set(16, 2);

      sweatRibMat = new THREE.MeshPhysicalMaterial({
        name: 'sweatshirt_rib_material',
        color: new THREE.Color(this.garmentColor || '#ffffff'),
        map: ribTex,
        roughness: 0.96,
        metalness: 0.0,
        sheen: 0.15,
        side: THREE.DoubleSide
      });
      applyInsideFabricShader(sweatRibMat, () => this.garmentColor, null, this.fabricMicroNormalMap, false);
    } else {
      sweatRibMat = new THREE.MeshPhysicalMaterial({
        name: 'sweatshirt_rib_material',
        color: new THREE.Color(this.garmentColor || '#ffffff'),
        roughness: 0.96,
        metalness: 0.0,
        sheen: 0.15,
        side: THREE.DoubleSide
      });
      applyInsideFabricShader(sweatRibMat, () => this.garmentColor, null, this.fabricMicroNormalMap, false);
    }

    // 1. Turned continuous ribbed crewneck collar rim contouring neckline
    const collarCurve = new THREE.CylinderGeometry(1.22, 1.34, 0.38, 36, 1, false);
    collarCurve.rotateX(-0.16);
    const sweatCollarMesh = new THREE.Mesh(collarCurve, sweatRibMat);
    sweatCollarMesh.name = 'attachment_sweatshirt_crew_collar';
    sweatCollarMesh.position.set(0, 3.24, 0.06);

    // 2. Athletic V-notch triangular collar gusset at front neck center
    const vShape = new THREE.Shape();
    vShape.moveTo(-0.22, 0.16);
    vShape.lineTo(0.22, 0.16);
    vShape.lineTo(0, -0.22);
    vShape.closePath();
    const extrudeSettings = { depth: 0.02, bevelEnabled: true, bevelSegments: 2, steps: 1, bevelSize: 0.008, bevelThickness: 0.008 };
    const vGeom = new THREE.ExtrudeGeometry(vShape, extrudeSettings);
    const vMesh = new THREE.Mesh(vGeom, sweatRibMat);
    vMesh.name = 'attachment_sweatshirt_v_notch';
    vMesh.position.set(0, 2.92, 0.95);
    vMesh.rotation.set(0.18, 0, 0);

    // 3. Ribbed sleeve cuffs / bands
    const cuffGeom = new THREE.CylinderGeometry(0.82, 0.84, 0.32, 32, 1, true);
    const leftSweatCuff = new THREE.Mesh(cuffGeom, sweatRibMat);
    leftSweatCuff.name = 'attachment_sweatshirt_cuff_left';
    leftSweatCuff.position.set(-3.25, 1.38, 0.06);
    leftSweatCuff.rotation.set(0, 0, -0.58);

    const rightSweatCuff = new THREE.Mesh(cuffGeom, sweatRibMat);
    rightSweatCuff.name = 'attachment_sweatshirt_cuff_right';
    rightSweatCuff.position.set(3.25, 1.38, 0.06);
    rightSweatCuff.rotation.set(0, 0, 0.58);

    // 4. Ribbed bottom hem waistband
    const waistGeom = new THREE.CylinderGeometry(2.18, 2.14, 0.46, 36, 1, false);
    const waistHem = new THREE.Mesh(waistGeom, sweatRibMat);
    waistHem.name = 'attachment_sweatshirt_waist_hem';
    waistHem.position.set(0, -4.18, 0.0);
    waistHem.scale.set(1.0, 1.0, 0.52);

    this.sweatshirtGroup.add(
      sweatCollarMesh,
      vMesh,
      leftSweatCuff,
      rightSweatCuff,
      waistHem
    );

    this.attachmentsGroup.add(this.sweatshirtGroup);
  }

  setupRelaxLongSleeveAttachments() {
    this.relaxLongSleeveGroup = new THREE.Group();
    this.relaxLongSleeveGroup.name = 'garment_relax_long_sleeve_attachments';
    this.relaxLongSleeveGroup.position.set(0, -0.427445, 0);
    this.relaxLongSleeveGroup.visible = false;

    const sleeveColor = new THREE.Color(this.garmentColor || '#ffffff');
    const sleeveFabricMat = new THREE.MeshPhysicalMaterial({
      name: 'relax_long_sleeve_material',
      color: sleeveColor,
      roughness: 0.96,
      metalness: 0.0,
      sheen: 0.12,
      side: THREE.DoubleSide
    });
    applyInsideFabricShader(sleeveFabricMat, () => this.garmentColor, null, this.fabricMicroNormalMap, false);

    let ribMat;
    if (typeof document !== 'undefined') {
      const ribCanvas = document.createElement('canvas');
      ribCanvas.width = 128;
      ribCanvas.height = 128;
      const rCtx = ribCanvas.getContext('2d');
      rCtx.fillStyle = '#ffffff';
      rCtx.fillRect(0, 0, 128, 128);
      rCtx.fillStyle = 'rgba(0, 0, 0, 0.10)';
      for (let rx = 0; rx < 128; rx += 6) {
        rCtx.fillRect(rx, 0, 2, 128);
      }
      const ribTex = new THREE.CanvasTexture(ribCanvas);
      ribTex.wrapS = THREE.RepeatWrapping;
      ribTex.wrapT = THREE.RepeatWrapping;
      ribTex.repeat.set(16, 2);

      ribMat = new THREE.MeshPhysicalMaterial({
        name: 'relax_long_sleeve_rib_material',
        color: sleeveColor,
        map: ribTex,
        roughness: 0.96,
        metalness: 0.0,
        sheen: 0.12,
        side: THREE.DoubleSide
      });
      applyInsideFabricShader(ribMat, () => this.garmentColor, null, this.fabricMicroNormalMap, false);
    } else {
      ribMat = sleeveFabricMat;
    }

    // 1. Turned crewneck ribbed collar contouring neckline
    const collarCurve = new THREE.CylinderGeometry(1.22, 1.34, 0.32, 36, 1, false);
    collarCurve.rotateX(-0.16);
    const crewCollarMesh = new THREE.Mesh(collarCurve, ribMat);
    crewCollarMesh.name = 'attachment_relax_crew_collar';
    crewCollarMesh.position.set(0, 3.24, 0.06);

    // 2. Left extended long sleeve tube
    const armAngle = 0.58;
    const sleeveLength = 2.45;
    const sleeveGeom = new THREE.CylinderGeometry(0.68, 0.84, sleeveLength, 32, 1, true);

    const leftSleeve = new THREE.Mesh(sleeveGeom, sleeveFabricMat);
    leftSleeve.name = 'attachment_relax_left_sleeve';
    const leftOffsetX = -3.25 - (sleeveLength / 2) * Math.sin(armAngle);
    const leftOffsetY = 1.38 - (sleeveLength / 2) * Math.cos(armAngle);
    leftSleeve.position.set(leftOffsetX, leftOffsetY, 0.06);
    leftSleeve.rotation.set(0, 0, -armAngle);

    // Left ribbed wrist cuff
    const cuffGeom = new THREE.CylinderGeometry(0.62, 0.68, 0.44, 32, 1, false);
    const leftCuff = new THREE.Mesh(cuffGeom, ribMat);
    leftCuff.name = 'attachment_relax_left_cuff';
    const leftCuffX = -3.25 - (sleeveLength + 0.20) * Math.sin(armAngle);
    const leftCuffY = 1.38 - (sleeveLength + 0.20) * Math.cos(armAngle);
    leftCuff.position.set(leftCuffX, leftCuffY, 0.06);
    leftCuff.rotation.set(0, 0, -armAngle);

    // 3. Right extended long sleeve tube
    const rightSleeve = new THREE.Mesh(sleeveGeom, sleeveFabricMat);
    rightSleeve.name = 'attachment_relax_right_sleeve';
    const rightOffsetX = 3.25 + (sleeveLength / 2) * Math.sin(armAngle);
    const rightOffsetY = 1.38 - (sleeveLength / 2) * Math.cos(armAngle);
    rightSleeve.position.set(rightOffsetX, rightOffsetY, 0.06);
    rightSleeve.rotation.set(0, 0, armAngle);

    // Right ribbed wrist cuff
    const rightCuff = new THREE.Mesh(cuffGeom, ribMat);
    rightCuff.name = 'attachment_relax_right_cuff';
    const rightCuffX = 3.25 + (sleeveLength + 0.20) * Math.sin(armAngle);
    const rightCuffY = 1.38 - (sleeveLength + 0.20) * Math.cos(armAngle);
    rightCuff.position.set(rightCuffX, rightCuffY, 0.06);
    rightCuff.rotation.set(0, 0, armAngle);

    this.relaxLongSleeveGroup.add(
      crewCollarMesh,
      leftSleeve,
      leftCuff,
      rightSleeve,
      rightCuff
    );

    this.attachmentsGroup.add(this.relaxLongSleeveGroup);
  }


  loadHoodieModel(onDone) {
    if (this.modelsLoaded.hoodie) {
      if (onDone) onDone();
      return;
    }
    if (this.modelsLoading.hoodie) {
      if (onDone) this.hoodieCallbacks.push(onDone);
      return;
    }
    this.modelsLoading.hoodie = true;
    if (onDone) this.hoodieCallbacks.push(onDone);

    const gltfLoader = new GLTFLoader();
    const onTexReady = () => this.markNeedsRender(4);
    const textureLoader = new THREE.TextureLoader();
    const hoodieDiffuse = textureLoader.load(getAssetUrl('/models/hoodie_diffuse.jpg'), onTexReady);
    const hoodieNormal = textureLoader.load(getAssetUrl('/models/hoodie_normal.jpg'), onTexReady);
    const hoodieRoughness = textureLoader.load(getAssetUrl('/models/hoodie_roughness.jpg'), onTexReady);
    const maxAniso = Math.min(this.renderer ? this.renderer.capabilities.getMaxAnisotropy() : 4, 4);
    hoodieDiffuse.colorSpace = THREE.SRGBColorSpace;
    hoodieDiffuse.flipY = false;
    hoodieNormal.flipY = false;
    hoodieRoughness.flipY = false;
    hoodieDiffuse.anisotropy = maxAniso;
    hoodieNormal.anisotropy = maxAniso;
    hoodieRoughness.anisotropy = maxAniso;

    this.hoodieFabricMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(this.garmentColor || '#ffffff'),
      map: this.designManager.texture,
      normalMap: hoodieNormal,
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughness: 0.94,
      metalness: 0.0,
      sheen: 0.95,
      sheenRoughness: 0.48,
      specularIntensity: 0.18,
      clearcoat: 0.0,
      side: THREE.DoubleSide
    });
    applyInsideFabricShader(this.hoodieFabricMaterial, () => this.garmentColor, null, this.fabricMicroNormalMap, false);

    gltfLoader.load(
      getAssetUrl('/models/garmentsaddiction_hoodie.glb'),
      (gltf) => {
        this.realHoodieRoot = new THREE.Group();
        this.realHoodieRoot.name = 'real_hoodie_root';

        const hoodieModel = gltf.scene;

        // Align ModelPosition_Hoodie symmetrically at origin
        const mp = hoodieModel.getObjectByName('ModelPosition_Hoodie');
        if (mp) {
          mp.position.set(0, 0, 0);
          mp.rotation.set(0, 0, 0);
        }

        hoodieModel.traverse((child) => {
          if (child.isMesh) {
            if (child.name === 'Hoodie') {
              child.material = this.hoodieFabricMaterial;
              child.castShadow = false;
              child.receiveShadow = false;
            } else {
              child.visible = false;
            }
          }
        });

        // Center the hoodie model at origin (0, 0, 0)
        hoodieModel.position.set(0, 0, 0);
        this.realHoodieRoot.add(hoodieModel);

        // Setup authentic walk cycle animation
        if (gltf.animations && gltf.animations.length > 0) {
          this.hoodieMixer = new THREE.AnimationMixer(hoodieModel);
          const masterClip = gltf.animations.find(a => a.name === 'WALK_Hoodie') || gltf.animations[0];

          // Subclip the clean, in-place walk cycle (frames 3 to 34 at 30 fps, duration 1.033s)
          // The raw 10.9s master clip contains walk, crouch, jump, side look, and run.
          // Frames 3..34 provide the authentic, smooth in-place runway stride loop with identical start/end keys.
          this.hoodieWalkClip = THREE.AnimationUtils.subclip(masterClip, 'WALK_Loop', 3, 34, 30);
          this.hoodieIdleClip = THREE.AnimationUtils.subclip(masterClip, 'IDLE_Pose', 0, 2, 30);

          this.hoodieWalkAction = this.hoodieMixer.clipAction(this.hoodieWalkClip);
          this.hoodieWalkAction.setLoop(THREE.LoopRepeat, Infinity);
          this.hoodieWalkAction.clampWhenFinished = false;

          this.hoodieIdleAction = this.hoodieMixer.clipAction(this.hoodieIdleClip);
          this.hoodieIdleAction.setLoop(THREE.LoopRepeat, Infinity);
          this.hoodieIdleAction.clampWhenFinished = false;

          // Start in IDLE relaxed symmetrical standing pose
          this.hoodieIdleAction.play();
          this.hoodieMixer.update(0);
        }

        // Chest bone tracking for decal mesh lock
        this.hoodieSpine2Bone = hoodieModel.getObjectByName('mixamorigSpine2');
        if (this.hoodieSpine2Bone) {
          hoodieModel.updateMatrixWorld(true);
          this.realHoodieRoot.updateMatrixWorld(true);

          const invRoot0 = this.realHoodieRoot.matrixWorld.clone().invert();
          this.hoodieSpine2M0 = new THREE.Matrix4().multiplyMatrices(invRoot0, this.hoodieSpine2Bone.matrixWorld);
          this.hoodieInvSpine2M0 = this.hoodieSpine2M0.clone().invert();
        }

        // Attachments rig group that follows chest bone during animation
        this.hoodieDecalsGroup = new THREE.Group();
        this.hoodieDecalsGroup.name = 'hoodie_decals_group';

        // Front Center Metallic Zipper (for Zip Hoodie - strictly follows chest bone during walk & pose)
        const zipMat = new THREE.MeshStandardMaterial({
          color: 0xe0e0e0,
          metalness: 0.92,
          roughness: 0.18
        });
        const zipTrackGeom = new THREE.BoxGeometry(0.045, 2.70, 0.03);
        this.hoodieZipperMesh = new THREE.Mesh(zipTrackGeom, zipMat);
        this.hoodieZipperMesh.position.set(0, 0.22, 1.44);
        this.hoodieZipperMesh.rotation.set(-0.25, 0, 0);

        const pullerGeom = new THREE.BoxGeometry(0.12, 0.26, 0.05);
        const pullerMesh = new THREE.Mesh(pullerGeom, zipMat);
        pullerMesh.position.set(0, 0.85, 0.03);
        this.hoodieZipperMesh.add(pullerMesh);
        this.hoodieZipperMesh.visible = (this.garmentType === 'zip_hoodie');
        this.hoodieDecalsGroup.add(this.hoodieZipperMesh);

        this.realHoodieRoot.add(this.hoodieDecalsGroup);

        this.scene.add(this.realHoodieRoot);
        this.modelsLoaded.hoodie = true;
        this.modelsLoading.hoodie = false;
        this.setAnimationMode(this.animationMode);
        this.applyGarmentTypeVisibility();
        this.triggerLoadedIfReady();

        const cbs = [...this.hoodieCallbacks];
        this.hoodieCallbacks = [];
        cbs.forEach(cb => cb());
      },
      (xhr) => {
        if (xhr && xhr.lengthComputable && xhr.total > 0) {
          const pct = Math.min(99, Math.round((xhr.loaded / xhr.total) * 100));
          this.loadProgress = pct;
          if (this.onLoadProgress) this.onLoadProgress(pct);
        }
      },
      (err) => {
        console.warn('⚠️ Error loading garmentsaddiction hoodie GLB:', err);
        this.modelsLoaded.hoodie = true;
        this.modelsLoading.hoodie = false;
        this.applyGarmentTypeVisibility();
        this.triggerLoadedIfReady(true);
        const cbs = [...this.hoodieCallbacks];
        this.hoodieCallbacks = [];
        cbs.forEach(cb => cb());
      }
    );
  }

  loadRealGarmentModels() {
    this.ensureGarmentModelLoaded('hoodie');
  }

  applyGarmentTypeVisibility() {
    const t = this.garmentType || 'regular_tee';
    const isHoodieFamily = (t === 'hoodie' || t === 'zip_hoodie');
    const isRegularTee = (t === 'regular_tee');
    const isOversizedTshirtFamily = !isHoodieFamily && !isRegularTee;
    const isWalkingOrWaves = (this.animationMode === 'walking' || this.animationMode === 'rotate_walk' || this.animationMode === 'waves');

    // Authentic regular t-shirt model visibility (active in static, turntable, and knit modes)
    if (this.regularTeeRoot) {
      this.regularTeeRoot.visible = isRegularTee && !isWalkingOrWaves;
    }

    // Upper body shirt meshes for oversized t-shirt family and regular t-shirt during walking/waves animation
    const showTshirtMeshes = isOversizedTshirtFamily || (isRegularTee && isWalkingOrWaves);

    if (this.gltfScene) {
      this.gltfScene.visible = showTshirtMeshes;
    }
    if (this.tshirtPivot) {
      this.tshirtPivot.visible = showTshirtMeshes;
      if (this.animationMode !== 'knit') {
        this.tshirtPivot.scale.set(1, 1, 1);
      }
    }
    if (this.tshirtStatic) {
      this.tshirtStatic.visible = isOversizedTshirtFamily && (this.animationMode === 'static' || this.animationMode === 'turntable' || this.animationMode === 'knit');
    }
    if (this.tshirtWaves) {
      this.tshirtWaves.visible = showTshirtMeshes && this.animationMode === 'waves';
    }
    if (this.tshirtWalking) {
      this.tshirtWalking.visible = showTshirtMeshes && (this.animationMode === 'walking' || this.animationMode === 'rotate_walk');
    }
    if (showTshirtMeshes && isWalkingOrWaves && !this.modelsLoaded.tshirtAnimations && !this.modelsLoading.tshirtAnimations) {
      this.loadTshirtAnimations(() => this.setAnimationMode(this.animationMode));
    }

    // Upper body oversized t-shirt scaling & fit geometry
    if (this.tshirtStatic && isOversizedTshirtFamily) {
      if (t === 'cropped_tee') {
        this.tshirtStatic.scale.set(0.0104, 0.0078, 0.0102);
        this.tshirtStatic.position.set(0, -0.427445 + 0.35, 0);
        this.applyTshirtFit('oversized');
      } else if (t === 'sweatshirt' || t === 'sweat_tshirt') {
        this.tshirtStatic.scale.set(0.0102, 0.0100, 0.0103);
        this.tshirtStatic.position.set(0, -0.427445, 0);
        this.applyTshirtFit('oversized');
      } else if (t === 'relax_long_sleeve') {
        this.tshirtStatic.scale.set(0.0104, 0.0100, 0.0104);
        this.tshirtStatic.position.set(0, -0.427445, 0);
        this.applyTshirtFit('oversized');
      } else {
        this.tshirtStatic.scale.set(0.0100, 0.0100, 0.0100);
        this.tshirtStatic.position.set(0, -0.427445, 0);
        this.applyTshirtFit('oversized');
      }
    } else if (isRegularTee && isWalkingOrWaves) {
      this.applyTshirtFit('regular');
    }

    // Maintain native animation transforms
    if (this.tshirtWalking) {
      this.tshirtWalking.scale.set(1.0, 1.0, 1.0);
    }
    if (this.tshirtWaves) {
      this.tshirtWaves.scale.set(1.0, 1.0, 1.0);
    }

    // Real models visibility
    if (this.realHoodieRoot) {
      this.realHoodieRoot.visible = isHoodieFamily;
    }

    // Attachments visibility
    const isSweatshirt = (t === 'sweatshirt' || t === 'sweat_tshirt');
    const isRelaxLongSleeve = (t === 'relax_long_sleeve');
    if (this.attachmentsGroup) {
      this.attachmentsGroup.visible = isSweatshirt || isRelaxLongSleeve;
    }
    if (this.sweatshirtGroup) {
      this.sweatshirtGroup.visible = isSweatshirt;
    }
    if (this.relaxLongSleeveGroup) {
      this.relaxLongSleeveGroup.visible = isRelaxLongSleeve;
    }
    if (this.hoodieZipperMesh) {
      this.hoodieZipperMesh.visible = (t === 'zip_hoodie');
    }
    this.updateDecalVisibility();
  }

  /**
   * Preserves authentic t-shirt master geometry matching the reference design, shape, fit, and sleeves.
   */
  deformTshirtPositions(src, dst, fit = 'regular', unitScale = 1.0, zShift = 0.0) {
    for (let i = 0; i < src.length; i++) {
      dst[i] = src[i];
    }
  }

  /**
   * Applies the selected fit to all t-shirt meshes (static, waves, walking).
   * Restores authentic coordinates and normals from the master model.
   */
  applyTshirtFit(fit = 'oversized') {
    const isRegular = (fit === 'regular' || this.garmentType === 'regular_tee');
    const targetFit = isRegular ? 'regular' : 'oversized';

    if (this.currentTshirtFit === targetFit && this._hasAppliedFit) {
      return;
    }

    const targetGeometry = isRegular ? this.tshirtRegularGeometry : this.tshirtOversizedGeometry;
    if (this.tshirtStatic && targetGeometry && this.tshirtStatic.geometry !== targetGeometry) {
      this.tshirtStatic.geometry = targetGeometry;
    }

    // 1. Static high-resolution master mesh (62,760 vertices, millimeter space)
    if (this.tshirtStatic && this.originalTshirtStaticPositions) {
      const posAttr = this.tshirtStatic.geometry.attributes.position;
      posAttr.array.set(this.originalTshirtStaticPositions);
      posAttr.needsUpdate = true;
      if (this.originalTshirtStaticNormals && this.tshirtStatic.geometry.attributes.normal) {
        this.tshirtStatic.geometry.attributes.normal.array.set(this.originalTshirtStaticNormals);
        this.tshirtStatic.geometry.attributes.normal.needsUpdate = true;
      }
      this.tshirtStatic.geometry.computeBoundingBox();
      this.tshirtStatic.geometry.computeBoundingSphere();
    }

    // 2. Wind Waves animated mesh (16,753 vertices, millimeter space)
    if (this.tshirtWaves && this.originalTshirtWavesPositions) {
      const posAttr = this.tshirtWaves.geometry.attributes.position;
      posAttr.array.set(this.originalTshirtWavesPositions);
      posAttr.needsUpdate = true;
      if (this.originalTshirtWavesNormals && this.tshirtWaves.geometry.attributes.normal) {
        this.tshirtWaves.geometry.attributes.normal.array.set(this.originalTshirtWavesNormals);
        this.tshirtWaves.geometry.attributes.normal.needsUpdate = true;
      }
      this.tshirtWaves.geometry.computeBoundingBox();
      this.tshirtWaves.geometry.computeBoundingSphere();
    }

    // 3. Walking Runway animated mesh (16,753 vertices, meter space with Z offset -1.28m)
    if (this.tshirtWalking && this.originalTshirtWalkingPositions) {
      const posAttr = this.tshirtWalking.geometry.attributes.position;
      posAttr.array.set(this.originalTshirtWalkingPositions);
      posAttr.needsUpdate = true;
      if (this.originalTshirtWalkingNormals && this.tshirtWalking.geometry.attributes.normal) {
        this.tshirtWalking.geometry.attributes.normal.array.set(this.originalTshirtWalkingNormals);
        this.tshirtWalking.geometry.attributes.normal.needsUpdate = true;
      }
      this.tshirtWalking.geometry.computeBoundingBox();
      this.tshirtWalking.geometry.computeBoundingSphere();
    }

    this.currentTshirtFit = targetFit;
    this._hasAppliedFit = true;
  }

  /**
   * Set t-shirt fit directly ('regular' | 'oversized')
   */
  setTshirtFit(fit) {
    const targetType = (fit === 'regular') ? 'regular_tee' : 'oversized_tee';
    this.setGarmentType(targetType);
  }

  updateDecalVisibility() {
    const hasFront = this.designManager ? this.designManager.getLayersBySide('front').length > 0 : false;
    const hasBack = this.designManager ? this.designManager.getLayersBySide('back').length > 0 : false;

    if (this.hoodieDecalMeshFront) this.hoodieDecalMeshFront.visible = hasFront;
    if (this.hoodieDecalMeshBack) this.hoodieDecalMeshBack.visible = hasBack;

    this.updateRegularTeeDecals();
  }

  updateRegularTeeDecals() {
    if (!this.regularTeeMesh || !this.regularTeeDecalsGroup) return;

    while (this.regularTeeDecalsGroup.children.length > 0) {
      const child = this.regularTeeDecalsGroup.children[0];
      this.regularTeeDecalsGroup.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (child.material.map && child.material.map !== this.designManager?.texture && child.material.map !== this.designManager?.decalTexture) {
          child.material.map.dispose();
        }
        child.material.dispose();
      }
    }

    if (!this.designManager || !this.designManager.layers || this.designManager.layers.length === 0) {
      return;
    }

    // Save and temporarily set regularTeeMesh.matrixWorld to identity so DecalGeometry projects accurately in local space
    const savedMatrixWorld = this.regularTeeMesh.matrixWorld.clone();
    this.regularTeeMesh.matrixWorld.identity();

    const isDark = (() => {
      const c = new THREE.Color(this.garmentColor || '#ffffff');
      return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) < 0.45;
    })();

    try {
      this.designManager.layers.forEach((layer) => {
        const side = layer.side || 'front';
        const isFront = (side === 'front');
        const isBack = (side === 'back');
        if (!isFront && !isBack) return;

        let posX, posY, posZ;
        let rot;

        if (isFront) {
          const xNorm = ((layer.x !== undefined ? layer.x : 480) - 480) / 480;
          const yNorm = ((layer.y !== undefined ? layer.y : 720) - 720) / 720;
          posX = xNorm * 0.15;
          posY = 0.08 - yNorm * 0.12;
          posZ = 0.13;
          rot = new THREE.Euler(0, 0, (layer.rotation || 0) * Math.PI / 180);
        } else {
          const xNorm = ((layer.x !== undefined ? layer.x : 1528) - 1528) / 480;
          const yNorm = ((layer.y !== undefined ? layer.y : 1528) - 1528) / 720;
          posX = -xNorm * 0.15;
          posY = 0.08 - yNorm * 0.12;
          posZ = -0.13;
          rot = new THREE.Euler(0, Math.PI, -(layer.rotation || 0) * Math.PI / 180);
        }

        const layerScale = Number.isFinite(layer.scale) ? layer.scale : 1.0;
        const decalSize = Math.max(0.04, Math.min(0.40, layerScale * 0.13));

        let texture = null;
        let aspect = 1.0;

        let imgSource = layer.image;
        if (typeof imgSource === 'string' || (!imgSource && layer.dataUrl)) {
          const srcUrl = typeof imgSource === 'string' ? imgSource : layer.dataUrl;
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            layer.image = img;
            this.updateRegularTeeDecals();
          };
          img.src = srcUrl;
          if (img.complete && img.naturalWidth > 0) {
            imgSource = img;
          }
        } else if (imgSource instanceof HTMLImageElement && !imgSource.complete) {
          imgSource.onload = () => {
            this.updateRegularTeeDecals();
          };
          return;
        }

        if (layer.type === 'image' && imgSource) {
          texture = new THREE.Texture(imgSource);
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.needsUpdate = true;
          aspect = (imgSource.width && imgSource.height) ? (imgSource.width / imgSource.height) : 1.0;
        } else if (layer.type === 'text') {
          const textCanvas = document.createElement('canvas');
          textCanvas.width = 1024;
          textCanvas.height = 512;
          const tCtx = textCanvas.getContext('2d');
          tCtx.clearRect(0, 0, 1024, 512);
          tCtx.fillStyle = layer.textColor || (isDark ? '#ffffff' : '#000000');
          tCtx.textAlign = 'center';
          tCtx.textBaseline = 'middle';
          const fontSize = Math.max(24, Math.min(180, (layer.fontSize || 12) * 5));
          tCtx.font = `bold ${fontSize}px ${layer.fontFamily || 'sans-serif'}`;
          tCtx.fillText(layer.text || 'CUSTOM TEXT', 512, 256);

          texture = new THREE.CanvasTexture(textCanvas);
          texture.colorSpace = THREE.SRGBColorSpace;
          aspect = 2.0;
        }

        if (!texture) return;

        let sizeX = decalSize;
        let sizeY = decalSize / aspect;
        if (aspect < 1) {
          sizeY = decalSize;
          sizeX = decalSize * aspect;
        }

        const sizeVec = new THREE.Vector3(sizeX, sizeY, 0.25);

        try {
          const decalGeo = new DecalGeometry(this.regularTeeMesh, new THREE.Vector3(posX, posY, posZ), rot, sizeVec);
          const decalMat = new THREE.MeshStandardMaterial({
            map: texture,
            transparent: true,
            roughness: 0.98,
            metalness: 0.0,
            side: THREE.FrontSide,
            depthTest: true,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -10.0,
            polygonOffsetUnits: -10.0
          });

          const decalMesh = new THREE.Mesh(decalGeo, decalMat);
          decalMesh.renderOrder = 2;
          this.regularTeeDecalsGroup.add(decalMesh);
        } catch (err) {
          console.warn('Regular tee decal projection error:', err);
        }
      });
    } finally {
      this.regularTeeMesh.matrixWorld.copy(savedMatrixWorld);
    }
  }

  inspectSceneMeshes(label = 'Scene Inspection') {
    const tableData = [];

    const isHierarchyVisible = (obj) => {
      let cur = obj;
      while (cur) {
        if (!cur.visible) return false;
        cur = cur.parent;
      }
      return true;
    };

    this.scene.traverse((obj) => {
      if (obj.isMesh) {
        const mat = obj.material;
        const matName = Array.isArray(mat)
          ? mat.map((m) => m?.name || m?.type || 'none').join(', ')
          : (mat?.name || mat?.type || 'none');
        const matColor = Array.isArray(mat)
          ? mat.map((m) => (m?.color ? '#' + m.color.getHexString() : 'none')).join(', ')
          : (mat?.color ? '#' + mat.color.getHexString() : 'none');
        const mapInfo = Array.isArray(mat)
          ? mat.map((m) => (m?.map ? (m.map.name || 'canvas/texture') + ` (cs:${m.map.colorSpace}, flipY:${m.map.flipY})` : 'none')).join(', ')
          : (mat?.map ? (mat.map.name || 'canvas/texture') + ` (cs:${mat.map.colorSpace}, flipY:${mat.map.flipY})` : 'none');
        const sideInfo = Array.isArray(mat)
          ? mat.map((m) => (m?.side === THREE.DoubleSide ? 'DoubleSide' : (m?.side === THREE.BackSide ? 'BackSide' : 'FrontSide'))).join(', ')
          : (mat?.side === THREE.DoubleSide ? 'DoubleSide' : (mat?.side === THREE.BackSide ? 'BackSide' : 'FrontSide'));
        const normalsCount = obj.geometry?.attributes?.normal ? obj.geometry.attributes.normal.count : 0;
        const vertexCount = obj.geometry?.attributes?.position ? obj.geometry.attributes.position.count : 0;

        tableData.push({
          Name: obj.name || '(unnamed mesh)',
          Parent: obj.parent?.name || '(root)',
          LocalVisible: obj.visible,
          EffectiveVisible: isHierarchyVisible(obj),
          Material: matName,
          Color: matColor,
          Side: sideInfo,
          TextureMap: mapInfo,
          Position: `${obj.position.x.toFixed(2)}, ${obj.position.y.toFixed(2)}, ${obj.position.z.toFixed(2)}`,
          Rotation: `${obj.rotation.x.toFixed(2)}, ${obj.rotation.y.toFixed(2)}, ${obj.rotation.z.toFixed(2)}`,
          Scale: `${obj.scale.x.toFixed(3)}, ${obj.scale.y.toFixed(3)}, ${obj.scale.z.toFixed(3)}`,
          Normals: normalsCount > 0 ? `Yes (${normalsCount} norm / ${vertexCount} vert)` : 'NO NORMALS'
        });
      }
    });

    console.group(`🔍 [GarmentsAddiction 3D Mesh Inspection] ${label} (Garment: ${this.garmentType}, Family: ${this.getGarmentFamily(this.garmentType)})`);
    console.table(tableData);
    console.groupEnd();

    return tableData;
  }

  setAnimationMode(mode) {
    if (mode === 'walk') mode = 'walking';
    if (mode === 'wind') mode = 'waves';
    if (mode === 'none') mode = 'static';
    this.animationMode = mode;

    // Requirement 4 & 5: When animation is on, camera animation should be off.
    // When static is clicked, all animation and camera animation should be off.
    this.cameraAnimationMode = 'none';

    // Ensure animated apparel assets are ready when walking or waves animation is requested
    const isHoodieFamily = (this.garmentType === 'hoodie' || this.garmentType === 'zip_hoodie');
    if ((mode === 'walking' || mode === 'rotate_walk' || mode === 'waves') && !isHoodieFamily && !this.modelsLoaded.tshirtAnimations) {
      this.loadTshirtAnimations(() => {
        this.setAnimationMode(this.animationMode);
      });
      return;
    }

    // Reset current actions
    if (this.mixer) {
      Object.values(this.actions).forEach((a) => a.stop());
    }
    if (mode === 'static') {
      if (this.tshirtStatic) this.tshirtStatic.visible = true;
      if (this.tshirtWaves) this.tshirtWaves.visible = false;
      if (this.tshirtWalking) this.tshirtWalking.visible = false;
      if (this.tshirtPivot) {
        this.tshirtPivot.position.set(0, 0, 0);
        this.tshirtPivot.rotation.set(0, 0, 0);
        this.tshirtPivot.scale.set(1, 1, 1);
      }
      const rootsToReset = [
        this.tshirtPivot,
        this.realHoodieRoot,
        this.regularTeeRoot,
        this.attachmentsGroup
      ].filter(Boolean);
      rootsToReset.forEach((r) => {
        r.position.set(0, (r === this.regularTeeRoot ? 1.25 : 0), 0);
        r.rotation.set(0, 0, 0);
        r.scale.set(
          (r === this.regularTeeRoot ? 12.0 : 1),
          (r === this.regularTeeRoot ? 12.0 : 1),
          (r === this.regularTeeRoot ? 12.0 : 1)
        );
      });
    } else if (mode === 'waves') {
      if (this.tshirtStatic) this.tshirtStatic.visible = false;
      if (this.tshirtWalking) this.tshirtWalking.visible = false;
      if (this.tshirtWaves) {
        this.tshirtWaves.visible = true;
        const action = this.actions.tshirt_waves;
        if (action) {
          action.reset();
          action.setLoop(THREE.LoopRepeat, Infinity);
          action.play();
        }
      }
      if (this.tshirtPivot) this.tshirtPivot.scale.set(1, 1, 1);
    } else if (mode === 'walking') {
      if (this.tshirtStatic) this.tshirtStatic.visible = false;
      if (this.tshirtWaves) this.tshirtWaves.visible = false;
      if (this.tshirtWalking) {
        this.tshirtWalking.visible = true;
        const action = this.actions.tshirt_walking;
        if (action) {
          action.reset();
          action.setLoop(THREE.LoopRepeat, Infinity);
          action.setEffectiveTimeScale(this.walkSpeed || 1.0);
          action.play();
        }
      }
      if (this.tshirtPivot) this.tshirtPivot.scale.set(1, 1, 1);
    } else if (mode === 'knit') {
      if (this.tshirtStatic) this.tshirtStatic.visible = true;
      if (this.tshirtWaves) this.tshirtWaves.visible = false;
      if (this.tshirtWalking) this.tshirtWalking.visible = false;
      this.triggerKnitAnimation();
    } else if (mode === 'turntable') {
      if (this.tshirtStatic) this.tshirtStatic.visible = true;
      if (this.tshirtWaves) this.tshirtWaves.visible = false;
      if (this.tshirtWalking) this.tshirtWalking.visible = false;
      if (this.tshirtPivot) {
        this.tshirtPivot.position.set(0, 0, 0);
        this.tshirtPivot.rotation.x = 0;
        this.tshirtPivot.rotation.z = 0;
        this.tshirtPivot.scale.set(1, 1, 1);
      }
    } else if (mode === 'rotate_walk') {
      if (this.tshirtStatic) this.tshirtStatic.visible = false;
      if (this.tshirtWaves) this.tshirtWaves.visible = false;
      if (this.tshirtWalking) {
        this.tshirtWalking.visible = true;
        const action = this.actions.tshirt_walking;
        if (action) {
          action.reset();
          action.setLoop(THREE.LoopRepeat, Infinity);
          action.setEffectiveTimeScale(this.walkSpeed || 1.0);
          action.play();
        }
      }
      if (this.tshirtPivot) this.tshirtPivot.scale.set(1, 1, 1);
    }

    if (mode !== 'knit') {
      if (this.regularTeeRoot) this.regularTeeRoot.scale.set(12.0, 12.0, 12.0);
      if (this.tshirtPivot) this.tshirtPivot.scale.set(1, 1, 1);
      if (this.realHoodieRoot) this.realHoodieRoot.scale.set(1, 1, 1);
    }
    if (mode !== 'turntable' && mode !== 'rotate_walk') {
      if (this.regularTeeRoot) this.regularTeeRoot.rotation.y = 0;
      if (this.tshirtPivot) this.tshirtPivot.rotation.y = 0;
      if (this.realHoodieRoot) this.realHoodieRoot.rotation.y = 0;
      if (this.attachmentsGroup) this.attachmentsGroup.rotation.y = 0;
    }
    if (mode !== 'walking' && mode !== 'rotate_walk' && mode !== 'waves') {
      if (this.regularTeeRoot) {
        this.regularTeeRoot.position.set(0, 1.25, 0);
        this.regularTeeRoot.rotation.x = 0;
        this.regularTeeRoot.rotation.z = 0;
      }
      if (this.regularTeeMesh?.geometry && this.originalRegularTeePositions) {
        const pos = this.regularTeeMesh.geometry.attributes.position;
        pos.array.set(this.originalRegularTeePositions);
        pos.needsUpdate = true;
        if (this.originalRegularTeeNormals && this.regularTeeMesh.geometry.attributes.normal) {
          this.regularTeeMesh.geometry.attributes.normal.array.set(this.originalRegularTeeNormals);
          this.regularTeeMesh.geometry.attributes.normal.needsUpdate = true;
        }
      }
    }

    if (this.hoodieMixer) {
      if (mode === 'walking' || mode === 'rotate_walk') {
        if (this.hoodieIdleAction) this.hoodieIdleAction.stop();
        if (this.hoodieWalkAction) {
          this.hoodieWalkAction.reset();
          this.hoodieWalkAction.setEffectiveTimeScale(this.walkSpeed || 1.0);
          this.hoodieWalkAction.play();
        }
      } else {
        if (this.hoodieWalkAction) this.hoodieWalkAction.stop();
        if (this.hoodieIdleAction) {
          this.hoodieIdleAction.reset();
          this.hoodieIdleAction.play();
        }
        if (this.hoodieDecalsGroup) {
          this.hoodieDecalsGroup.position.set(0, 0, 0);
          this.hoodieDecalsGroup.quaternion.identity();
        }
      }
    }

    this.applyGarmentTypeVisibility();
    this.markNeedsRender(12);
  }

  zoomIn(amount = 2.0) {
    if (!this.camera || !this.controls) return;
    const offset = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
    const dist = offset.length();
    const newDist = Math.max(this.controls.minDistance || 5, dist - amount);
    offset.setLength(newDist);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
    this.markNeedsRender(8);
  }

  zoomOut(amount = 2.0) {
    if (!this.camera || !this.controls) return;
    const offset = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
    const dist = offset.length();
    const newDist = Math.min(this.controls.maxDistance || 38, dist + amount);
    offset.setLength(newDist);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
    this.markNeedsRender(8);
  }

  async setZoom(enabled) {
    this.isZoomed = Boolean(enabled);
    return await this.setCameraPreset(this.currentCameraView || 'front', this.isZoomed);
  }

  setCameraPreset(view, isZoomed = this.isZoomed) {
    if (typeof isZoomed === 'boolean') {
      this.isZoomed = isZoomed;
    }

    let effectiveView = view;
    if (view === 'zoom') {
      this.isZoomed = !this.isZoomed;
      effectiveView = this.currentCameraView || 'front';
    } else if (view === 'chest') {
      this.isZoomed = true;
      effectiveView = this.currentCameraView || 'front';
    } else if (view) {
      this.currentCameraView = view;
      effectiveView = view;
    } else {
      effectiveView = this.currentCameraView || 'front';
    }

    return new Promise((resolve) => {
      const duration = 0.3;
      const startTime = performance.now();
      const startPos = this.camera.position.clone();
      let targetPos = new THREE.Vector3();

      const isHoodie = (this.garmentType === 'hoodie' || this.garmentType === 'zip_hoodie');
      let controlsTarget = new THREE.Vector3(0, 0, 0);

      if (isHoodie) {
        const centerY = this.isZoomed ? 0.65 : 0.15;
        controlsTarget.set(-0.55, centerY, 0);
        const dist = this.isZoomed ? 14.5 : 23.5;
        switch (effectiveView) {
          case 'front': targetPos.set(-0.55, centerY, dist); break;
          case 'back': targetPos.set(-0.55, centerY, -dist); break;
          case 'side':
          case 'right': targetPos.set(dist - 0.55, centerY, 0); break;
          case 'left': targetPos.set(-dist - 0.55, centerY, 0); break;
          case 'hero': targetPos.set(this.isZoomed ? 8.0 : 11.5, this.isZoomed ? 1.4 : 1.8, this.isZoomed ? 12.0 : 19.0); break;
          default:
            targetPos.set(-0.55, centerY, dist);
            break;
        }
      } else {
        const centerY = this.isZoomed ? 0.75 : 0.20;
        controlsTarget.set(0, centerY, 0);
        const dist = this.isZoomed ? 14.2 : 24.5;
        switch (effectiveView) {
          case 'front':
            targetPos.set(0, centerY, dist);
            break;
          case 'back':
            targetPos.set(0, centerY, -dist);
            break;
          case 'side':
          case 'right':
            targetPos.set(dist, centerY, 0);
            break;
          case 'left':
            targetPos.set(-dist, centerY, 0);
            break;
          case 'hero':
            targetPos.set(this.isZoomed ? 8.2 : 13.0, this.isZoomed ? 1.4 : 1.8, this.isZoomed ? 12.2 : 20.0);
            break;
          default:
            targetPos.set(0, centerY, dist);
            break;
        }
      }

      // Calculate spherical/orbital trajectory relative to controlsTarget so camera never passes through (0,0,0)
      const startRel = new THREE.Vector3().subVectors(startPos, controlsTarget);
      const targetRel = new THREE.Vector3().subVectors(targetPos, controlsTarget);

      const startRadius = Math.sqrt(startRel.x * startRel.x + startRel.z * startRel.z);
      const targetRadius = Math.sqrt(targetRel.x * targetRel.x + targetRel.z * targetRel.z);

      const startAngle = Math.atan2(startRel.x, startRel.z);
      const targetAngle = Math.atan2(targetRel.x, targetRel.z);

      let diffAngle = targetAngle - startAngle;
      while (diffAngle > Math.PI) diffAngle -= 2 * Math.PI;
      while (diffAngle < -Math.PI) diffAngle += 2 * Math.PI;

      // For direct 180° front-to-back rotation, enforce a positive clockwise arc around the garment
      if (Math.abs(Math.abs(diffAngle) - Math.PI) < 0.05) {
        diffAngle = Math.PI;
      }

      const animateCam = (now) => {
        const elapsed = (now - startTime) / 1000;
        const progress = Math.min(elapsed / duration, 1);
        const ease = 1 - Math.pow(1 - progress, 3);

        const currentRadius = THREE.MathUtils.lerp(startRadius, targetRadius, ease);
        const currentAngle = startAngle + diffAngle * ease;
        const currentY = THREE.MathUtils.lerp(startPos.y, targetPos.y, ease);

        this.camera.position.set(
          controlsTarget.x + Math.sin(currentAngle) * currentRadius,
          currentY,
          controlsTarget.z + Math.cos(currentAngle) * currentRadius
        );
        this.controls.target.lerp(controlsTarget, ease);
        if (this.controls.update) this.controls.update();

        if (progress < 1) {
          requestAnimationFrame(animateCam);
        } else {
          resolve();
        }
      };
      requestAnimationFrame(animateCam);
    });
  }

  handleResize() {
    if (!this.container || this.isDisposed || (this.isRecordingVideo && this.recordingFormat !== 'current')) return;
    const w = this.container.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 800);
    const h = this.container.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 600);
    if (w <= 0 || h <= 0) return;
    this.width = w;
    this.height = h;

    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.unifiedMaxPixelRatio || 1.5));

    const isMobilePortrait = window.innerWidth < 768;
    if (this.controls) {
      this.controls.minDistance = isMobilePortrait ? 6.5 : 5.0;
    }
    this.markNeedsRender(8);
  }

  pause() {
    if (this.isRecordingVideo) return; // Prevent background pause during video export
    this.isPaused = true;
    if (this.animFrameId) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
  }

  resume() {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.clock.getDelta(); // Clear delta backlog to avoid sudden jump
    this.markNeedsRender(12);
    if (!this.animFrameId && !this.isDisposed) {
      this.animFrameId = requestAnimationFrame(this.animate);
    }
  }

  animate() {
    if (this.isDisposed || this.isPaused) {
      this.animFrameId = null;
      return;
    }
    this.animFrameId = requestAnimationFrame(this.animate);

    // Throttle animation frame evaluation when tab is inactive to preserve thermal budget
    if (typeof document !== 'undefined' && document.hidden && !this.isRecordingVideo) {
      return;
    }

    // Consistent frame-rate pacing for fixed-size off-aspect exports; native speed for live 'current' capture
    if (this.isRecordingVideo && !this.isScreenRecordingSession && this.recordingFormat !== 'current') {
      const targetInterval = 1000 / (this.recordingFps || 30);
      const now = performance.now();
      if (this._lastRecordRenderTime && (now - this._lastRecordRenderTime) < (targetInterval - 2)) {
        return;
      }
      this._lastRecordRenderTime = now;
    } else if (this.isBackgroundExporting && this.isMobileDevice) {
      // Share mobile GPU gracefully with the background export Worker thread (~24 FPS active preview)
      const now = performance.now();
      if (this._lastBgExportRenderTime && (now - this._lastBgExportRenderTime) < 40) {
        return;
      }
      this._lastBgExportRenderTime = now;
    }

    // Update OrbitControls damping first and skip redundant WebGL draws when completely idle on mobile
    if (this.cameraAnimationMode !== 'rotate' && this.cameraAnimationMode !== 'rotatezoom' && this.controls) {
      if (this.controls.update()) {
        this.markNeedsRender(2);
      }
    }

    const hasContinuousMotion =
      this.isRecordingVideo ||
      this.animationMode !== 'static' ||
      this.cameraAnimationMode !== 'none' ||
      Boolean(this.targetMaterialProps) ||
      this.knitProgress < 0.999;

    if (!hasContinuousMotion && (this.renderFramesRemaining || 0) <= 0) {
      return;
    }
    if (this.renderFramesRemaining > 0) {
      this.renderFramesRemaining -= 1;
    }

    // High-precision clock delta with real-time clamping (never slow motion)
    const rawDelta = this.clock.getDelta();
    const delta = Math.min(Math.max(rawDelta, 0.001), 0.1);

    // Smooth material preset transition (color, sheenColor, roughness, sheen, normalScale)
    if (this.targetMaterialProps) {
      try {
        const lerpSpeed = Math.min(1.0, delta * 8.0);

        const targetColor = this.targetMaterialProps.color instanceof THREE.Color
          ? this.targetMaterialProps.color
          : new THREE.Color(this.targetMaterialProps.color || 0xffffff);

        if (!this.currentColor) {
          this.currentColor = targetColor.clone();
        } else {
          this.currentColor.lerp(targetColor, lerpSpeed);
        }

        const targetSheenColor = this.targetMaterialProps.sheenColor instanceof THREE.Color
          ? this.targetMaterialProps.sheenColor
          : new THREE.Color(
              typeof this.targetMaterialProps.sheenColor === 'string'
                ? (this.targetMaterialProps.sheenColor.startsWith('#') ? this.targetMaterialProps.sheenColor : '#' + this.targetMaterialProps.sheenColor)
                : (this.targetMaterialProps.sheenColor || 0xffffff)
            );

        if (!this.currentSheenColor) {
          this.currentSheenColor = targetSheenColor.clone();
        } else {
          this.currentSheenColor.lerp(targetSheenColor, lerpSpeed);
        }

        const targetRoughness = typeof this.targetMaterialProps.roughness === 'number' ? this.targetMaterialProps.roughness : 0.98;
        this.currentRoughness = THREE.MathUtils.lerp(
          typeof this.currentRoughness === 'number' ? this.currentRoughness : targetRoughness,
          targetRoughness,
          lerpSpeed
        );

        const targetSheen = typeof this.targetMaterialProps.sheen === 'number' ? this.targetMaterialProps.sheen : 0.15;
        this.currentSheen = THREE.MathUtils.lerp(
          typeof this.currentSheen === 'number' ? this.currentSheen : targetSheen,
          targetSheen,
          lerpSpeed
        );

        const targetSheenRoughness = typeof this.targetMaterialProps.sheenRoughness === 'number' ? this.targetMaterialProps.sheenRoughness : 0.75;
        this.currentSheenRoughness = THREE.MathUtils.lerp(
          typeof this.currentSheenRoughness === 'number' ? this.currentSheenRoughness : targetSheenRoughness,
          targetSheenRoughness,
          lerpSpeed
        );

        const targetNormalScale = typeof this.targetMaterialProps.normalScale === 'number' ? this.targetMaterialProps.normalScale : 0.22;
        this.currentNormalScale = THREE.MathUtils.lerp(
          typeof this.currentNormalScale === 'number' ? this.currentNormalScale : targetNormalScale,
          targetNormalScale,
          lerpSpeed
        );

        // Euclidean RGB distance delta
        const dR = this.currentColor.r - targetColor.r;
        const dG = this.currentColor.g - targetColor.g;
        const dB = this.currentColor.b - targetColor.b;
        const colorDist = Math.hypot(dR, dG, dB);
        const isConverged = colorDist < 0.003 && Math.abs(this.currentRoughness - targetRoughness) < 0.003;

        const propsToApply = isConverged ? this.targetMaterialProps : {
          color: this.currentColor,
          sheenColor: this.currentSheenColor,
          roughness: this.currentRoughness,
          sheen: this.currentSheen,
          sheenRoughness: this.currentSheenRoughness,
          normalScale: this.currentNormalScale,
          aoMapIntensity: this.targetMaterialProps.aoMapIntensity
        };

        this.applyMaterialProps(propsToApply);

        if (isConverged) {
          this.currentColor.copy(targetColor);
          this.currentSheenColor.copy(targetSheenColor);
          this.currentRoughness = targetRoughness;
          this.currentSheen = targetSheen;
          this.currentSheenRoughness = targetSheenRoughness;
          this.currentNormalScale = targetNormalScale;
          this.targetMaterialProps = null;
        }
      } catch (err) {
        console.error('⚠️ [GarmentsAddiction] Error during material transition lerp:', err);
        if (this.targetMaterialProps) {
          this.applyMaterialProps(this.targetMaterialProps);
        }
        this.targetMaterialProps = null;
      }
    }

    if (this.mixer) {
      this.mixer.update(delta);
    }
    if (this.hoodieMixer && (this.animationMode === 'walking' || this.animationMode === 'rotate_walk') && (this.garmentType === 'hoodie' || this.garmentType === 'zip_hoodie')) {
      this.hoodieMixer.update(delta);
      if (this.realHoodieRoot) {
        this.realHoodieRoot.updateMatrixWorld(true);
      }

      // Lock front and back decal meshes to upper chest bone during walk animation
      if (this.hoodieSpine2Bone && this.hoodieDecalsGroup && this.realHoodieRoot && this.hoodieInvSpine2M0) {
        this.invRealHoodieRootMatrix.copy(this.realHoodieRoot.matrixWorld).invert();
        this.currentSpine2LocalMatrix.multiplyMatrices(this.invRealHoodieRootMatrix, this.hoodieSpine2Bone.matrixWorld);
        this.hoodieDeltaMatrix.multiplyMatrices(this.currentSpine2LocalMatrix, this.hoodieInvSpine2M0);
        this.hoodieDeltaMatrix.decompose(this.hoodieDecalsGroup.position, this.hoodieDecalsGroup.quaternion, this.tempScale);
        this.hoodieDecalsGroup.updateMatrixWorld(true);
      }
    }

    // Knit animation mode: continuous textile yarn weave & thread growth
    if (this.animationMode === 'knit') {
      this.knitTime = (this.knitTime || 0) + delta * (this.walkSpeed || 1.0) * 3.6;
      const updateKnitTime = (mat) => {
        if (mat?.userData?.shader?.uniforms?.uKnitTime) {
          mat.userData.shader.uniforms.uKnitTime.value = this.knitTime;
        }
      };
      updateKnitTime(this.shirtMaterial);
      updateKnitTime(this.hoodieFabricMaterial);
      updateKnitTime(this.fabricMaterial);
      updateKnitTime(this.decalMaterial);
      updateKnitTime(this.regularTeeMaterial);

      const waveX = Math.sin(this.knitTime) * 0.024;
      const waveY = Math.cos(this.knitTime * 0.85) * 0.016;
      const waveZ = Math.sin(this.knitTime * 1.1) * 0.024;

      const activeRoot = this.getActiveGarmentRoot();
      if (activeRoot) {
        if (this.garmentType === 'regular_tee') {
          activeRoot.scale.set(12.0 * (1 + waveX), 12.0 * (1 + waveY), 12.0 * (1 + waveZ));
        } else {
          activeRoot.scale.set(1 + waveX, 1 + waveY, 1 + waveZ);
        }
      }

      // Micro fabric normal map weave tension oscillation
      const knitPulse = Math.sin(this.knitTime * 1.5) * 0.5 + 0.5;
      if (this.shirtMaterial && this.shirtMaterial.normalScale) {
        const nS = 0.16 + knitPulse * 0.14;
        this.shirtMaterial.normalScale.set(nS, nS);
      }
      if (this.hoodieFabricMaterial && this.hoodieFabricMaterial.normalScale) {
        const nH = 0.28 + knitPulse * 0.18;
        this.hoodieFabricMaterial.normalScale.set(nH, nH);
      }
      if (this.regularTeeMaterial && this.regularTeeMaterial.normalScale) {
        const nR = 0.22 + knitPulse * 0.16;
        this.regularTeeMaterial.normalScale.set(nR, nR);
      }
    } else {
      const resetKnit = (mat) => {
        if (mat?.userData?.shader?.uniforms?.uKnitProgress) {
          mat.userData.shader.uniforms.uKnitProgress.value = 1.0;
        }
      };
      resetKnit(this.shirtMaterial);
      resetKnit(this.hoodieFabricMaterial);
      resetKnit(this.fabricMaterial);
      resetKnit(this.decalMaterial);
      resetKnit(this.regularTeeMaterial);
    }

    // Turntable rotation of garment (when active and not running showcase360 spin)
    const isShowcaseSpin = this.isRecordingVideo && this.recordingMotion === 'showcase360';
    if (!isShowcaseSpin && (this.animationMode === 'turntable' || this.animationMode === 'rotate_walk')) {
      const turnStep = delta * (this.turntableSpeed || 0.8) * 1.5;
      const activeRoot = this.getActiveGarmentRoot();
      if (activeRoot) {
        activeRoot.rotation.y += turnStep;
      }
      if (this.attachmentsGroup && this.attachmentsGroup.visible) {
        this.attachmentsGroup.rotation.y += turnStep;
      }
    }

    // Video recording showcase motion: smooth continuous 360° spin loop synced to real elapsed time
    if (this.isRecordingVideo && this.recordingMotion === 'showcase360') {
      const activeRoot = this.getActiveGarmentRoot();
      const totalDuration = this.recordingDuration || 5;
      const now = performance.now();
      const elapsed = Math.max(0, (now - (this.recordingStartTime || now)) / 1000);
      this.recordingElapsedSec = elapsed;
      const progress = Math.min(1.0, elapsed / totalDuration);
      const loops = totalDuration >= 15 ? 2 : 1;
      const targetAngle = (this.recordingBaseAngle || 0) + progress * (2 * Math.PI * loops);

      if (activeRoot) {
        activeRoot.rotation.y = targetAngle;
      }
      if (this.attachmentsGroup && this.attachmentsGroup.visible) {
        this.attachmentsGroup.rotation.y = targetAngle;
      }
    }

    // Camera animation modes (Verge3D replication)
    const isMotionCycle = (this.animationMode === 'walking' || this.animationMode === 'rotate_walk' || this.animationMode === 'waves');
    const camTargetY = (this.garmentType === 'regular_tee' && !isMotionCycle) ? 0.75 : 0;
    if (this.cameraAnimationMode === 'rotate') {
      this.cameraAngle += delta * 0.55;
      const r = (this.garmentType === 'regular_tee' && !isMotionCycle) ? 16.5 : 24.5;
      this.camera.position.x = Math.sin(this.cameraAngle) * r;
      this.camera.position.z = Math.cos(this.cameraAngle) * r;
      this.camera.position.y = camTargetY;
      this.camera.lookAt(0, camTargetY, 0);
    } else if (this.cameraAnimationMode === 'rotatezoom') {
      this.cameraAngle += delta * 0.55;
      this.cameraZoomTime += delta * 0.75;
      const baseR = (this.garmentType === 'regular_tee' && !isMotionCycle) ? 16.5 : 24.5;
      const r = baseR + Math.sin(this.cameraZoomTime) * 4.5;
      this.camera.position.x = Math.sin(this.cameraAngle) * r;
      this.camera.position.z = Math.cos(this.cameraAngle) * r;
      this.camera.position.y = camTargetY + Math.sin(this.cameraZoomTime * 0.5) * 1.8;
      this.camera.lookAt(0, camTargetY, 0);
    }

    this.renderer.render(this.scene, this.camera);

    // We no longer blit to an offscreen 2D canvas due to performance overhead.
    // The renderer.domElement itself is natively resized for optimal performance.
    
    // Synchronously blit frame directly after render for exact frame pacing
    if (this.isRecordingVideo && this.onRecordingFrame) {
      this.onRecordingFrame(this.recordingCanvas || this.renderer.domElement);
    }
  }



  /**
   * Captures an immutable snapshot of the active 3D garment, baked graphics canvas,
   * material properties, lighting mode, and camera framing so background video export
   * runs in a completely independent thread while the user continues editing.
   */
  async getExportSnapshot() {
    if (this.designManager?.flush) {
      this.designManager.flush();
    }

    const activeRoot = this.getActiveGarmentRoot();
    const matPreset = this.getMaterialPresetForColor(this.garmentColor || '#ffffff');
    const resolveAbsUrl = (path) => {
      const rel = getAssetUrl(path);
      return typeof window !== 'undefined' ? new URL(rel, window.location.href).href : rel;
    };

    let designBitmap = null;
    if (this.designManager?.canvas && typeof createImageBitmap === 'function') {
      designBitmap = await createImageBitmap(this.designManager.canvas);
    }

    let customBgBitmap = null;
    const activeCustomTex = this.customBackgroundTexture || this.customBgTexture;
    if (this.backdropMode === 'custom' && activeCustomTex?.image && typeof createImageBitmap === 'function') {
      try {
        customBgBitmap = await createImageBitmap(activeCustomTex.image);
      } catch (e) {}
    }

    return {
      garmentType: this.garmentType || 'oversized_tee',
      garmentColor: this.garmentColor || '#ffffff',
      backdropMode: this.backdropMode || 'dark',
      animationMode: this.animationMode || 'static',
      walkSpeed: this.walkSpeed || 1.0,
      turntableSpeed: this.turntableSpeed || 0.8,
      acidWashIntensity: this.acidWashIntensity || 0.0,
      rimIntensity: (this.blackPreset && this.blackPreset.rimIntensity !== undefined) ? this.blackPreset.rimIntensity : 2.5,
      materialProps: {
        color: matPreset.color,
        sheenColor: matPreset.sheenColor,
        roughness: matPreset.roughness,
        sheen: matPreset.sheen,
        sheenRoughness: matPreset.sheenRoughness,
        normalScale: matPreset.normalScale,
        aoMapIntensity: matPreset.aoMapIntensity,
        specularIntensity: matPreset.specularIntensity
      },
      cameraPosition: this.camera ? this.camera.position.toArray() : [0, 0.75, 14.2],
      cameraTarget: this.controls ? this.controls.target.toArray() : [0, 0.75, 0],
      cameraAnimationMode: this.cameraAnimationMode || 'none',
      cameraAngle: this.cameraAngle || 0,
      cameraZoomTime: this.cameraZoomTime || 0,
      baseAngle: activeRoot?.rotation.y || 0,
      width: this.width,
      height: this.height,
      designBitmap,
      customBgBitmap,
      assetUrls: {
        tshirtGltf: resolveAbsUrl('/models/tshirt-sizingtest.gltf'),
        hoodieGlb: resolveAbsUrl('/models/garmentsaddiction_hoodie.glb'),
        normalDetails: resolveAbsUrl('/models/normaldetailsv2.jpg'),
        fabricMicroNormal: resolveAbsUrl('/models/NormalFabric.png'),
        aoOutside: resolveAbsUrl('/models/ao_tshirt_outside.jpg'),
        hoodieNormal: resolveAbsUrl('/models/hoodie_normal.jpg'),
        studioHdr: resolveAbsUrl('/models/studio_env.hdr')
      }
    };
  }

  startVideoRecording({
    fps = 30,
    durationSeconds = 5,
    format = 'current',
    motion = 'current',
    backgroundColor = null,
    onFrame = null,
    isScreenSource = false
  } = {}) {
    this.isRecordingVideo = true;
    this.recordingFps = fps;
    this.recordingDuration = durationSeconds;
    this.recordingFormat = format;
    this.recordingMotion = motion;
    this.recordingFrame = 0;
    this.recordingElapsedSec = 0;
    this.onRecordingFrame = onFrame;
    this.recordingStartTime = performance.now();
    this.isScreenRecordingSession = isScreenSource;

    // Determine the solid studio background color matching active studio lighting
    const isLight = this.backdropMode === 'light';
    const solidBg = (backgroundColor && backgroundColor !== 'transparent')
      ? backgroundColor
      : (isLight ? '#f3f4f6' : '#121318');

    this.recordingBgColor = solidBg;

    // Set 3D scene background to solid color or custom device background during recording
    this.originalSceneBackground = this.scene.background;
    const activeCustomTex = this.customBackgroundTexture || this.customBgTexture;
    if (this.backdropMode === 'custom' && activeCustomTex) {
      this.scene.background = activeCustomTex;
    } else {
      this.scene.background = new THREE.Color(solidBg);
    }

    // Preserve interactive orbit controls during 'current' live capture so user actions are recorded freely
    this.preRecordState = {
      controlsEnabled: this.controls ? this.controls.enabled : true,
      width: this.width,
      height: this.height,
      pixelRatio: this.renderer.getPixelRatio(),
      wasResized: false
    };
    if (this.controls) {
      this.controls.enabled = motion === 'showcase360' ? false : this.preRecordState.controlsEnabled;
    }

    // Preserve exact camera position, zoom, and orientation matching screen view
    const activeRoot = this.getActiveGarmentRoot();
    this.recordingBaseAngle = activeRoot?.rotation.y || 0;

    this._lastRecordRenderTime = 0;
    if (!isScreenSource) {
      if (format === 'current') {
        // Keep exact live studio layout, DPR, quality, speed, and aspect ratio.
        // Only adjust to even pixel backing dimensions if odd (required by H.264 encoders), without changing CSS or camera aspect.
        const curW = this.renderer.domElement.width;
        const curH = this.renderer.domElement.height;
        if ((curW % 2 !== 0) || (curH % 2 !== 0)) {
          const evenW = (Math.floor(curW) & ~1) || 2;
          const evenH = (Math.floor(curH) & ~1) || 2;
          this.renderer.setPixelRatio(1);
          this.renderer.setSize(evenW, evenH, false);
          this.preRecordState.wasResized = true;
        }
        this.renderer.render(this.scene, this.camera);
      } else {
        let targetW = 1280;
        let targetH = 720;

        if (format === 'mobile') {
          targetW = 720;
          targetH = 1280;
        } else if (format === 'square') {
          targetW = 720;
          targetH = 720;
        }

        this.renderer.setPixelRatio(1);
        this.renderer.setSize(targetW, targetH, false);
        this.camera.aspect = targetW / targetH;
        this.camera.updateProjectionMatrix();
        this.preRecordState.wasResized = true;

        // Render one immediate frame at the target dimensions before captureStream binds
        this.renderer.render(this.scene, this.camera);
      }
    }

    // Clear clock delta backlog so first recording frame doesn't suffer an accumulated delta jump
    this.clock.getDelta();

    // Use renderer canvas directly for capture
    this.recordingCanvas = this.renderer.domElement;
  }

  stopVideoRecording() {
    if (!this.isRecordingVideo) return;
    const prevMotion = this.recordingMotion;
    this.isRecordingVideo = false;
    this.onRecordingFrame = null;
    this.recordingFrame = 0;
    this.recordingElapsedSec = 0;
    this.isScreenRecordingSession = false;
    this.recordingFormat = null;
    this._lastRecordRenderTime = 0;

    // Restore background if modified
    if (this.originalSceneBackground !== undefined) {
      this.scene.background = this.originalSceneBackground;
      this.originalSceneBackground = undefined;
    }

    if (this.preRecordState) {
      if (this.controls) {
        this.controls.enabled = this.preRecordState.controlsEnabled;
      }
      if (this.preRecordState.wasResized) {
        this.renderer.setSize(this.preRecordState.width, this.preRecordState.height, false);
        this.renderer.setPixelRatio(this.preRecordState.pixelRatio);
        this.camera.aspect = this.preRecordState.width / this.preRecordState.height;
        this.camera.updateProjectionMatrix();
      }
      this.preRecordState = null;
    }

    // Only snap rotation back if auto showcase360 turntable override ran; keep live user rotation intact otherwise
    if (prevMotion === 'showcase360' && this.recordingBaseAngle !== undefined) {
      const activeRoot = this.getActiveGarmentRoot();
      if (activeRoot) activeRoot.rotation.y = this.recordingBaseAngle;
      if (this.attachmentsGroup) this.attachmentsGroup.rotation.y = this.recordingBaseAngle;
    }

    this.recordingCanvas = null;
    this.recordingContext = null;
    this.clock.getDelta(); // Clear delta backlog
    this.markNeedsRender(4);
  }

  captureSnapshot(width = 3840, height = 2160, isTransparent = true) {
    const originalWidth = this.width;
    const originalHeight = this.height;
    const originalRatio = this.renderer.getPixelRatio();
    const origSceneBg = this.scene.background;

    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    const activeCustomTex = this.customBackgroundTexture || this.customBgTexture;
    if (!isTransparent && this.backdropMode === 'custom' && activeCustomTex) {
      this.scene.background = activeCustomTex;
      const imgW = this.customBackgroundImage?.naturalWidth || this.customBackgroundImage?.width || width;
      const imgH = this.customBackgroundImage?.naturalHeight || this.customBackgroundImage?.height || height;
      if (typeof this.fitTextureCover === 'function') {
        this.fitTextureCover(activeCustomTex, imgW, imgH, width, height);
      }
    } else if (isTransparent) {
      this.scene.background = null;
    } else {
      const isLight = this.backdropMode === 'light';
      this.scene.background = new THREE.Color(isLight ? 0xf3f4f6 : 0x121318);
    }

    this.renderer.render(this.scene, this.camera);
    const dataUrl = this.renderer.domElement.toDataURL(isTransparent ? 'image/png' : 'image/jpeg', 0.95);

    this.scene.background = origSceneBg;
    this.renderer.setSize(originalWidth, originalHeight);
    this.renderer.setPixelRatio(originalRatio);
    this.camera.aspect = originalWidth / originalHeight;
    this.camera.updateProjectionMatrix();

    return dataUrl;
  }

  captureGarmentSnapshot(side = 'front', width = 1000, height = 1000) {
    if (!this.renderer || !this.camera || !this.scene) return null;

    // Save camera & controls state
    const originalPos = this.camera.position.clone();
    const originalTarget = this.controls ? this.controls.target.clone() : new THREE.Vector3();
    const originalWidth = this.width;
    const originalHeight = this.height;
    const originalRatio = this.renderer.getPixelRatio();

    // Save garment mesh transforms to ensure neutral flat pose
    const originalTransforms = [];
    const rootsToReset = [
      this.regularTeeRoot,
      this.tshirtPivot,
      this.realHoodieRoot,
      this.attachmentsGroup
    ].filter(Boolean);

    rootsToReset.forEach(r => {
      originalTransforms.push({
        obj: r,
        rotX: r.rotation.x,
        rotY: r.rotation.y,
        rotZ: r.rotation.z,
        posY: r.position.y
      });
      r.rotation.set(0, 0, 0);
      if (r !== this.regularTeeRoot) {
        r.position.y = 0;
      }
    });

    // Framing per garment
    const isHoodie = (this.garmentType === 'hoodie' || this.garmentType === 'zip_hoodie');

    let camZ = 16.5;
    let camY = 0.70;
    let targetY = 0.15;

    if (isHoodie) {
      camZ = 16.5;
      camY = 0.65;
      targetY = 0.15;
    } else if (this.garmentType === 'regular_tee') {
      camZ = 14.5;
      camY = 0.75;
      targetY = 0.75;
    }

    if (side === 'back') {
      rootsToReset.forEach(r => {
        r.rotation.y = Math.PI;
      });
      this.camera.position.set(0, camY, camZ);
    } else {
      rootsToReset.forEach(r => {
        r.rotation.y = 0;
      });
      this.camera.position.set(0, camY, camZ);
    }
    this.camera.lookAt(0, targetY, 0);

    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    // Temporarily hide decals during base garment snapshot so base garment remains clean
    const prevDecalVis = this.decalMaterial.opacity;
    this.decalMaterial.opacity = 0;
    const prevDecalsGroupVis = this.regularTeeDecalsGroup ? this.regularTeeDecalsGroup.visible : true;
    if (this.regularTeeDecalsGroup) this.regularTeeDecalsGroup.visible = false;

    const prevMap = this.shirtMaterial?.map;
    if (this.shirtMaterial) {
      this.shirtMaterial.map = null;
      this.shirtMaterial.color.set(this.garmentColor || '#ffffff');
      this.shirtMaterial.needsUpdate = true;
    }

    // Save and temporarily clear background for pure transparent PNG
    const originalBg = this.scene.background;
    this.scene.background = null;

    this.renderer.render(this.scene, this.camera);
    const dataUrl = this.renderer.domElement.toDataURL('image/png');

    this.decalMaterial.opacity = prevDecalVis;
    if (this.regularTeeDecalsGroup) this.regularTeeDecalsGroup.visible = prevDecalsGroupVis;
    this.scene.background = originalBg;

    if (this.shirtMaterial) {
      this.shirtMaterial.map = prevMap;
      this.shirtMaterial.color.set(0xffffff);
      this.shirtMaterial.needsUpdate = true;
    }

    // Restore garment transforms
    originalTransforms.forEach(t => {
      t.obj.rotation.set(t.rotX, t.rotY, t.rotZ);
      t.obj.position.y = t.posY;
    });

    // Restore camera & renderer state
    this.renderer.setSize(originalWidth, originalHeight);
    this.renderer.setPixelRatio(originalRatio);
    this.camera.position.copy(originalPos);
    if (this.controls) this.controls.target.copy(originalTarget);
    this.camera.aspect = originalWidth / originalHeight;
    this.camera.updateProjectionMatrix();
    if (this.controls) this.controls.update();

    return dataUrl;
  }

  exportGLTF(onComplete, onError) {
    try {
      const exporter = new GLTFExporter();
      let target = null;
      if (this.realHoodieRoot && this.realHoodieRoot.visible) {
        target = this.realHoodieRoot;
      } else if (this.tshirtPivot && this.tshirtPivot.visible) {
        target = this.tshirtPivot;
      } else {
        target = this.tshirtPivot || this.scene;
      }

      exporter.parse(
        target,
        (gltf) => {
          const output = typeof gltf === 'string' ? gltf : JSON.stringify(gltf, null, 2);
          const blob = new Blob([output], { type: 'model/gltf+json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `garmentsaddiction-${this.garmentType || 'garment'}-${Date.now()}.gltf`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          if (onComplete) onComplete();
        },
        (err) => {
          console.error('GLTF Export error:', err);
          if (onError) onError(err);
        },
        { binary: false, embedImages: true }
      );
    } catch (err) {
      console.error('GLTF Export failed:', err);
      if (onError) onError(err);
    }
  }

  dispose() {
    this.isDisposed = true;
    if (this.animFrameId) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
    window.removeEventListener('resize', this.handleResize);
    if (this.renderer && this.renderer.domElement && this.handleCanvasPointerDown) {
      this.renderer.domElement.removeEventListener('pointerdown', this.handleCanvasPointerDown);
    }
    if (this.renderer && this.renderer.domElement && this.renderer.domElement.parentNode) {
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    }
    if (this.renderer) {
      this.renderer.dispose();
    }
    if (this.regularTeeRoot) {
      this.scene.remove(this.regularTeeRoot);
      if (this.regularTeeMesh && this.regularTeeMesh.geometry) {
        this.regularTeeMesh.geometry.dispose();
      }
      if (this.regularTeeMaterial) {
        this.regularTeeMaterial.dispose();
      }
    }
    if (this.designManager && this.designManager.dispose) {
      this.designManager.dispose();
    }
  }
}
