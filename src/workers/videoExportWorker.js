import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { getDarkenedInsideColor, applyInsideFabricShader, createStudioLights } from '../three/fabricShader';

THREE.Cache.enabled = true;

let isStopped = false;
let loopTimer = null;
let renderer = null;
let scene = null;
let camera = null;
let offscreen = null;
let renderState = null;

function loadBitmapTexture(url, { flipY = false, repeat = null, colorSpace = THREE.NoColorSpace } = {}) {
  return new Promise((resolve) => {
    if (!url) {
      resolve(null);
      return;
    }
    try {
      const loader = new THREE.ImageBitmapLoader();
      loader.setOptions({ imageOrientation: flipY ? 'flipY' : 'none' });
      loader.load(
        url,
        (imageBitmap) => {
          const tex = new THREE.Texture(imageBitmap);
          tex.flipY = false; // ImageOrientation already applied on ImageBitmap
          tex.colorSpace = colorSpace;
          tex.anisotropy = 4;
          if (repeat) {
            tex.wrapS = THREE.RepeatWrapping;
            tex.wrapT = THREE.RepeatWrapping;
            tex.repeat.set(repeat[0], repeat[1]);
          } else {
            tex.wrapS = THREE.ClampToEdgeWrapping;
            tex.wrapT = THREE.ClampToEdgeWrapping;
          }
          tex.needsUpdate = true;
          resolve(tex);
        },
        undefined,
        () => resolve(null)
      );
    } catch (e) {
      resolve(null);
    }
  });
}

function applyMaterialProps(mat, props, insideColor) {
  if (!mat || !props) return;
  if (props.roughness !== undefined) mat.roughness = props.roughness;
  if (props.sheen !== undefined) mat.sheen = props.sheen;
  if (props.sheenRoughness !== undefined) mat.sheenRoughness = props.sheenRoughness;
  if (props.sheenColor && mat.sheenColor) mat.sheenColor.set(props.sheenColor);
  if (props.normalScale !== undefined && mat.normalScale) mat.normalScale.set(props.normalScale, props.normalScale);
  if (props.aoMapIntensity !== undefined) mat.aoMapIntensity = props.aoMapIntensity;
  if (props.specularIntensity !== undefined) mat.specularIntensity = props.specularIntensity;
  if (props.sheenColor && mat.specularColor) mat.specularColor.set(props.sheenColor);
  mat.metalness = 0.0;
  mat.side = THREE.DoubleSide;
  mat.needsUpdate = true;

  if (mat.userData?.shader?.uniforms?.uInsideColor && insideColor) {
    mat.userData.shader.uniforms.uInsideColor.value.copy(getDarkenedInsideColor(insideColor));
  }
}

