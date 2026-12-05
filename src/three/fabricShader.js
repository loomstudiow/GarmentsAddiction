import * as THREE from 'three';

/**
 * Calculates a slightly darker shade for the inside of garments.
 * Multiplying in linear RGB by 0.72 preserves the exact hue and chroma
 * of any chosen garment color while rendering an authentic interior shadow/lining.
 */
export function getDarkenedInsideColor(baseColor, factor = 0.72) {
  let c;
  try {
    c = baseColor instanceof THREE.Color ? baseColor.clone() : new THREE.Color(baseColor || '#ffffff');
  } catch (e) {
    c = new THREE.Color(0xffffff);
  }
  c.multiplyScalar(factor);
  return c;
}

/**
 * Inside Fabric Custom Shader Hook
 * Ensures external design prints / decals are strictly rendered on the FRONT faces,
 * while the interior of the shirt is always solid, clean garment fabric color.
 * Eliminates see-through bleed and mirrored reflections inside the collar/hem.
 */
export function applyInsideFabricShader(
  material,
  getInsideColor,
  getAcidWashIntensity,
  fabricMicroNormalMap = null,
  isFlippedFacing = true
) {
  material.customProgramCacheKey = () => `inside-fabric-shader-v13-${isFlippedFacing ? 'flip' : 'norm'}`;
  material.onBeforeCompile = (shader) => {
    const rawInsideColor = typeof getInsideColor === 'function' ? getInsideColor() : getInsideColor;
    shader.uniforms.uInsideColor = { value: getDarkenedInsideColor(rawInsideColor || '#ffffff') };
    shader.uniforms.uAcidWash = {
      value: typeof getAcidWashIntensity === 'function' ? getAcidWashIntensity() || 0.0 : 0.0
    };
    shader.uniforms.uKnitProgress = { value: 1.0 };
    shader.uniforms.uKnitTime = { value: 0.0 };
    shader.uniforms.uFabricMicroNormalMap = { value: fabricMicroNormalMap };
    shader.uniforms.uFabricMicroRepeat = { value: new THREE.Vector2(110.0, 110.0) };
    shader.uniforms.uFabricMicroScale = { value: 0.45 };
    shader.uniforms.uHasFabricMicroNormal = { value: fabricMicroNormalMap ? 1.0 : 0.0 };

    shader.fragmentShader =
      `
      uniform vec3 uInsideColor;
      uniform float uAcidWash;
      uniform float uKnitProgress;
      uniform float uKnitTime;
      uniform sampler2D uFabricMicroNormalMap;
      uniform vec2 uFabricMicroRepeat;
      uniform float uFabricMicroScale;
      uniform float uHasFabricMicroNormal;
    ` + shader.fragmentShader;

    const exteriorCheck = isFlippedFacing ? '!gl_FrontFacing' : 'gl_FrontFacing';
    const interiorCheck = isFlippedFacing ? 'gl_FrontFacing' : '!gl_FrontFacing';

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
      #ifdef USE_MAP
        float knitCoordY = vMapUv.y;
      #elif defined( USE_UV )
        float knitCoordY = vUv.y;
      #else
        float knitCoordY = 1.0;
      #endif

      if (uKnitProgress < 0.999) {
        if (knitCoordY > uKnitProgress) {
          discard;
        }
      }

      #ifdef USE_MAP
        if (${exteriorCheck}) {
          // Exterior fabric: render texture map and graphics
          vec4 sampledDiffuseColor = texture2D( map, vMapUv );
          #ifdef DECODE_VIDEO_TEXTURE
            sampledDiffuseColor = vec4( mix( pow( sampledDiffuseColor.rgb * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ), sampledDiffuseColor.rgb * 0.0773993808, vec3( lessThanEqual( sampledDiffuseColor.rgb, vec3( 0.04045 ) ) ) ), sampledDiffuseColor.w );
          #endif

          // Apply procedural Acid Wash vintage distress if enabled
          if (uAcidWash > 0.01) {
            float noise = fract(sin(dot(vMapUv * 80.0, vec2(12.9898, 78.233))) * 43758.5453);
            float blotch = sin(vMapUv.x * 25.0) * cos(vMapUv.y * 25.0) * 0.5 + 0.5;
            float wash = mix(noise, blotch, 0.65);
            vec3 washedColor = mix(sampledDiffuseColor.rgb, vec3(0.85), wash * 0.35 * uAcidWash);
            sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, washedColor, uAcidWash);
          }

          // Active weaving yarn thread line at knitting growth frontier
          if (uKnitProgress < 0.999) {
            float distEdge = uKnitProgress - knitCoordY;
            if (distEdge < 0.035) {
              float threadWeave = sin(vMapUv.x * 380.0 + uKnitTime * 14.0) * 0.5 + 0.5;
              vec3 yarnPulse = mix(vec3(0.92, 0.96, 1.0), vec3(0.40, 0.65, 1.0), threadWeave);
              sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, yarnPulse, 0.85);
            }
          }

          // Direct diffuse assignment ensures graphic colors are never modulated or tinted by garment color
          diffuseColor = sampledDiffuseColor;
        } else {
          // Pure, pristine interior lining: strictly solid fabric color, zero bleed-through
          diffuseColor.rgb = uInsideColor;
        }
      #else
        if (${interiorCheck}) {
          diffuseColor.rgb = uInsideColor;
        } else if (uKnitProgress < 0.999) {
          float distEdge = uKnitProgress - knitCoordY;
          if (distEdge < 0.035) {
            #ifdef USE_UV
              float threadWeave = sin(vUv.x * 380.0 + uKnitTime * 14.0) * 0.5 + 0.5;
            #else
              float threadWeave = sin(uKnitTime * 14.0) * 0.5 + 0.5;
            #endif
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.8, 1.0), threadWeave * 0.85);
          }
        }
      #endif
      `
    );

    const normalChunk = THREE.ShaderChunk.normal_fragment_maps;
    const modifiedNormalChunk = normalChunk.replace(
      'normal = normalize( tbn * mapN );',
      `
      if (uHasFabricMicroNormal > 0.5) {
        vec3 microN = texture2D( uFabricMicroNormalMap, vNormalMapUv * uFabricMicroRepeat ).xyz * 2.0 - 1.0;
        microN.xy *= uFabricMicroScale;
        mapN = normalize(vec3(mapN.xy + microN.xy, mapN.z * microN.z));
      }
      normal = normalize( tbn * mapN );
      `
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      modifiedNormalChunk
    );

    material.userData.shader = shader;
  };
}

/**
 * Creates the calibrated studio lighting rig shared by both the live viewport and background export worker.
 */
export function createStudioLights(scene, preset = 'studio', rimIntensity = 2.5) {
  const lights = {};

  const keyIntensity = preset === 'light' ? 1.35 : (preset === 'custom' ? 1.40 : 1.45);
  const keyLight = new THREE.DirectionalLight(0xffffff, keyIntensity);
  keyLight.position.set(-4, 7.5, 14);
  scene.add(keyLight);
  lights.key = keyLight;

  const fillLight = new THREE.DirectionalLight(0xf0f4ff, 1.05);
  fillLight.position.set(6, 4, 12);
  scene.add(fillLight);
  lights.fill = fillLight;

  const rimLight = new THREE.DirectionalLight(0x9db0ff, rimIntensity);
  rimLight.position.set(0, 6.5, -12);
  scene.add(rimLight);
  lights.rim = rimLight;

  const rightSideRim = new THREE.DirectionalLight(0x9db0ff, 1.20);
  rightSideRim.position.set(10, 6, -8);
  scene.add(rightSideRim);
  lights.sideRim = rightSideRim;

  const leftSideRim = new THREE.DirectionalLight(0x9db0ff, 1.20);
  leftSideRim.position.set(-10, 6, -8);
  scene.add(leftSideRim);
  lights.leftSideRim = leftSideRim;

  const backKeyLight = new THREE.DirectionalLight(0xffffff, 1.25);
  backKeyLight.position.set(-4, 7.5, -14);
  scene.add(backKeyLight);
  lights.backKey = backKeyLight;

  const frontGraphicLight = new THREE.DirectionalLight(0xffffff, 0.55);
  frontGraphicLight.position.set(0, 1.5, 14);
  scene.add(frontGraphicLight);
  lights.frontGraphic = frontGraphicLight;

  const backGraphicLight = new THREE.DirectionalLight(0xffffff, 0.55);
  backGraphicLight.position.set(0, 1.5, -14);
  scene.add(backGraphicLight);
  lights.backGraphic = backGraphicLight;

  const hemiLight = new THREE.HemisphereLight(0xffffff, 0xcdd6e4, 0.75);
  scene.add(hemiLight);
  lights.hemi = hemiLight;

  const ambIntensity = preset === 'light' ? 0.35 : (preset === 'custom' ? 0.38 : 0.40);
  const ambLight = new THREE.AmbientLight(0xffffff, ambIntensity);
  scene.add(ambLight);
  lights.amb = ambLight;

  return lights;
}
