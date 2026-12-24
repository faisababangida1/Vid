import * as THREE from 'three/webgpu';
import {
  Fn,
  clamp as tslClamp,
  cos,
  dot,
  emissive,
  float,
  fract,
  length,
  mix,
  mrt,
  output,
  pass,
  pow,
  renderOutput,
  sin,
  smoothstep as tslSmoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  ShaderMount,
  defaultObjectSizing,
  defaultPatternSizing,
  flutedGlassFragmentShader,
  getShaderColorFromString,
  liquidMetalFragmentShader,
  paperTextureFragmentShader,
} from '@paper-design/shaders';
import {
  ASPECT_RATIO_DIMENSIONS,
  DIRECTIONAL_LIGHTING_PRESETS,
  type ShaderPreset,
  type ShutterAnglePreset,
  type TrailerProject,
} from '../types/trailer';
import {
  accelerateOut,
  cameraMicroDrift,
  clamp,
  decelerateIn,
  lerp,
  oversizeArrival,
  smoothstep,
} from './physics';
import { getTotalFrames, resolveSceneAtFrame } from './timeline';
import {
  paintDeviceScreenCanvas,
  paintKineticTypographyOverlay,
} from './uiTexturePainter';
import { matchScreenshotByFeatureTag } from './workspaceStore';
import {
  CAMERA_VERB_SPECS,
  isValidCameraVerb,
  resolveDirectionalLightingPreset,
} from './visualDirection';

/**
 * Apache-2.0 @paper-design/shaders catalog wired into the Three.js motion stage
 * for tactile fluted glass, organic paper grain, and liquid-metal accents.
 */
export const PAPER_DESIGN_SHADER_CATALOG = {
  fluted_glass: flutedGlassFragmentShader,
  paper_grain: paperTextureFragmentShader,
  liquid_metal: liquidMetalFragmentShader,
} as const;

const SHADER_PRESET_INDEX: Record<ShaderPreset, number> = {
  mesh_gradient: 0,
  swirl: 1,
  simplex_noise: 2,
  god_rays: 3,
  paper_grain: 4,
  dark_aurora: 5,
  fluted_glass: 6,
};

export function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return true;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return true;
  }
}

export interface ThreeMotionStageOptions {
  preferWebGL2?: boolean;
  isExportStage?: boolean;
  isMobileMemoryGuard?: boolean;
  deferHudComposite?: boolean;
  maxShortEdgePx?: number;
  targetWidth?: number;
  targetHeight?: number;
  onUnexpectedDeviceLost?: () => void;
}

/**
 * Computes mobile-safe live preview pixel dimensions (capped at 540px short edge,
 * DPR = 1, even pixel dimensions) so live preview NEVER allocates a 1080x1920 GPU buffer.
 */
export function resolveLivePreviewDimensions(
  aspectRatio: keyof typeof ASPECT_RATIO_DIMENSIONS,
  maxShortEdgePx = 540
): { width: number; height: number } {
  const full = ASPECT_RATIO_DIMENSIONS[aspectRatio];
  const fullShort = Math.min(full.width, full.height);
  const cap = Math.max(240, Math.min(fullShort, maxShortEdgePx));
  const scale = cap / fullShort;
  return {
    width: Math.max(2, Math.round((full.width * scale) / 2) * 2),
    height: Math.max(2, Math.round((full.height * scale) / 2) * 2),
  };
}

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  const x = -width / 2;
  const y = -height / 2;
  const r = Math.min(radius, width / 2, height / 2);

  shape.moveTo(x + r, y);
  shape.lineTo(x + width - r, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + r);
  shape.lineTo(x + width, y + height - r);
  shape.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  shape.lineTo(x + r, y + height);
  shape.quadraticCurveTo(x, y + height, x, y + height - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  return shape;
}

function createRadialShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(128, 128, 16, 128, 128, 124);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
    g.addColorStop(0.55, 'rgba(0, 0, 0, 0.25)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Unified Frontier GPU Motion Stage:
 * - Three.js `WebGPURenderer` + TSL Node Shaders (`three/webgpu` & `three/tsl`),
 *   compiling seamlessly to WGSL on WebGPU and GLSL on WebGL2.
 * - Single-pass MRT selective emissive bloom + velocity motion blur via `THREE.RenderPipeline`
 *   on hardware GPUs, with automatic lossless direct render path on CPU SwiftShader (`isSoftwareGl`).
 * - Composite 6-part 3D bezel-less glass device rig (`THREE.Group`), true `PerspectiveCamera`
 *   dolly/orbit/micro-drift, Zoom-Into-Detail floating callout plane, and razor-sharp
 *   word-synced kinetic typography.
 */
export class ThreeMotionStageEngine {
  public readonly canvas: HTMLCanvasElement;
  public readonly isSoftwareGl: boolean;
  public readonly forceWebGlBackend: boolean;
  private readonly isExportStage: boolean;
  private readonly isMobileMemoryGuard: boolean;
  private readonly deferHudComposite: boolean;
  private readonly maxShortEdgePx?: number;
  private readonly overrideWidth?: number;
  private readonly overrideHeight?: number;

  private renderer: THREE.WebGPURenderer | null = null;
  private renderPipeline: THREE.RenderPipeline | null = null;
  private bloomNode: ReturnType<typeof bloom> | null = null;
  private initPromise: Promise<void> | null = null;
  private renderChain: Promise<void> = Promise.resolve();
  private disposed = false;
  private pageUnloading = false;
  private resourcesReleased = false;
  private readonly onUnexpectedDeviceLost?: () => void;
  private readonly handlePageUnload: () => void;

  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private envRT: THREE.RenderTarget | null = null;

  // TSL Backdrop & Velocity-Blur Uniforms (driven deterministically by frame index — never wall-clock)
  private uTime = uniform(0);
  private uPreset = uniform(5);
  private uAspect = uniform(0.5625);
  private uPrimary = uniform(new THREE.Color('#10B981'));
  private uAccent = uniform(new THREE.Color('#38BDF8'));
  private uBg = uniform(new THREE.Color('#07111A'));
  private uBrightStage = uniform(0);
  private uVelocity = uniform(new THREE.Vector2(0, 0));
  private uShutterStrength = uniform(0.5);
  private shutterAngleDeg: ShutterAnglePreset = 180;
  private prevMotionSample: { frameIndex: number; sceneId: string; x: number; y: number; z: number } | null = null;

  private backdropMesh!: THREE.Mesh;
  private liquidMetalAccentMesh: THREE.Mesh | null = null;
  private paperShaderMount: ShaderMount | null = null;
  private paperShaderHost: HTMLDivElement | null = null;
  private paperShaderTexture: THREE.CanvasTexture | null = null;
  private paperShaderKind: 'fluted_glass' | 'paper_grain' | 'liquid_metal' | null = null;

  // Free Orbit inspection controls (OrbitControls paused inspection + clean deterministic restore)
  private orbitControls: OrbitControls | null = null;
  private freeOrbitEnabled = false;
  private freeOrbitRafId = 0;
  private savedTimelineCamera: {
    position: THREE.Vector3;
    rotation: THREE.Euler;
    fov: number;
    deviceVisible: boolean;
  } | null = null;
  private lastRenderArgs: {
    frameIndex: number;
    project: TrailerProject;
    imageCache: Map<string, HTMLImageElement>;
    videoCache?: Map<string, HTMLVideoElement>;
  } | null = null;

  // Composite 6-part 3D Bezel-less Glass Device Rig
  private deviceGroup!: THREE.Group;
  private chassisMesh!: THREE.Mesh;
  private bezelMesh!: THREE.Mesh;
  private rimEmissiveMesh!: THREE.Mesh;
  private rimEmissiveMat!: THREE.MeshStandardNodeMaterial;
  private screenMesh!: THREE.Mesh;
  private shadowMesh!: THREE.Mesh;
  private radialShadowTexture: THREE.CanvasTexture | null = null;
  private calloutMesh!: THREE.Mesh;
  private calloutCanvas!: HTMLCanvasElement;
  private calloutTexture!: THREE.CanvasTexture;
  private lastCalloutKey = '';

  private currentDeviceMode: 'portrait' | 'landscape' = 'landscape';

  // High-DPI Dynamic Screen & Typography CanvasTextures
  private screenCanvas!: HTMLCanvasElement;
  private screenCtx!: CanvasRenderingContext2D;
  private screenTexture!: THREE.CanvasTexture;

  private hudScene!: THREE.Scene;
  private hudCamera!: THREE.OrthographicCamera;
  private hudMesh!: THREE.Mesh;
  private directHudMesh!: THREE.Mesh;
  private hudTexNode!: ReturnType<typeof texture>;
  private hudCanvas!: HTMLCanvasElement;
  private hudCtx!: CanvasRenderingContext2D;
  private hudTexture!: THREE.CanvasTexture;
  private lastHudKey = '';
  private lastScreenPaintKey = '';

  private hemiLight!: THREE.HemisphereLight;
  private warmKeyLight!: THREE.DirectionalLight;
  private accentRimLight!: THREE.PointLight;
  private activeBackendLabel: 'WebGPU' | 'WebGL2' = 'WebGL2';
  private width = 1080;
  private height = 1920;

  constructor(targetCanvas?: HTMLCanvasElement, options?: ThreeMotionStageOptions) {
    this.isSoftwareGl = detectSoftwareWebGL();
    this.isExportStage = Boolean(options?.isExportStage);
    this.isMobileMemoryGuard = Boolean(options?.isMobileMemoryGuard);
    this.deferHudComposite = Boolean(options?.deferHudComposite);
    this.maxShortEdgePx = options?.maxShortEdgePx;
    this.overrideWidth = options?.targetWidth;
    this.overrideHeight = options?.targetHeight;
    this.forceWebGlBackend =
      this.isSoftwareGl ||
      this.isExportStage ||
      this.isMobileMemoryGuard ||
      Boolean(options?.preferWebGL2);
    this.onUnexpectedDeviceLost = options?.onUnexpectedDeviceLost;
    this.canvas = targetCanvas || document.createElement('canvas');

    this.handlePageUnload = () => {
      this.pageUnloading = true;
      this.dispose(true);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.handlePageUnload);
      window.addEventListener('beforeunload', this.handlePageUnload);
    }
  }

  public async ensureInitialized(width: number, height: number): Promise<void> {
    if (this.disposed) return;
    if (!this.initPromise) {
      this.initPromise = this.setupEngine(width, height);
    }
    await this.initPromise;
    if (this.disposed) return;
    this.resizeIfNeeded(width, height);
  }

  private async setupEngine(width: number, height: number): Promise<void> {
    this.width = width;
    this.height = height;
    this.canvas.width = width;
    this.canvas.height = height;

    let useForceWebGl = this.forceWebGlBackend;
    const createRendererInstance = (forceWebGL: boolean) =>
      new THREE.WebGPURenderer({
        canvas: this.canvas,
        // Mobile Memory Guard: disable MSAA multi-sample buffers during 1080p export & on constrained devices so VRAM stays < 120 MB
        antialias: !this.isSoftwareGl && !this.isMobileMemoryGuard && !this.isExportStage,
        alpha: false,
        forceWebGL,
        powerPreference: 'high-performance',
      });

    let renderer = createRendererInstance(useForceWebGl);

    const attachDeviceLostHandler = (r: THREE.WebGPURenderer) => {
      const internal = r as unknown as {
        onDeviceLost?: (info: { reason?: string | null; message?: string }) => void;
      };
      internal.onDeviceLost = () => {
        if (this.disposed || this.pageUnloading) return;
        this.dispose(true);
        this.onUnexpectedDeviceLost?.();
      };
    };
    attachDeviceLostHandler(renderer);

    try {
      await renderer.init();
      this.activeBackendLabel = useForceWebGl ? 'WebGL2' : 'WebGPU';
    } catch {
      // Automatic WebGPU -> WebGL2 fallback when WebGPU adapter/device is unavailable
      if (!useForceWebGl && !this.disposed && !this.pageUnloading) {
        try {
          renderer.dispose();
        } catch {
          // Ignore failed WebGPU renderer cleanup
        }
        useForceWebGl = true;
        renderer = createRendererInstance(true);
        attachDeviceLostHandler(renderer);
        try {
          await renderer.init();
          this.activeBackendLabel = 'WebGL2';
        } catch {
          if (!this.disposed && !this.pageUnloading) {
            this.dispose(true);
            this.onUnexpectedDeviceLost?.();
          }
          return;
        }
      } else {
        if (!this.disposed && !this.pageUnloading) {
          this.dispose(true);
          this.onUnexpectedDeviceLost?.();
        }
        return;
      }
    }

    const internalRenderer = renderer as unknown as {
      backend?: {
        device?: {
          popErrorScope?: () => Promise<unknown>;
        };
      };
    };

    // Prevent unhandled OperationError rejections when Dawn/WebGPU drops an instance while Three.js
    // has fire-and-forget synchronous pipeline validation popErrorScope() promises in flight.
    const backendDevice = internalRenderer.backend?.device;
    if (backendDevice && typeof backendDevice.popErrorScope === 'function') {
      const origPopErrorScope = backendDevice.popErrorScope.bind(backendDevice);
      backendDevice.popErrorScope = () => origPopErrorScope().catch(() => null);
    }

    if (this.disposed) {
      renderer.dispose();
      return;
    }

    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer = renderer;

    // Main 3D Scene & PerspectiveCamera
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(47, width / height, 0.1, 60);
    this.camera.position.set(0, 0, 6.2);
    this.scene.add(this.camera);

    // Studio PBR reflections via RoomEnvironment ONLY on unconstrained desktop GPU (never on Mobile Safe Mode / Export!)
    if (!this.isSoftwareGl && !this.isExportStage && !this.isMobileMemoryGuard) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
      this.scene.environment = this.envRT.texture;
      pmrem.dispose();
    }

    this.hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x090d16, 0.85);
    this.scene.add(this.hemiLight);

    this.warmKeyLight = new THREE.DirectionalLight(0xfff4e6, 2.2);
    this.warmKeyLight.position.set(3.6, 4.8, 5.2);
    this.scene.add(this.warmKeyLight);

    this.accentRimLight = new THREE.PointLight(0x38bdf8, 2.6, 16);
    this.accentRimLight.position.set(-3.4, -2.2, 3.2);
    this.scene.add(this.accentRimLight);

    // 1. Tactile TSL Procedural Backdrop Plane + @paper-design/shaders accent plane (desktop GPU only)
    this.buildTslBackdrop();
    this.initPaperDesignAccentLayer();

    // 2. High-DPI Screen CanvasTexture & Composite 6-Part 3D Glass Device Rig
    const initScreenDims = this.getTargetScreenCanvasSize('landscape');
    this.screenCanvas = document.createElement('canvas');
    this.screenCanvas.width = initScreenDims.width;
    this.screenCanvas.height = initScreenDims.height;
    const sCtx = this.screenCanvas.getContext('2d', { alpha: false });
    if (!sCtx) throw new Error('Could not create 2D screen texture context');
    this.screenCtx = sCtx;

    this.screenTexture = new THREE.CanvasTexture(this.screenCanvas);
    this.screenTexture.colorSpace = THREE.SRGBColorSpace;
    this.screenTexture.generateMipmaps = false;
    this.screenTexture.minFilter = THREE.LinearFilter;
    this.screenTexture.magFilter = THREE.LinearFilter;
    this.screenTexture.anisotropy = 1;

    this.calloutCanvas = document.createElement('canvas');
    this.calloutCanvas.width = 520;
    this.calloutCanvas.height = 112;
    this.calloutTexture = new THREE.CanvasTexture(this.calloutCanvas);
    this.calloutTexture.colorSpace = THREE.SRGBColorSpace;
    this.calloutTexture.generateMipmaps = false;
    this.calloutTexture.minFilter = THREE.LinearFilter;
    this.calloutTexture.magFilter = THREE.LinearFilter;

    this.buildCompositeDeviceRig('landscape');

    // 3. Crisp Orthographic Kinetic Typography Overlay Scene (zero post-FX blur or tone-map dimming on text!)
    this.hudCanvas = document.createElement('canvas');
    this.hudCanvas.width = width;
    this.hudCanvas.height = height;
    const hCtx = this.hudCanvas.getContext('2d', { alpha: true });
    if (!hCtx) throw new Error('Could not create 2D HUD overlay context');
    this.hudCtx = hCtx;

    this.hudTexture = new THREE.CanvasTexture(this.hudCanvas);
    this.hudTexture.colorSpace = THREE.SRGBColorSpace;
    this.hudTexture.generateMipmaps = false;
    this.hudTexture.minFilter = THREE.LinearFilter;
    this.hudTexture.magFilter = THREE.LinearFilter;

    this.hudTexNode = texture(this.hudTexture);

    this.hudScene = new THREE.Scene();
    this.hudCamera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.1, 10);
    this.hudCamera.position.z = 1;

    const hudGeo = new THREE.PlaneGeometry(1, 1);
    const hudNodeMat = new THREE.MeshBasicNodeMaterial();
    hudNodeMat.fragmentNode = this.hudTexNode;
    hudNodeMat.blending = THREE.NoBlending;
    hudNodeMat.depthTest = false;
    hudNodeMat.depthWrite = false;
    this.hudMesh = new THREE.Mesh(hudGeo, hudNodeMat);
    this.hudScene.add(this.hudMesh);

    // Camera-locked HUD plane for single-pass direct rendering (WebGL2 / MSAA offscreen export / software-WebGL)
    // Eliminates multi-pass clearDepth() _frameBufferTarget overwrite on hardware MSAA targets.
    const directHudGeo = new THREE.PlaneGeometry(1, 1);
    const directHudMat = new THREE.MeshBasicMaterial({
      map: this.hudTexture,
      transparent: true,
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
    });
    this.directHudMesh = new THREE.Mesh(directHudGeo, directHudMat);
    this.directHudMesh.position.set(0, 0, -1);
    this.directHudMesh.renderOrder = 999;
    this.directHudMesh.frustumCulled = false;
    this.updateDirectHudScale(width, height);
    this.camera.add(this.directHudMesh);

    // 4. Hardware WebGPU Unified Single-Pass TSL RenderPipeline
    //    (Selective MRT Emissive Bloom + Configurable 180deg/240deg Directional Shutter Velocity Blur + Crisp Untonemapped HUD)
    //    Safely bypassed on low-RAM / Mobile Safe Mode / Software-WebGL devices to keep VRAM minimal.
    if (this.activeBackendLabel === 'WebGPU' && !this.isMobileMemoryGuard && !this.isSoftwareGl && !this.isExportStage) {
      try {
        const pipeline = new THREE.RenderPipeline(renderer);
        const scenePass = pass(this.scene, this.camera);
        scenePass.setMRT(
          mrt({
            output: output,
            emissive: emissive,
          })
        );
        const colorTex = scenePass.getTextureNode('output');
        const emissiveTex = scenePass.getTextureNode('emissive');

        const bloomNode = bloom(emissiveTex, 0.65, 0.42, 0.0);
        this.bloomNode = bloomNode;

        // 5-tap directional shutter velocity-blur post pass (180deg = 0.5x frame blur, 240deg = 0.67x)
        const velocityBlurred3D = Fn(() => {
          const baseUv = uv();
          const vel = this.uVelocity.mul(this.uShutterStrength);
          const s0 = colorTex.sample(tslClamp(baseUv.sub(vel.mul(0.8)), 0.002, 0.998)).rgb;
          const s1 = colorTex.sample(tslClamp(baseUv.sub(vel.mul(0.4)), 0.002, 0.998)).rgb;
          const s2 = colorTex.sample(baseUv).rgb;
          const s3 = colorTex.sample(tslClamp(baseUv.add(vel.mul(0.4)), 0.002, 0.998)).rgb;
          const s4 = colorTex.sample(tslClamp(baseUv.add(vel.mul(0.8)), 0.002, 0.998)).rgb;
          const avg = s0.add(s1).add(s2.mul(2.0)).add(s3).add(s4).mul(1 / 6);
          return vec4(avg.add(bloomNode.rgb), float(1.0));
        })();

        const hudPass = pass(this.hudScene, this.hudCamera);
        const hudOut = hudPass.getTextureNode('output');

        const toneMapped3D = renderOutput(
          velocityBlurred3D,
          THREE.ACESFilmicToneMapping,
          THREE.SRGBColorSpace
        );
        const crispHudSrgb = renderOutput(
          vec4(hudOut.rgb, float(1.0)),
          THREE.NoToneMapping,
          THREE.SRGBColorSpace
        );

        pipeline.outputColorTransform = false;
        pipeline.outputNode = vec4(
          mix(toneMapped3D.rgb, crispHudSrgb.rgb, tslClamp(hudOut.a, 0.0, 1.0)),
          float(1.0)
        );
        this.renderPipeline = pipeline;
      } catch {
        this.bloomNode = null;
        this.renderPipeline = null;
      }
    }

    if (!this.isSoftwareGl && typeof renderer.compileAsync === 'function') {
      try {
        await renderer.compileAsync(this.scene, this.camera);
        await renderer.compileAsync(this.hudScene, this.hudCamera);
      } catch {
        // Non-fatal: pipelines fall back to on-demand compilation
      }
    }
  }

  private buildTslBackdrop(): void {
    const fastSwExport = this.isSoftwareGl && this.isExportStage;
    const backdropFn = Fn(() => {
      const pUv = uv();
      const centered = pUv.sub(0.5);
      const aspectCoord = vec2(centered.x.mul(this.uAspect), centered.y);
      const t = this.uTime;

      if (fastSwExport) {
        const wave = sin(aspectCoord.x.mul(3.1).add(t.mul(0.55)))
          .mul(cos(aspectCoord.y.mul(2.5).sub(t.mul(0.42))))
          .mul(0.5)
          .add(0.5);
        const aurora = tslClamp(
          float(1.0).sub(
            aspectCoord.y
              .add(sin(aspectCoord.x.mul(3.4).add(t.mul(0.5))).mul(0.15))
              .abs()
              .mul(2.4)
          ),
          0.0,
          1.0
        );
        const baseCol = mix(this.uBg, this.uPrimary.mul(0.32), wave.mul(0.38));
        const glowCol = mix(baseCol, this.uAccent.mul(0.36), aurora.mul(aurora).mul(0.35));
        const vig = tslClamp(float(1.14).sub(length(centered).mul(0.82)), 0.3, 1.0);
        const darkOut = glowCol.mul(vig);
        const brightPaper = mix(
          vec3(0.955, 0.968, 0.985),
          vec3(0.992, 0.996, 1.0),
          tslClamp(float(1.0).sub(length(centered).mul(0.85)), 0.0, 1.0)
        );
        return mix(darkOut, brightPaper, this.uBrightStage);
      }

      // Spatial micro-grain (anti-banding without per-frame encoder noise bloat)
      const grain = fract(sin(dot(pUv, vec2(12.9898, 78.233))).mul(43758.5453))
        .sub(0.5)
        .mul(0.018);

      // Base silk studio field
      const waveA = sin(aspectCoord.x.mul(3.4).add(t.mul(0.65)))
        .mul(cos(aspectCoord.y.mul(2.9).sub(t.mul(0.48))))
        .mul(0.5)
        .add(0.5);
      const waveB = sin(length(aspectCoord.sub(vec2(sin(t.mul(0.35)).mul(0.22), cos(t.mul(0.28)).mul(0.2)))).mul(5.2).sub(t.mul(0.9)))
        .mul(0.5)
        .add(0.5);

      let col = mix(this.uBg, this.uPrimary.mul(0.26), waveA.mul(0.32)).toVar();
      col.assign(mix(col, this.uAccent.mul(0.22), waveB.mul(0.24)));

      // Preset 6: Fluted Architectural Optical Glass (fine vertical ribbed refraction)
      const fluteMask = tslSmoothstep(float(5.5), float(6.0), this.uPreset);
      const fluteFreq = float(62.0);
      const ribPhase = fract(aspectCoord.x.mul(fluteFreq).add(sin(aspectCoord.y.mul(1.8).add(t.mul(0.3))).mul(0.25)));
      const ribNormal = sin(ribPhase.mul(6.28318));
      const ribSpec = pow(tslClamp(ribNormal.mul(0.5).add(0.5), 0.0, 1.0), float(6.0));
      const flutedCol = mix(
        this.uBg.mul(0.92),
        mix(this.uPrimary, this.uAccent, pUv.y).mul(0.65),
        ribSpec.mul(0.28).add(waveA.mul(0.12))
      );
      col.assign(mix(col, flutedCol, fluteMask));

      // Preset 5: Dark Aurora ribbons
      const auroraMask = tslSmoothstep(float(4.5), float(5.0), this.uPreset).mul(
        float(1.0).sub(fluteMask)
      );
      const ribbon = pow(
        tslClamp(
          float(1.0).sub(
            aspectCoord.y
              .add(sin(aspectCoord.x.mul(3.8).add(t.mul(0.55))).mul(0.16))
              .abs()
              .mul(2.8)
          ),
          0.0,
          1.0
        ),
        float(2.4)
      );
      const auroraCol = mix(
        this.uBg,
        mix(this.uPrimary, this.uAccent, pUv.x).mul(0.85),
        ribbon.mul(0.46)
      );
      col.assign(mix(col, auroraCol, auroraMask));

      // Preset 3: Volumetric Diagonal God Rays
      const raysMask = tslSmoothstep(float(2.5), float(3.0), this.uPreset).mul(
        float(1.0).sub(tslSmoothstep(float(3.5), float(4.0), this.uPreset))
      );
      const rayBeam = pow(
        tslClamp(
          sin(aspectCoord.x.mul(7.5).add(aspectCoord.y.mul(4.2)).sub(t.mul(0.75)))
            .mul(0.5)
            .add(0.5),
          0.0,
          1.0
        ),
        float(3.5)
      );
      const rayCol = col.add(this.uAccent.mul(rayBeam.mul(0.28).mul(pUv.y)));
      col.assign(mix(col, rayCol, raysMask));

      // Soft studio radial vignette + film grain (or clean studio alabaster paper on bright Kinetic Collage UI scenes)
      const dist = length(centered);
      const vig = tslClamp(float(1.16).sub(dist.mul(0.85)), 0.28, 1.0);
      const darkOut = col.mul(vig).add(vec3(grain));
      const brightPaper = mix(
        vec3(0.945, 0.962, 0.984),
        vec3(0.995, 0.998, 1.0),
        tslClamp(float(1.04).sub(dist.mul(0.88)), 0.0, 1.0)
      ).add(vec3(grain.mul(0.35)));
      return mix(darkOut, brightPaper, this.uBrightStage);
    });

    const mat = new THREE.MeshBasicNodeMaterial();
    mat.colorNode = backdropFn();
    mat.depthWrite = false;

    const geo = new THREE.PlaneGeometry(28, 28);
    this.backdropMesh = new THREE.Mesh(geo, mat);
    this.backdropMesh.position.z = -6.5;
    this.scene.add(this.backdropMesh);
  }

  /**
   * Mounts a deterministic, zero-RAF `@paper-design/shaders` offscreen texture plane
   * (liquid-metal / paper-grain / fluted-glass) on unconstrained desktop GPUs, with safe
   * zero-extra-context bypass on Mobile Safe Mode, software WebGL, or offline export.
   */
  private initPaperDesignAccentLayer(): void {
    if (
      typeof document === 'undefined' ||
      this.isSoftwareGl ||
      this.isMobileMemoryGuard ||
      this.isExportStage
    ) {
      return;
    }
    try {
      const host = document.createElement('div');
      host.style.position = 'fixed';
      host.style.left = '-9999px';
      host.style.top = '-9999px';
      host.style.width = '256px';
      host.style.height = '256px';
      host.style.pointerEvents = 'none';
      host.style.opacity = '0';
      document.body.appendChild(host);
      this.paperShaderHost = host;

      const mount = new ShaderMount(
        host,
        PAPER_DESIGN_SHADER_CATALOG.liquid_metal,
        {
          u_fit: 2,
          u_scale: defaultObjectSizing.scale,
          u_rotation: defaultObjectSizing.rotation,
          u_originX: defaultObjectSizing.originX,
          u_originY: defaultObjectSizing.originY,
          u_offsetX: defaultObjectSizing.offsetX,
          u_offsetY: defaultObjectSizing.offsetY,
          u_worldWidth: defaultObjectSizing.worldWidth,
          u_worldHeight: defaultObjectSizing.worldHeight,
          u_colorBack: getShaderColorFromString('#070B14'),
          u_colorTint: getShaderColorFromString('#38BDF8'),
          u_repetition: 2.6,
          u_softness: 0.35,
          u_shiftRed: 0.25,
          u_shiftBlue: 0.35,
          u_distortion: 0.14,
          u_contour: 0.45,
          u_angle: 35,
          u_shape: 1,
          u_isImage: false,
        },
        { preserveDrawingBuffer: true, alpha: true, antialias: false },
        0,
        0,
        1,
        256 * 256
      );
      this.paperShaderMount = mount;
      this.paperShaderKind = 'liquid_metal';

      const tex = new THREE.CanvasTexture(mount.canvasElement);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      this.paperShaderTexture = tex;

      const accentGeo = new THREE.PlaneGeometry(5.6, 5.6);
      const accentMat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.liquidMetalAccentMesh = new THREE.Mesh(accentGeo, accentMat);
      this.liquidMetalAccentMesh.position.set(0, 0, -4.4);
      this.scene.add(this.liquidMetalAccentMesh);
    } catch {
      this.disposePaperShaderResources();
    }
  }

  private disposePaperShaderResources(): void {
    try {
      this.paperShaderMount?.dispose();
    } catch {
      // Ignore shader cleanup error
    }
    this.paperShaderMount = null;
    this.paperShaderKind = null;
    if (this.paperShaderHost?.parentElement) {
      this.paperShaderHost.parentElement.removeChild(this.paperShaderHost);
    }
    this.paperShaderHost = null;
    this.paperShaderTexture?.dispose();
    this.paperShaderTexture = null;
    if (this.liquidMetalAccentMesh) {
      this.scene?.remove(this.liquidMetalAccentMesh);
      this.liquidMetalAccentMesh.geometry?.dispose();
      (this.liquidMetalAccentMesh.material as THREE.Material | undefined)?.dispose();
      this.liquidMetalAccentMesh = null;
    }
  }

  public getBackendLabel(): 'WebGPU' | 'WebGL2' {
    return this.activeBackendLabel;
  }

  public getShutterAngle(): ShutterAnglePreset {
    return this.shutterAngleDeg;
  }

  public setShutterAngle(angle: ShutterAnglePreset): void {
    this.shutterAngleDeg = angle;
    this.uShutterStrength.value = angle === 240 ? 0.67 : angle === 180 ? 0.5 : 0;
  }

  public isFreeOrbitEnabled(): boolean {
    return this.freeOrbitEnabled;
  }

  /**
   * "Free Orbit" 3D Inspection Toggle:
   * Detaches the deterministic timeline camera so the user can orbit/zoom around the 3D scene
   * to verify depth layers, bezel reflections, and lighting. Toggling OFF restores the exact
   * deterministic timeline camera & re-renders the active frame cleanly.
   */
  public setFreeOrbitEnabled(enabled: boolean): void {
    if (this.disposed || !this.camera || !this.renderer) return;
    if (enabled === this.freeOrbitEnabled) return;

    if (enabled) {
      this.freeOrbitEnabled = true;
      this.savedTimelineCamera = {
        position: this.camera.position.clone(),
        rotation: this.camera.rotation.clone(),
        fov: this.camera.fov,
        deviceVisible: this.deviceGroup ? this.deviceGroup.visible : false,
      };

      // Ensure 3D device depth layers & backdrop are clearly inspectable during Free Orbit
      if (this.deviceGroup) {
        const wasHidden = !this.deviceGroup.visible;
        this.deviceGroup.visible = true;
        if (wasHidden && this.lastRenderArgs) {
          const { frameIndex, project, imageCache } = this.lastRenderArgs;
          const desiredMode: 'portrait' | 'landscape' =
            project.format.aspectRatio === '9:16' ? 'portrait' : 'landscape';
          if (desiredMode !== this.currentDeviceMode) {
            this.buildCompositeDeviceRig(desiredMode);
            const screenDims = this.getTargetScreenCanvasSize(desiredMode);
            this.screenCanvas.width = screenDims.width;
            this.screenCanvas.height = screenDims.height;
            this.screenTexture.dispose();
            this.screenTexture = new THREE.CanvasTexture(this.screenCanvas);
            this.screenTexture.colorSpace = THREE.SRGBColorSpace;
            this.screenTexture.generateMipmaps = false;
            this.screenTexture.minFilter = THREE.LinearFilter;
            this.screenTexture.magFilter = THREE.LinearFilter;
            (this.screenMesh.material as THREE.MeshBasicMaterial).map = this.screenTexture;
          }
          const resolved = resolveSceneAtFrame(
            frameIndex,
            project.scenes,
            project.format.bpm,
            project.format.fps
          );
          if (resolved.activeScene.uiSimulation.type === 'none' && this.hudCanvas) {
            this.screenCtx.fillStyle = project.brand.backgroundHex || '#0A1128';
            this.screenCtx.fillRect(0, 0, this.screenCanvas.width, this.screenCanvas.height);
            this.screenCtx.drawImage(
              this.hudCanvas,
              0,
              0,
              this.screenCanvas.width,
              this.screenCanvas.height
            );
          } else {
            paintDeviceScreenCanvas(
              this.screenCtx,
              this.screenCanvas.width,
              this.screenCanvas.height,
              resolved.activeScene,
              resolved,
              project,
              imageCache
            );
          }
          this.screenTexture.needsUpdate = true;
          this.deviceGroup.scale.setScalar(desiredMode === 'portrait' ? 0.72 : 0.86);
          this.deviceGroup.position.set(0, -0.06, 0);
          this.deviceGroup.rotation.set(-0.08, 0.24, 0);
        }
      }
      if (this.directHudMesh) {
        this.directHudMesh.visible = false;
      }

      const controls = new OrbitControls(this.camera, this.canvas);
      controls.enableDamping = false;
      controls.minDistance = 2.4;
      controls.maxDistance = 12.5;
      controls.target.set(0, -0.06, 0);
      controls.update();
      const renderOrbit = () => {
        if (!this.freeOrbitEnabled || this.disposed || !this.renderer) return;
        if (this.directHudMesh) this.directHudMesh.visible = false;
        this.renderer.render(this.scene, this.camera);
      };
      controls.addEventListener('change', renderOrbit);
      this.orbitControls = controls;
      renderOrbit();
    } else {
      this.freeOrbitEnabled = false;
      if (this.freeOrbitRafId) {
        cancelAnimationFrame(this.freeOrbitRafId);
        this.freeOrbitRafId = 0;
      }
      if (this.orbitControls) {
        this.orbitControls.dispose();
        this.orbitControls = null;
      }
      if (this.savedTimelineCamera) {
        this.camera.position.copy(this.savedTimelineCamera.position);
        this.camera.rotation.copy(this.savedTimelineCamera.rotation);
        this.camera.fov = this.savedTimelineCamera.fov;
        this.camera.updateProjectionMatrix();
        this.updateDirectHudScale(this.width, this.height);
        if (this.deviceGroup) {
          this.deviceGroup.visible = this.savedTimelineCamera.deviceVisible;
        }
        this.savedTimelineCamera = null;
      }
      if (this.lastRenderArgs) {
        const { frameIndex, project, imageCache, videoCache } = this.lastRenderArgs;
        void this.renderFrameAt(frameIndex, project, imageCache, videoCache).catch(() => {});
      }
    }
  }

  private getTargetScreenCanvasSize(mode: 'portrait' | 'landscape'): { width: number; height: number } {
    const shortEdge = Math.min(this.width, this.height);
    if (shortEdge <= 600) {
      return mode === 'portrait' ? { width: 440, height: 730 } : { width: 640, height: 460 };
    }
    if ((this.isExportStage && shortEdge <= 800) || this.isMobileMemoryGuard) {
      return mode === 'portrait' ? { width: 660, height: 1096 } : { width: 960, height: 690 };
    }
    return mode === 'portrait' ? { width: 880, height: 1460 } : { width: 1280, height: 920 };
  }

  private disposeDeviceGroupResources(): void {
    if (!this.deviceGroup) return;
    this.scene.remove(this.deviceGroup);
    const meshes = [
      this.chassisMesh,
      this.bezelMesh,
      this.rimEmissiveMesh,
      this.screenMesh,
      this.calloutMesh,
      this.shadowMesh,
    ];
    for (const mesh of meshes) {
      if (!mesh) continue;
      mesh.geometry?.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => m?.dispose());
      } else {
        (mat as THREE.Material | undefined)?.dispose();
      }
    }
  }

  private buildCompositeDeviceRig(mode: 'portrait' | 'landscape'): void {
    this.disposeDeviceGroupResources();

    this.currentDeviceMode = mode;
    const cardW = mode === 'portrait' ? 1.86 : 2.92;
    const cardH = mode === 'portrait' ? 3.12 : 2.08;
    const cornerR = mode === 'portrait' ? 0.22 : 0.16;
    const lowPoly = this.isSoftwareGl || this.isExportStage;
    const fastSwExport = this.isSoftwareGl && this.isExportStage;

    this.deviceGroup = new THREE.Group();

    // Part 1 (Primary Silhouette): Anodized Titanium Extruded Chassis
    const outerShape = createRoundedRectShape(cardW + 0.11, cardH + 0.11, cornerR + 0.03);
    const chassisGeo = new THREE.ExtrudeGeometry(outerShape, {
      depth: 0.11,
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.022,
      bevelSegments: fastSwExport ? 1 : lowPoly ? 2 : 4,
      curveSegments: fastSwExport ? 6 : lowPoly ? 8 : 16,
    });
    chassisGeo.translate(0, 0, -0.12);
    const chassisMat = fastSwExport
      ? new THREE.MeshLambertMaterial({ color: 0x263449 })
      : new THREE.MeshStandardMaterial({
          color: 0x1e293b,
          roughness: 0.36,
          metalness: 0.68,
        });
    this.chassisMesh = new THREE.Mesh(chassisGeo, chassisMat);
    this.deviceGroup.add(this.chassisMesh);

    // Part 2 (Secondary Read): Glossy Obsidian Glass Inner Bezel (roughness contrast >= 0.25)
    const bezelShape = createRoundedRectShape(cardW + 0.04, cardH + 0.04, cornerR + 0.01);
    const bezelGeo = new THREE.ShapeGeometry(bezelShape, fastSwExport ? 6 : lowPoly ? 8 : 16);
    const bezelMat = fastSwExport
      ? new THREE.MeshBasicMaterial({ color: 0x05080f })
      : new THREE.MeshStandardMaterial({
          color: 0x05080f,
          roughness: 0.08,
          metalness: 0.18,
        });
    this.bezelMesh = new THREE.Mesh(bezelGeo, bezelMat);
    this.bezelMesh.position.z = 0.016;
    this.deviceGroup.add(this.bezelMesh);

    // Part 3 (Accent Detail): Selective-Bloom Emissive Rim Strip
    const rimShape = createRoundedRectShape(cardW + 0.065, cardH + 0.065, cornerR + 0.018);
    const rimGeo = new THREE.ShapeGeometry(rimShape, fastSwExport ? 6 : lowPoly ? 8 : 14);
    this.rimEmissiveMat = (fastSwExport
      ? new THREE.MeshBasicMaterial({ color: 0x10b981 })
      : new THREE.MeshStandardNodeMaterial({
          color: 0x10b981,
          emissive: 0x10b981,
          emissiveIntensity: 0.85,
          roughness: 0.2,
        })) as unknown as THREE.MeshStandardNodeMaterial;
    this.rimEmissiveMesh = new THREE.Mesh(rimGeo, this.rimEmissiveMat);
    this.rimEmissiveMesh.position.z = 0.008;
    this.deviceGroup.add(this.rimEmissiveMesh);

    // Part 4: High-Contrast Active Screen Display Plane (toneMapped: false preserves crisp UI whites & colors)
    const screenGeo = new THREE.PlaneGeometry(cardW, cardH);
    const screenMat = new THREE.MeshBasicMaterial({
      map: this.screenTexture,
      color: 0xffffff,
      toneMapped: false,
    });
    this.screenMesh = new THREE.Mesh(screenGeo, screenMat);
    this.screenMesh.position.z = 0.024;
    this.deviceGroup.add(this.screenMesh);

    // Part 5: Elevated 3D Parallax Zoom-Into-Detail Callout Badge Plane
    const calloutGeo = new THREE.PlaneGeometry(1.38, 0.3);
    const calloutMat = new THREE.MeshBasicMaterial({
      map: this.calloutTexture,
      transparent: true,
      toneMapped: false,
      depthWrite: false,
    });
    this.calloutMesh = new THREE.Mesh(calloutGeo, calloutMat);
    this.calloutMesh.position.set(0.32, -cardH * 0.34, 0.22);
    this.calloutMesh.visible = false;
    this.deviceGroup.add(this.calloutMesh);

    // Part 6: Grounded Soft Radial Contact Shadow Plane (reuses cached radial shadow texture)
    if (!this.radialShadowTexture) {
      this.radialShadowTexture = createRadialShadowTexture();
    }
    const shadowGeo = new THREE.PlaneGeometry(cardW * 1.45, cardH * 1.45);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.radialShadowTexture,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this.shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowMesh.position.set(0, -0.14, -0.32);
    this.deviceGroup.add(this.shadowMesh);

    this.scene.add(this.deviceGroup);
  }

  private paintFloatingCalloutPill(label: string, accentHex: string): void {
    const key = `${label}|${accentHex}`;
    if (key === this.lastCalloutKey) return;
    this.lastCalloutKey = key;

    const ctx = this.calloutCanvas.getContext('2d');
    if (!ctx) return;
    const w = this.calloutCanvas.width;
    const h = this.calloutCanvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!label) return;

    ctx.beginPath();
    ctx.roundRect(6, 8, w - 12, h - 16, (h - 16) / 2);
    ctx.fillStyle = 'rgba(9, 14, 24, 0.92)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = accentHex;
    ctx.stroke();

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 34px "Space Grotesk", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, w / 2, h / 2 + 1);
    this.calloutTexture.needsUpdate = true;
  }

  public getHudCanvas(): HTMLCanvasElement {
    return this.hudCanvas;
  }

  private updateDirectHudScale(width: number, height: number): void {
    if (!this.directHudMesh || !this.camera) return;
    const frustumH = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    const frustumW = frustumH * (width / height);
    this.directHudMesh.scale.set(frustumW, frustumH, 1);
  }

  private resizeIfNeeded(width: number, height: number): void {
    if (!this.renderer) return;
    if (this.width === width && this.height === height) return;
    this.width = width;
    this.height = height;
    this.canvas.width = width;
    this.canvas.height = height;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.updateDirectHudScale(width, height);

    this.hudCanvas.width = width;
    this.hudCanvas.height = height;
    this.hudTexture.dispose();
    this.hudTexture = new THREE.CanvasTexture(this.hudCanvas);
    this.hudTexture.colorSpace = THREE.SRGBColorSpace;
    this.hudTexture.generateMipmaps = false;
    this.hudTexture.minFilter = THREE.LinearFilter;
    this.hudTexture.magFilter = THREE.LinearFilter;
    this.hudTexNode.value = this.hudTexture;
    const directMat = this.directHudMesh.material as THREE.MeshBasicMaterial;
    directMat.map = this.hudTexture;
    directMat.needsUpdate = true;
  }

  private async seekVideoForFrame(
    video: HTMLVideoElement,
    localTimeSec: number,
    clipStartSec = 0,
    clipEndSec?: number
  ): Promise<void> {
    if (video.readyState < 1) return;
    const dur = Number.isFinite(video.duration) && video.duration > 0.25 ? video.duration : 5.0;
    const safeStart = Math.max(0, clipStartSec % Math.max(0.5, dur));
    const safeEnd =
      typeof clipEndSec === 'number' && clipEndSec > safeStart + 0.35
        ? Math.min(dur - 0.04, clipEndSec)
        : Math.max(safeStart + 0.35, dur - 0.04);
    const sliceSpan = Math.max(0.35, safeEnd - safeStart);
    const targetSec = Math.min(
      Math.max(0, safeStart + (localTimeSec % sliceSpan)),
      Math.max(0, dur - 0.04)
    );
    const tolerance = this.isExportStage ? 0.03 : 0.16;
    if (Math.abs(video.currentTime - targetSec) <= tolerance) {
      return;
    }

    if (!this.isExportStage) {
      try {
        video.currentTime = targetSec;
      } catch {
        // Non-fatal during interactive preview scrub
      }
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        video.removeEventListener('seeked', done);
        video.removeEventListener('error', done);
        resolve();
      };
      const timer = setTimeout(done, 220);
      video.addEventListener('seeked', done, { once: true });
      video.addEventListener('error', done, { once: true });
      try {
        video.currentTime = targetSec;
      } catch {
        done();
      }
    });
  }

  /**
   * Deterministically renders frame `frameIndex` onto the WebGPU / WebGL2 canvas.
   * Serialized via `this.renderChain` so concurrent React effects never race the GPU pass.
   */
  public async renderFrameAt(
    frameIndex: number,
    project: TrailerProject,
    imageCache: Map<string, HTMLImageElement>,
    videoCache?: Map<string, HTMLVideoElement>
  ): Promise<void> {
    if (this.disposed) return;
    const task = this.renderChain
      .catch(() => {})
      .then(() => this.executeRenderFrameAt(frameIndex, project, imageCache, videoCache));
    this.renderChain = task.catch(() => {});
    await task;
  }

  private async executeRenderFrameAt(
    frameIndex: number,
    project: TrailerProject,
    imageCache: Map<string, HTMLImageElement>,
    videoCache?: Map<string, HTMLVideoElement>
  ): Promise<void> {
    if (this.disposed) return;
    let renderW: number;
    let renderH: number;
    if (this.overrideWidth && this.overrideHeight) {
      renderW = this.overrideWidth;
      renderH = this.overrideHeight;
    } else if (this.maxShortEdgePx) {
      const capped = resolveLivePreviewDimensions(
        project.format.aspectRatio,
        this.maxShortEdgePx
      );
      renderW = capped.width;
      renderH = capped.height;
    } else {
      const aspectDims = ASPECT_RATIO_DIMENSIONS[project.format.aspectRatio];
      renderW = aspectDims.width;
      renderH = aspectDims.height;
    }
    await this.ensureInitialized(renderW, renderH);
    if (!this.renderer || this.disposed) return;

    const { brand, format, scenes } = project;
    const resolved = resolveSceneAtFrame(frameIndex, scenes, format.bpm, format.fps);
    const { activeScene, localFrame, localTimeSec, globalTimeSec, progress, sceneIndex } = resolved;
    const world = activeScene.visualWorld || 'dark_3d_glass';

    // Seek B-roll video deterministically (supporting multi-cut clipStartSec/clipEndSec slicing across shared Omni clips!)
    if (videoCache) {
      const candidateKeys = [
        activeScene.brollAssetId,
        activeScene.clipSlotIndex !== undefined ? `omni-slot-${activeScene.clipSlotIndex}` : undefined,
        `broll-${activeScene.id}`,
      ].filter(Boolean) as string[];
      for (const key of candidateKeys) {
        const videoEl = videoCache.get(key);
        if (videoEl) {
          await this.seekVideoForFrame(
            videoEl,
            localTimeSec,
            activeScene.clipStartSec ?? 0,
            activeScene.clipEndSec
          );
          break;
        }
      }
    }

    if (this.freeOrbitEnabled) {
      // Keep user's interactive Free Orbit inspection camera undisturbed while toggled on
      this.lastRenderArgs = { frameIndex, project, imageCache, videoCache };
      return;
    }
    this.lastRenderArgs = { frameIndex, project, imageCache, videoCache };

    // 1. Update TSL Backdrop, @paper-design/shaders & StyleBible Lighting Uniforms deterministically
    this.uTime.value = globalTimeSec;
    this.uPreset.value = SHADER_PRESET_INDEX[activeScene.shaderPreset] ?? 5;
    this.uAspect.value = renderW / renderH;

    this.uPrimary.value.set(brand.primaryHex);
    this.uAccent.value.set(brand.accentHex);

    const isBrightCollageStage =
      world === 'light_mode_ui' && project.visualDirection === 'kinetic_collage';
    this.uBrightStage.value = isBrightCollageStage ? 1 : 0;
    this.uBg.value.set(isBrightCollageStage ? '#F8FAFC' : brand.backgroundHex);

    // Apply 6-Preset Directional Lighting Rig from Scene or Workspace Style Bible
    const lightingKey = resolveDirectionalLightingPreset(
      activeScene.lightingPreset || project.styleBible?.lightingPreset,
      project.visualDirection
    );
    const lightPreset = DIRECTIONAL_LIGHTING_PRESETS[lightingKey];
    if (this.hemiLight) {
      this.hemiLight.color.set(lightPreset.hemiSky);
      this.hemiLight.groundColor.set(lightPreset.hemiGround);
      this.hemiLight.intensity = lightPreset.hemiIntensity;
    }
    if (this.warmKeyLight) {
      this.warmKeyLight.color.set(lightPreset.keyColor);
      this.warmKeyLight.intensity = lightPreset.keyIntensity;
      this.warmKeyLight.position.set(...lightPreset.keyPos);
    }
    this.accentRimLight.color.set(
      lightingKey === 'golden_rim_right' ? lightPreset.rimColor : brand.accentHex
    );
    this.accentRimLight.intensity = lightPreset.rimIntensity;
    this.accentRimLight.position.set(...lightPreset.rimPos);
    this.rimEmissiveMat.color.set(brand.primaryHex);
    this.rimEmissiveMat.emissive?.set?.(brand.primaryHex);

    // Deterministic @paper-design/shaders frame scrub (zero RAF, exact globalTimeSec * 1000 ms)
    if (this.paperShaderMount && this.paperShaderTexture && this.liquidMetalAccentMesh) {
      const showLiquidAccent =
        !isBrightCollageStage &&
        (activeScene.shaderPreset === 'fluted_glass' ||
          activeScene.shaderPreset === 'dark_aurora' ||
          activeScene.shaderPreset === 'paper_grain');
      this.liquidMetalAccentMesh.visible = showLiquidAccent;
      if (showLiquidAccent) {
        this.paperShaderMount.setUniforms({
          u_fit: 2,
          u_scale: defaultPatternSizing.scale,
          u_rotation: defaultPatternSizing.rotation,
          u_originX: defaultPatternSizing.originX,
          u_originY: defaultPatternSizing.originY,
          u_offsetX: defaultPatternSizing.offsetX,
          u_offsetY: defaultPatternSizing.offsetY,
          u_worldWidth: defaultPatternSizing.worldWidth,
          u_worldHeight: defaultPatternSizing.worldHeight,
          u_colorBack: getShaderColorFromString(brand.backgroundHex || '#070B14'),
          u_colorTint: getShaderColorFromString(brand.accentHex || '#38BDF8'),
        });
        this.paperShaderMount.setFrame(Math.round(globalTimeSec * 1000));
        this.paperShaderTexture.needsUpdate = true;
      }
    }

    // Apply shutter angle from project format / StyleBible unless explicitly overridden
    const effectiveShutter: ShutterAnglePreset =
      project.format.shutterAngleDeg ?? project.styleBible?.shutterAngleDeg ?? this.shutterAngleDeg;
    this.uShutterStrength.value =
      effectiveShutter === 240 ? 0.67 : effectiveShutter === 180 ? 0.5 : 0;

    // 2. Mount the 3D frameless bezel ONLY when showcasing a REAL uploaded screenshot that strictly matches this feature!
    const matchedShot =
      world !== 'airy_light_brand_close' && activeScene.uiSimulation.type === 'floating_3d_screenshot'
        ? matchScreenshotByFeatureTag(
            brand.screenshots,
            activeScene.featureTag,
            `${activeScene.kineticText.headline} ${activeScene.narrationLine}`
          )
        : null;

    const show3dDevice = Boolean(matchedShot);

    this.deviceGroup.visible = show3dDevice;

    if (show3dDevice) {
      // Adapt chassis & bezel finish to Light-Mode (sleek silver-pearl titanium) vs Dark-Mode (obsidian titanium)
      const isLightCard =
        world === 'light_mode_ui' ||
        activeScene.uiSimulation.surfaceTheme === 'light' ||
        project.visualDirection === 'kinetic_collage';
      const chassisMat = this.chassisMesh?.material as
        | THREE.MeshStandardMaterial
        | THREE.MeshLambertMaterial
        | undefined;
      const bezelMat = this.bezelMesh?.material as
        | THREE.MeshStandardMaterial
        | THREE.MeshBasicMaterial
        | undefined;
      const shadowMat = this.shadowMesh?.material as THREE.MeshBasicMaterial | undefined;
      if (chassisMat?.color) {
        chassisMat.color.setHex(isLightCard ? 0xcbd5e1 : 0x1e293b);
      }
      if (bezelMat?.color) {
        bezelMat.color.setHex(isLightCard ? 0xf8fafc : 0x05080f);
      }
      if (shadowMat) {
        shadowMat.opacity = isBrightCollageStage ? 0.22 : 0.58;
      }

      // 2026 Vertical Smartphone Rule: on 9:16 reels/TikTok, default to crisp vertical portrait smartphone frame
      // (NEVER show a cropped horizontal tablet mockup on 9:16!)
      let desiredMode: 'portrait' | 'landscape' =
        format.aspectRatio === '9:16' ? 'portrait' : 'landscape';
      if (activeScene.uiSimulation.type === 'floating_3d_screenshot') {
        const sIdx = clamp(
          activeScene.uiSimulation.screenshotIndex ?? 0,
          0,
          Math.max(0, brand.screenshots.length - 1)
        );
        const shot = brand.screenshots[sIdx];
        if (shot && shot.height > shot.width * 1.1) {
          desiredMode = 'portrait';
        } else if (shot && format.aspectRatio !== '9:16' && shot.width > shot.height * 1.15) {
          desiredMode = 'landscape';
        }
      }
      if (desiredMode !== this.currentDeviceMode) {
        this.buildCompositeDeviceRig(desiredMode);
        const screenDims = this.getTargetScreenCanvasSize(desiredMode);
        this.screenCanvas.width = screenDims.width;
        this.screenCanvas.height = screenDims.height;
        this.screenTexture.dispose();
        this.screenTexture = new THREE.CanvasTexture(this.screenCanvas);
        this.screenTexture.colorSpace = THREE.SRGBColorSpace;
        this.screenTexture.generateMipmaps = false;
        this.screenTexture.minFilter = THREE.LinearFilter;
        this.screenTexture.magFilter = THREE.LinearFilter;
        (this.screenMesh.material as THREE.MeshBasicMaterial).map = this.screenTexture;
      }

      // Paint active interactive screen texture (keyed by project.id to prevent Video #1 cache bleed-over!)
      const fastSwExport = this.isSoftwareGl && this.isExportStage;
      const paintStepFrame =
        fastSwExport && localFrame > 10 && localFrame % 2 !== 0 ? localFrame - 1 : localFrame;
      const screenKey = `${project.id}|${activeScene.id}|${project.visualDirection}|${world}|${paintStepFrame}|${this.screenCanvas.width}x${this.screenCanvas.height}`;
      if (!fastSwExport || screenKey !== this.lastScreenPaintKey) {
        this.lastScreenPaintKey = screenKey;
        paintDeviceScreenCanvas(
          this.screenCtx,
          this.screenCanvas.width,
          this.screenCanvas.height,
          activeScene,
          resolved,
          project,
          imageCache
        );
        this.screenTexture.needsUpdate = true;
      }

      // Motionmaxxing oversize arrival (1.06 -> 1.0 in 10f/20f) + 3D tilt + continuous life
      const arrival = oversizeArrival(localFrame, format.fps, 1.06);
      const rig = activeScene.cameraRig;

      const baseScale =
        format.aspectRatio === '9:16'
          ? desiredMode === 'portrait'
            ? 0.78
            : 0.68
          : format.aspectRatio === '1:1'
            ? 0.84
            : 0.96;

      // HyperFrames hero transition entrance (match_scale / whip_pan; hard_beat_cut is instant!)
      let transitionX = 0;
      let transitionScale = 1.0;
      const transFrames = Math.max(1, Math.round(format.fps * 0.26));
      if (sceneIndex > 0 && localFrame < transFrames) {
        const tNorm = localFrame / transFrames;
        if (activeScene.transitionIn === 'whip_pan') {
          transitionX = (1 - decelerateIn(tNorm)) * 2.1;
        } else if (activeScene.transitionIn === 'match_scale') {
          transitionScale = lerp(1.16, 1.0, decelerateIn(tNorm));
        }
      }

      // Outgoing match_scale / whip_pan pre-acceleration in final 6 frames when next scene uses hero transition
      if (
        resolved.nextScene &&
        resolved.nextScene.transitionIn !== 'hard_beat_cut' &&
        resolved.sceneDurationFrames - localFrame <= 8
      ) {
        const outT = 1 - (resolved.sceneDurationFrames - localFrame) / 8;
        if (resolved.nextScene.transitionIn === 'whip_pan') {
          transitionX -= accelerateOut(outT) * 1.4;
        } else if (resolved.nextScene.transitionIn === 'match_scale') {
          transitionScale *= lerp(1.0, 1.12, accelerateOut(outT));
        }
      }

      const finalScale = baseScale * arrival.scale * transitionScale;
      this.deviceGroup.scale.setScalar(finalScale);

      const baseY =
        activeScene.sceneType === 'earned_cta'
          ? -0.68
          : format.aspectRatio === '9:16'
            ? -0.18
            : -0.22;

      // Subtle left bias on 9:16 keeps vertical smartphone clear of the 16% TikTok/Reels right icon rail
      const safeRightBiasX = format.aspectRatio === '9:16' ? -0.08 : 0;
      const panXWorld =
        safeRightBiasX + lerp(rig.startPanX, rig.endPanX, progress) * 0.008 + transitionX;
      const panYWorld = -lerp(rig.startPanY, rig.endPanY, progress) * 0.006 - arrival.yOffsetNorm * 2.2;

      this.deviceGroup.position.set(panXWorld, baseY + panYWorld, 0);

      const rotXRad = THREE.MathUtils.degToRad(
        lerp(rig.rotateX * 1.1, rig.rotateX * 0.55, progress)
      );
      const rotYRad = THREE.MathUtils.degToRad(
        lerp(rig.rotateY * 1.1, rig.rotateY * 0.45, progress)
      );
      this.deviceGroup.rotation.set(rotXRad, rotYRad, 0);

      // Floating 3D Zoom-Into-Detail Callout Badge Plane (only on real screenshot zoom-ins, never overlapping native phone UI!)
      const zt = activeScene.zoomTarget;
      const allowFloatingCallout =
        Boolean(zt?.enabled && zt.calloutLabel) &&
        (this.currentDeviceMode !== 'portrait' ||
          activeScene.uiSimulation.type === 'floating_3d_screenshot');
      if (allowFloatingCallout && zt?.calloutLabel) {
        const popT = smoothstep(0.22, 0.45, progress);
        this.calloutMesh.visible = popT > 0.02;
        if (this.calloutMesh.visible) {
          this.paintFloatingCalloutPill(zt.calloutLabel, brand.accentHex);
          this.calloutMesh.scale.setScalar(lerp(1.08, 1.0, popT));
          const calloutY = this.currentDeviceMode === 'portrait' ? -1.48 : -0.68;
          this.calloutMesh.position.set(
            (clamp(zt.x, 0.25, 0.75) - 0.5) * 0.9,
            calloutY + Math.sin(globalTimeSec * 2.2) * 0.015,
            0.24
          );
        }
      } else {
        this.calloutMesh.visible = false;
      }
    }

    // 3. True 3D PerspectiveCamera Dolly + StyleBible Lens FOV (84° Wide / 47° Normal / 29° Tele) + 22 Camera Verbs
    const targetFov = project.styleBible?.lensFovDeg ?? 47;
    if (Math.abs(this.camera.fov - targetFov) > 0.1) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
      this.updateDirectHudScale(renderW, renderH);
    }

    const activeRig =
      activeScene.cameraVerb && isValidCameraVerb(activeScene.cameraVerb)
        ? { ...CAMERA_VERB_SPECS[activeScene.cameraVerb].rig, ...activeScene.cameraRig }
        : activeScene.cameraRig;

    const drift = cameraMicroDrift(globalTimeSec, sceneIndex);
    const camZoom = lerp(activeRig.startZoom, activeRig.endZoom, progress);
    const detailDolly =
      show3dDevice && activeScene.zoomTarget?.enabled
        ? lerp(0, 0.65, smoothstep(0.18, 0.75, progress))
        : 0;

    // Compensate camera distance across 84°/47°/29° lenses so subject size stays framed cleanly while perspective shifts
    const fovScaleComp =
      Math.tan(THREE.MathUtils.degToRad(36 * 0.5)) /
      Math.max(0.15, Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)));
    const baseZ = (format.aspectRatio === '9:16' ? 6.4 : 5.5) * fovScaleComp;
    const targetZ = clamp(
      baseZ / Math.max(0.75, camZoom) - detailDolly + drift.driftZ,
      2.2,
      14.5
    );

    this.camera.position.set(drift.driftX, drift.driftY, targetZ);
    this.camera.rotation.set(drift.pitchRad, drift.yawRad, 0);

    // Compute deterministic frame-to-frame directional velocity vector for 180°/240° shutter blur pass
    const curMotionX = this.deviceGroup.position.x + drift.driftX;
    const curMotionY = this.deviceGroup.position.y + drift.driftY;
    const curMotionZ = targetZ;
    if (
      this.prevMotionSample &&
      this.prevMotionSample.sceneId === activeScene.id &&
      Math.abs(frameIndex - this.prevMotionSample.frameIndex) === 1
    ) {
      const vx = clamp((curMotionX - this.prevMotionSample.x) * 0.24, -0.025, 0.025);
      const vy = clamp((curMotionY - this.prevMotionSample.y) * 0.24, -0.025, 0.025);
      this.uVelocity.value.set(vx, vy);
    } else {
      this.uVelocity.value.set(0, 0);
    }
    this.prevMotionSample = {
      frameIndex,
      sceneId: activeScene.id,
      x: curMotionX,
      y: curMotionY,
      z: curMotionZ,
    };

    // 4. Paint Razor-Sharp Word-Synced Kinetic Typography & Code-Driven Motion Graphics
    const hudKey = `${project.id}|${activeScene.id}|${project.visualDirection}|${project.contentMode}|${project.organicCommentKeyword ?? ''}|${world}|${localFrame}|${resolved.activeWordIndex}|${activeScene.displayText ?? ''}|${activeScene.kineticText.headline}|${renderW}x${renderH}|${brand.primaryHex}|${brand.accentHex}|${brand.logoUrl}|${activeScene.brollAssetId ?? ''}|${activeScene.metaphorAssetId ?? ''}`;
    if (hudKey !== this.lastHudKey) {
      this.lastHudKey = hudKey;
      paintKineticTypographyOverlay(
        this.hudCtx,
        renderW,
        renderH,
        activeScene,
        resolved,
        project,
        imageCache,
        videoCache
      );
      if (!this.deferHudComposite) {
        this.hudTexture.needsUpdate = true;
      }
    }

    // 5. Execute Single Unified GPU Pass (autoClear=true; never mix RenderPipeline with clearDepth() MSAA blits)
    if (this.renderPipeline && !this.forceWebGlBackend) {
      this.directHudMesh.visible = false;
      try {
        this.renderPipeline.render();
      } catch {
        (this.bloomNode as unknown as { dispose?: () => void })?.dispose?.();
        (this.renderPipeline as unknown as { dispose?: () => void })?.dispose?.();
        this.bloomNode = null;
        this.renderPipeline = null;
        this.renderer.setMRT(null);
        this.renderer.setRenderTarget(null);
        this.directHudMesh.visible = !this.deferHudComposite;
        this.renderer.render(this.scene, this.camera);
      }
    } else {
      this.directHudMesh.visible = !this.deferHudComposite;
      this.renderer.render(this.scene, this.camera);
    }
  }

  /**
   * Stage 4B Contact-Sheet Renderer:
   * Renders 16 peak keyframes evenly distributed across the trailer onto ONE single
   * 1280x1280 4x4 JPEG data URL for fast, low-cost VLM self-critique.
   * When invoked on a live WebGPU swapchain engine, delegates to an isolated offscreen
   * WebGL2 stage so swapchain readback is 100% deterministic and the live preview never flickers.
   */
  public async renderContactSheet4x4(
    project: TrailerProject,
    imageCache: Map<string, HTMLImageElement>,
    videoCache?: Map<string, HTMLVideoElement>
  ): Promise<string> {
    if (!this.forceWebGlBackend) {
      const offscreenStage = new ThreeMotionStageEngine(undefined, { preferWebGL2: true });
      try {
        return await offscreenStage.renderContactSheet4x4(project, imageCache, videoCache);
      } finally {
        offscreenStage.dispose(true);
      }
    }
    const totalFrames = getTotalFrames(project.scenes, project.format.bpm, project.format.fps);
    const sheetSize = 1280;
    const cols = 4;
    const tileSize = sheetSize / cols;

    const sheetCanvas = document.createElement('canvas');
    sheetCanvas.width = sheetSize;
    sheetCanvas.height = sheetSize;
    const ctx = sheetCanvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Could not initialize 4x4 contact sheet canvas.');

    ctx.fillStyle = '#070A10';
    ctx.fillRect(0, 0, sheetSize, sheetSize);

    for (let i = 0; i < 16; i++) {
      const sampleRatio = (i + 0.5) / 16;
      const sampleFrame = clamp(Math.floor(sampleRatio * totalFrames), 0, Math.max(0, totalFrames - 1));
      await this.renderFrameAt(sampleFrame, project, imageCache, videoCache);

      const col = i % cols;
      const row = Math.floor(i / cols);
      const tx = col * tileSize;
      const ty = row * tileSize;

      // Fit rendered frame cleanly inside 320x320 tile preserving aspect ratio
      const srcW = this.canvas.width;
      const srcH = this.canvas.height;
      const scale = Math.min((tileSize - 10) / srcW, (tileSize - 26) / srcH);
      const dw = srcW * scale;
      const dh = srcH * scale;

      ctx.fillStyle = '#0D121C';
      ctx.fillRect(tx + 2, ty + 2, tileSize - 4, tileSize - 4);
      ctx.drawImage(
        this.canvas,
        tx + (tileSize - dw) / 2,
        ty + 4 + (tileSize - 24 - dh) / 2,
        dw,
        dh
      );

      const resolved = resolveSceneAtFrame(
        sampleFrame,
        project.scenes,
        project.format.bpm,
        project.format.fps
      );
      ctx.fillStyle = '#94A3B8';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillText(
        `#${i + 1} · S${resolved.sceneIndex + 1} · ${resolved.globalTimeSec.toFixed(1)}s`,
        tx + 10,
        ty + tileSize - 8
      );
    }

    return sheetCanvas.toDataURL('image/jpeg', 0.84);
  }

  private releaseGpuResources(): void {
    if (this.resourcesReleased) return;
    this.resourcesReleased = true;

    this.freeOrbitEnabled = false;
    if (this.freeOrbitRafId) {
      cancelAnimationFrame(this.freeOrbitRafId);
      this.freeOrbitRafId = 0;
    }
    if (this.orbitControls) {
      this.orbitControls.dispose();
      this.orbitControls = null;
    }
    this.disposePaperShaderResources();

    this.disposeDeviceGroupResources();
    if (this.backdropMesh) {
      this.backdropMesh.geometry?.dispose();
      (this.backdropMesh.material as THREE.Material | undefined)?.dispose();
    }
    if (this.hudMesh) {
      this.hudMesh.geometry?.dispose();
      (this.hudMesh.material as THREE.Material | undefined)?.dispose();
    }
    if (this.directHudMesh) {
      this.directHudMesh.geometry?.dispose();
      (this.directHudMesh.material as THREE.Material | undefined)?.dispose();
    }

    this.screenTexture?.dispose();
    this.hudTexture?.dispose();
    this.calloutTexture?.dispose();
    this.radialShadowTexture?.dispose();
    this.radialShadowTexture = null;
    this.envRT?.dispose();
    (this.bloomNode as unknown as { dispose?: () => void })?.dispose?.();
    (this.renderPipeline as unknown as { dispose?: () => void })?.dispose?.();
    this.bloomNode = null;
    this.renderPipeline = null;

    // Immediately collapse offscreen 2D texture backing stores to 0x0 so RAM drops to 0 MB
    if (this.screenCanvas) {
      this.screenCanvas.width = 0;
      this.screenCanvas.height = 0;
    }
    if (this.hudCanvas) {
      this.hudCanvas.width = 0;
      this.hudCanvas.height = 0;
    }
    if (this.calloutCanvas) {
      this.calloutCanvas.width = 0;
      this.calloutCanvas.height = 0;
    }

    if (this.renderer) {
      const r = this.renderer;
      this.renderer = null;
      try {
        const gl = (r as unknown as { backend?: { gl?: WebGL2RenderingContext } })?.backend?.gl;
        r.dispose();
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // Ignore teardown errors if browser already dropped GPU context
      }
    }

    // Release primary canvas backing buffer cleanly on teardown
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
    }
  }

  public dispose(immediate = false): void {
    if (this.disposed && (immediate || this.resourcesReleased)) {
      if (immediate) this.releaseGpuResources();
      return;
    }
    this.disposed = true;

    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.handlePageUnload);
      window.removeEventListener('beforeunload', this.handlePageUnload);
    }

    if (immediate || !this.initPromise) {
      this.releaseGpuResources();
      return;
    }

    void Promise.allSettled([this.initPromise, this.renderChain]).then(() => {
      this.releaseGpuResources();
    });
  }
}