async function setupExportScene(snapshot, width, height, fps, durationSeconds, motion, isMobile = false) {
  offscreen = new OffscreenCanvas(width, height);
  renderer = new THREE.WebGLRenderer({
    canvas: offscreen,
    antialias: !isMobile,
    preserveDrawingBuffer: false,
    alpha: false,
    powerPreference: 'high-performance'
  });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  scene = new THREE.Scene();
  if (snapshot.backdropMode === 'custom' && snapshot.customBgBitmap) {
    const bgTex = new THREE.Texture(snapshot.customBgBitmap);
    bgTex.colorSpace = THREE.SRGBColorSpace;
    bgTex.needsUpdate = true;
    scene.background = bgTex;
  } else {
    const bgHex = snapshot.backdropMode === 'light' ? '#f3f4f6' : '#121318';
    scene.background = new THREE.Color(bgHex);
  }

  camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
  const camPos = snapshot.cameraPosition || [0, 0.75, 14.2];
  const camTarget = snapshot.cameraTarget || [0, 0.75, 0];
  camera.position.set(camPos[0], camPos[1], camPos[2]);
  camera.lookAt(camTarget[0], camTarget[1], camTarget[2]);

  createStudioLights(
    scene,
    snapshot.backdropMode === 'light' ? 'light' : snapshot.backdropMode === 'custom' ? 'custom' : 'studio',
    snapshot.rimIntensity ?? 2.5
  );

  let designTex = null;
  if (snapshot.designBitmap) {
    designTex = new THREE.Texture(snapshot.designBitmap);
    designTex.flipY = false;
    designTex.colorSpace = THREE.SRGBColorSpace;
    designTex.minFilter = THREE.LinearMipmapLinearFilter;
    designTex.magFilter = THREE.LinearFilter;
    designTex.generateMipmaps = true;
    designTex.anisotropy = 4;
    designTex.needsUpdate = true;
  }

  // Load studio HDR environment (bounded wait so export starts swiftly even offline)
  const hdrPromise = new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve();
      }
    }, 2500);
    try {
      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      pmremGenerator.compileEquirectangularShader();
      const rgbeLoader = new RGBELoader();
      rgbeLoader.load(
        snapshot.assetUrls.studioHdr,
        (hdrTex) => {
          if (isStopped) {
            hdrTex.dispose();
            pmremGenerator.dispose();
            return;
          }
          scene.environment = pmremGenerator.fromEquirectangular(hdrTex).texture;
          hdrTex.dispose();
          pmremGenerator.dispose();
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve();
          }
        },
        undefined,
        () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve();
          }
        }
      );
    } catch (e) {
      clearTimeout(timer);
      resolve();
    }
  });

  const isHoodie = snapshot.garmentType === 'hoodie' || snapshot.garmentType === 'zip_hoodie';
  const gltfLoader = new GLTFLoader();

  const microNormal = await loadBitmapTexture(snapshot.assetUrls.fabricMicroNormal, {
    flipY: true,
    repeat: [36, 36]
  });

  let activeRoot = null;
  let mixer = null;
  let hoodieMixer = null;
  let shirtMaterial = null;
  let hoodieFabricMaterial = null;

  if (isHoodie) {
    const hoodieNormal = await loadBitmapTexture(snapshot.assetUrls.hoodieNormal, { flipY: false });
    hoodieFabricMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xffffff),
      map: designTex,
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
    applyInsideFabricShader(
      hoodieFabricMaterial,
      () => snapshot.garmentColor,
      () => snapshot.acidWashIntensity || 0,
      microNormal,
      false
    );
    applyMaterialProps(hoodieFabricMaterial, snapshot.materialProps, snapshot.garmentColor);

    await new Promise((resolve, reject) => {
      gltfLoader.load(
        snapshot.assetUrls.hoodieGlb,
        (gltf) => {
          const root = new THREE.Group();
          const hoodieModel = gltf.scene;
          const mp = hoodieModel.getObjectByName('ModelPosition_Hoodie');
          if (mp) {
            mp.position.set(0, 0, 0);
            mp.rotation.set(0, 0, 0);
          }
          hoodieModel.traverse((child) => {
            if (child.isMesh) {
              if (child.name === 'Hoodie') {
                child.material = hoodieFabricMaterial;
              } else {
                child.visible = false;
              }
            }
          });
          hoodieModel.position.set(0, 0, 0);
          root.add(hoodieModel);

          if (gltf.animations && gltf.animations.length > 0) {
            hoodieMixer = new THREE.AnimationMixer(hoodieModel);
            const masterClip = gltf.animations.find((a) => a.name === 'WALK_Hoodie') || gltf.animations[0];
            const walkClip = THREE.AnimationUtils.subclip(masterClip, 'WALK_Loop', 3, 34, 30);
            const idleClip = THREE.AnimationUtils.subclip(masterClip, 'IDLE_Pose', 0, 2, 30);
            const walkAction = hoodieMixer.clipAction(walkClip);
            walkAction.setLoop(THREE.LoopRepeat, Infinity);
            walkAction.setEffectiveTimeScale(snapshot.walkSpeed || 1.0);
            const idleAction = hoodieMixer.clipAction(idleClip);
            idleAction.setLoop(THREE.LoopRepeat, Infinity);

            if (snapshot.animationMode === 'walking' || snapshot.animationMode === 'rotate_walk') {
              walkAction.play();
            } else {
              idleAction.play();
            }
            hoodieMixer.update(0);
          }

          root.rotation.y = snapshot.baseAngle || 0;
          scene.add(root);
          activeRoot = root;
          resolve();
        },
        undefined,
        reject
      );
    });
  } else {
    const [normalDetails, aoOutside] = await Promise.all([
      loadBitmapTexture(snapshot.assetUrls.normalDetails, { flipY: false }),
      loadBitmapTexture(snapshot.assetUrls.aoOutside, { flipY: false, colorSpace: THREE.LinearSRGBColorSpace })
    ]);

    shirtMaterial = new THREE.MeshPhysicalMaterial({
      map: designTex,
      color: new THREE.Color(0xffffff),
      roughness: 0.94,
      metalness: 0.0,
      sheen: 0.95,
      sheenRoughness: 0.48,
      specularIntensity: 0.18,
      clearcoat: 0.0,
      normalMap: normalDetails,
      normalScale: new THREE.Vector2(0.35, 0.35),
      aoMap: aoOutside,
      aoMapIntensity: 0.55,
      side: THREE.DoubleSide
    });
    applyInsideFabricShader(
      shirtMaterial,
      () => snapshot.garmentColor,
      () => snapshot.acidWashIntensity || 0,
      microNormal,
      true
    );
    applyMaterialProps(shirtMaterial, snapshot.materialProps, snapshot.garmentColor);

    await new Promise((resolve, reject) => {
      gltfLoader.load(
        snapshot.assetUrls.tshirtGltf,
        (gltf) => {
          const tshirtStatic = gltf.scene.getObjectByName('tshirt_static');
          const tshirtWaves = gltf.scene.getObjectByName('tshirt_waves');
          const tshirtWalking = gltf.scene.getObjectByName('tshirt_walking');
          const tshirtPivot = gltf.scene.getObjectByName('tshirt_pivot');
          if (tshirtPivot) {
            tshirtPivot.position.set(0, 0, 0);
            tshirtPivot.scale.set(1, 1, 1);
          }

          ['env_sphere', 'cameradefault_bg', 'camrotate_bg', 'camrotatezoom_bg', '3Dmodelexport', 'Plane.002', 'Plane.003', 'Plane.004', 'Plane.017'].forEach((name) => {
            const obj = gltf.scene.getObjectByName(name);
            if (obj) {
              obj.visible = false;
              if (obj.parent) obj.parent.remove(obj);
            }
          });

          gltf.scene.traverse((child) => {
            if (child.isMesh && child !== tshirtStatic && child !== tshirtWaves && child !== tshirtWalking) {
              child.visible = false;
            }
          });

          if (tshirtStatic) {
            if (tshirtStatic.geometry?.attributes?.uv && !tshirtStatic.geometry.attributes.uv2) {
              tshirtStatic.geometry.attributes.uv2 = tshirtStatic.geometry.attributes.uv;
            }
            tshirtStatic.material = shirtMaterial;
            tshirtStatic.position.set(0, -0.427445, 0);
            tshirtStatic.rotation.set(Math.PI / 2, 0, 0);
            tshirtStatic.scale.set(0.01, 0.01, 0.01);
          }

          if (tshirtWaves) {
            if (tshirtWaves.geometry?.attributes?.uv && !tshirtWaves.geometry.attributes.uv2) {
              tshirtWaves.geometry.attributes.uv2 = tshirtWaves.geometry.attributes.uv;
            }
            tshirtWaves.material = shirtMaterial;
            tshirtWaves.position.set(7.041597, -0.387188, 0.135978);
            tshirtWaves.rotation.set(0, 0, 0);
            tshirtWaves.scale.set(1, 1, 1);
          }

          if (tshirtWalking) {
            if (tshirtWalking.geometry?.attributes?.uv && !tshirtWalking.geometry.attributes.uv2) {
              tshirtWalking.geometry.attributes.uv2 = tshirtWalking.geometry.attributes.uv;
            }
            tshirtWalking.material = shirtMaterial;
            tshirtWalking.position.set(-7.923582, -0.137349, 0);
            tshirtWalking.rotation.set(0, 0, 0);
            tshirtWalking.scale.set(1, 1, 1);
          }

          const animMode = snapshot.animationMode || 'static';
          const showWaves = animMode === 'waves';
          const showWalking = animMode === 'walking' || animMode === 'rotate_walk';
          const showStatic = !showWaves && !showWalking;
          if (tshirtStatic) tshirtStatic.visible = showStatic;
          if (tshirtWaves) tshirtWaves.visible = showWaves;
          if (tshirtWalking) tshirtWalking.visible = showWalking;

          if (gltf.animations && gltf.animations.length > 0) {
            mixer = new THREE.AnimationMixer(gltf.scene);
            gltf.animations.forEach((clip) => {
              if (clip.name === 'tshirt_waves' && showWaves) {
                const action = mixer.clipAction(clip);
                action.setLoop(THREE.LoopRepeat, Infinity);
                action.play();
              } else if (clip.name === 'tshirt_walking' && showWalking) {
                const numTargets = 16;
                const dur = 0.96;
                const dt = dur / (numTargets - 1);
                const times = new Float32Array(numTargets);
                const values = new Float32Array(numTargets * numTargets);
                for (let i = 0; i < numTargets; i++) {
                  times[i] = i * dt;
                  for (let m = 0; m < numTargets; m++) {
                    values[i * numTargets + m] = m === i ? 1.0 : 0.0;
                  }
                }
                const track = new THREE.NumberKeyframeTrack('tshirt_walking.morphTargetInfluences', times, values);
                const smoothClip = new THREE.AnimationClip('tshirt_walking_smooth', dur, [track]);
                const action = mixer.clipAction(smoothClip);
                action.setLoop(THREE.LoopRepeat, Infinity);
                action.setEffectiveTimeScale(snapshot.walkSpeed || 1.0);
                action.play();
              }
            });
          }

          if (tshirtPivot) {
            tshirtPivot.rotation.y = snapshot.baseAngle || 0;
            activeRoot = tshirtPivot;
          }
          scene.add(gltf.scene);
          resolve();
        },
        undefined,
        reject
      );
    });
  }

  await hdrPromise;

  renderState = {
    snapshot,
    fps,
    durationSeconds,
    motion,
    activeRoot,
    mixer,
    hoodieMixer,
    shirtMaterial,
    hoodieFabricMaterial,
    cameraAngle: snapshot.cameraAngle || 0,
    cameraZoomTime: snapshot.cameraZoomTime || 0,
    knitTime: 0,
    baseAngle: snapshot.baseAngle || 0
  };
}

function stepAndRenderFrame(elapsedSec, deltaSec) {
  if (!renderState || !renderer || !scene || !camera || !offscreen) return null;

  const { snapshot, durationSeconds, motion, activeRoot, mixer, hoodieMixer, shirtMaterial, hoodieFabricMaterial } = renderState;

  if (mixer) mixer.update(deltaSec);
  if (hoodieMixer && (snapshot.animationMode === 'walking' || snapshot.animationMode === 'rotate_walk')) {
    hoodieMixer.update(deltaSec);
  }

  if (snapshot.animationMode === 'knit') {
    renderState.knitTime += deltaSec * (snapshot.walkSpeed || 1.0) * 3.6;
    [shirtMaterial, hoodieFabricMaterial].forEach((mat) => {
      if (mat?.userData?.shader?.uniforms?.uKnitTime) {
        mat.userData.shader.uniforms.uKnitTime.value = renderState.knitTime;
      }
    });
    if (activeRoot) {
      const waveX = Math.sin(renderState.knitTime) * 0.024;
      const waveY = Math.cos(renderState.knitTime * 0.85) * 0.016;
      const waveZ = Math.sin(renderState.knitTime * 1.1) * 0.024;
      activeRoot.scale.set(1 + waveX, 1 + waveY, 1 + waveZ);
    }
  }

  if (motion === 'showcase360' && activeRoot) {
    const progress = Math.min(1.0, elapsedSec / Math.max(0.1, durationSeconds));
    const loops = durationSeconds >= 15 ? 2 : 1;
    activeRoot.rotation.y = renderState.baseAngle + progress * (2 * Math.PI * loops);
  } else if ((snapshot.animationMode === 'turntable' || snapshot.animationMode === 'rotate_walk') && activeRoot) {
    activeRoot.rotation.y += deltaSec * (snapshot.turntableSpeed || 0.8) * 1.5;
  }

  if (snapshot.cameraAnimationMode === 'rotate') {
    renderState.cameraAngle += deltaSec * 0.55;
    camera.position.x = Math.sin(renderState.cameraAngle) * 24.5;
    camera.position.z = Math.cos(renderState.cameraAngle) * 24.5;
    camera.position.y = 0;
    camera.lookAt(0, 0, 0);
  } else if (snapshot.cameraAnimationMode === 'rotatezoom') {
    renderState.cameraAngle += deltaSec * 0.55;
    renderState.cameraZoomTime += deltaSec * 0.75;
    const r = 24.5 + Math.sin(renderState.cameraZoomTime) * 4.5;
    camera.position.x = Math.sin(renderState.cameraAngle) * r;
    camera.position.z = Math.cos(renderState.cameraAngle) * r;
    camera.position.y = Math.sin(renderState.cameraZoomTime * 0.5) * 1.8;
    camera.lookAt(0, 0, 0);
  }

  renderer.render(scene, camera);
  return offscreen.transferToImageBitmap();
}

function cleanupWorker() {
  isStopped = true;
  if (loopTimer) {
    clearTimeout(loopTimer);
    loopTimer = null;
  }
  if (scene) {
    scene.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if (m.map) m.map.dispose();
          if (m.normalMap) m.normalMap.dispose();
          if (m.aoMap) m.aoMap.dispose();
          m.dispose();
        });
      }
    });
  }
  if (renderer) {
    renderer.dispose();
    renderer = null;
  }
  scene = null;
  camera = null;
  offscreen = null;
  renderState = null;
}

self.onmessage = async (event) => {
  const data = event.data || {};

  if (data.type === 'INIT') {
    isStopped = false;
    try {
      await setupExportScene(data.snapshot, data.width, data.height, data.fps, data.durationSeconds, data.motion, Boolean(data.isMobile));
      if (isStopped) return;
      const firstBitmap = stepAndRenderFrame(0, 0);
      if (firstBitmap) {
        self.postMessage({ type: 'READY', bitmap: firstBitmap }, [firstBitmap]);
      } else {
        self.postMessage({ type: 'READY' });
      }
    } catch (err) {
      self.postMessage({ type: 'ERROR', error: err?.message || 'Worker WebGL initialization failed' });
      cleanupWorker();
    }
  } else if (data.type === 'START') {
    if (isStopped || !renderState) return;
    const fps = renderState.fps || 30;
    const intervalMs = 1000 / fps;
    const totalMs = Math.max(1000, (renderState.durationSeconds || 5) * 1000);
    const startTime = performance.now();
    let lastFrameTime = startTime;

    const tick = () => {
      if (isStopped || !renderState) return;
      const now = performance.now();
      const elapsedMs = now - startTime;
      const elapsedSec = elapsedMs / 1000;
      const deltaSec = Math.min(0.1, Math.max(0.001, (now - lastFrameTime) / 1000));
      lastFrameTime = now;

      const bitmap = stepAndRenderFrame(elapsedSec, deltaSec);
      const progress = Math.min(99, Math.round((elapsedMs / totalMs) * 100));

      if (bitmap) {
        self.postMessage(
          { type: 'FRAME', bitmap, elapsedSec: Math.min(renderState.durationSeconds, +elapsedSec.toFixed(1)), progress },
          [bitmap]
        );
      }

      if (elapsedMs >= totalMs) {
        self.postMessage({ type: 'COMPLETE' });
        cleanupWorker();
        return;
      }

      const nextDelay = Math.max(4, intervalMs - (performance.now() - now));
      loopTimer = setTimeout(tick, nextDelay);
    };

    loopTimer = setTimeout(tick, intervalMs);
  } else if (data.type === 'STOP') {
    cleanupWorker();
    self.postMessage({ type: 'COMPLETE' });
  }
};
