import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { applyRigCalibration, loadRigCalibration, removeRigCalibration } from './rigCalibration'
import type { RigCalibrationProfile } from './rigCalibration'
import {
  applySkinWeightProfile,
  captureBaseSkinWeights,
  loadSkinWeightProfile,
  restoreBaseSkinWeights,
} from './skinWeightEdits'
import { applyTripoRightFootCorrection } from './tripoCharacterFixes'
import {
  isAdventurerGirlActorSource,
  lockHorizontalRootTranslation,
  makeAdventurerMaterialsMatte,
} from './adventurerGirlFixes'
import type { BodyType, CameraPreset, LibraryClipInfo, MotionId, TimelineClip, WeaponSelection, WeaponType } from './types'

function createGltfLoader() {
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
}

interface Rig {
  root: THREE.Group
  hips: THREE.Group
  chest: THREE.Group
  leftArm: THREE.Group
  rightArm: THREE.Group
  leftElbow: THREE.Group
  rightElbow: THREE.Group
  leftLeg: THREE.Group
  rightLeg: THREE.Group
  leftKnee: THREE.Group
  rightKnee: THREE.Group
  leftHand: THREE.Group
  rightHand: THREE.Group
}

const whiteMaterial = new THREE.MeshStandardMaterial({
  color: 0xe9e8e1,
  roughness: 0.76,
  metalness: 0.02,
})
const jointMaterial = new THREE.MeshStandardMaterial({ color: 0xbec7c9, roughness: 0.68 })

function mesh(geometry: THREE.BufferGeometry, material = whiteMaterial) {
  const value = new THREE.Mesh(geometry, material)
  value.castShadow = true
  value.receiveShadow = true
  return value
}

function limb(length: number, radius: number) {
  const pivot = new THREE.Group()
  const body = mesh(new THREE.CapsuleGeometry(radius, Math.max(0.05, length - radius * 2), 5, 10))
  body.position.y = -length / 2
  pivot.add(body)
  const joint = mesh(new THREE.SphereGeometry(radius * 1.12, 14, 10), jointMaterial)
  joint.position.y = -length
  pivot.add(joint)
  return pivot
}

function addLowerLimb(parent: THREE.Group, upperLength: number, lowerLength: number, radius: number) {
  const lower = limb(lowerLength, radius * 0.86)
  lower.position.y = -upperLength
  parent.add(lower)
  return lower
}

function buildMannequin(bodyType: BodyType): Rig {
  const root = new THREE.Group()
  const female = bodyType === 'female'
  const shoulder = female ? 0.32 : 0.37
  const hipWidth = female ? 0.24 : 0.21

  const hips = new THREE.Group()
  hips.position.y = 1.02
  root.add(hips)

  const pelvis = mesh(new THREE.CapsuleGeometry(0.17, 0.18, 5, 12))
  pelvis.rotation.z = Math.PI / 2
  pelvis.scale.x = female ? 1.18 : 1
  hips.add(pelvis)

  const chest = new THREE.Group()
  chest.position.y = 0.12
  hips.add(chest)
  const torso = mesh(new THREE.CapsuleGeometry(female ? 0.19 : 0.215, 0.33, 6, 14))
  torso.position.y = 0.31
  torso.scale.x = female ? 0.9 : 1.06
  chest.add(torso)

  const neck = mesh(new THREE.CylinderGeometry(0.075, 0.082, 0.12, 12))
  neck.position.y = 0.61
  chest.add(neck)
  const head = mesh(new THREE.SphereGeometry(0.16, 20, 14))
  head.scale.set(0.86, 1.08, 0.92)
  head.position.y = 0.79
  chest.add(head)
  const faceMark = mesh(new THREE.CapsuleGeometry(0.018, 0.06, 3, 8), jointMaterial)
  faceMark.rotation.z = Math.PI / 2
  faceMark.position.set(0, 0.78, 0.145)
  chest.add(faceMark)

  const leftArm = limb(0.35, 0.075)
  leftArm.position.set(-shoulder, 0.55, 0)
  chest.add(leftArm)
  const leftElbow = addLowerLimb(leftArm, 0.35, 0.32, 0.068)
  const leftHand = new THREE.Group()
  leftHand.position.y = -0.32
  leftElbow.add(leftHand)
  const leftPalm = mesh(new THREE.CapsuleGeometry(0.052, 0.08, 4, 10))
  leftPalm.position.y = -0.08
  leftHand.add(leftPalm)

  const rightArm = limb(0.35, 0.075)
  rightArm.position.set(shoulder, 0.55, 0)
  chest.add(rightArm)
  const rightElbow = addLowerLimb(rightArm, 0.35, 0.32, 0.068)
  const rightHand = new THREE.Group()
  rightHand.position.y = -0.32
  rightElbow.add(rightHand)
  const rightPalm = mesh(new THREE.CapsuleGeometry(0.052, 0.08, 4, 10))
  rightPalm.position.y = -0.08
  rightHand.add(rightPalm)

  const leftLeg = limb(0.46, 0.096)
  leftLeg.position.set(-hipWidth, 0, 0)
  hips.add(leftLeg)
  const leftKnee = addLowerLimb(leftLeg, 0.46, 0.44, 0.087)
  const leftFoot = mesh(new THREE.CapsuleGeometry(0.075, 0.16, 4, 10))
  leftFoot.rotation.x = Math.PI / 2
  leftFoot.position.set(0, -0.45, 0.085)
  leftKnee.add(leftFoot)

  const rightLeg = limb(0.46, 0.096)
  rightLeg.position.set(hipWidth, 0, 0)
  hips.add(rightLeg)
  const rightKnee = addLowerLimb(rightLeg, 0.46, 0.44, 0.087)
  const rightFoot = mesh(new THREE.CapsuleGeometry(0.075, 0.16, 4, 10))
  rightFoot.rotation.x = Math.PI / 2
  rightFoot.position.set(0, -0.45, 0.085)
  rightKnee.add(rightFoot)

  return {
    root,
    hips,
    chest,
    leftArm,
    rightArm,
    leftElbow,
    rightElbow,
    leftLeg,
    rightLeg,
    leftKnee,
    rightKnee,
    leftHand,
    rightHand,
  }
}

function resetPose(rig: Rig) {
  rig.root.position.set(0, 0, 0)
  rig.root.rotation.set(0, 0, 0)
  rig.hips.position.y = 1.02
  rig.hips.rotation.set(0, 0, 0)
  rig.chest.rotation.set(0, 0, 0)
  for (const part of [rig.leftArm, rig.rightArm, rig.leftElbow, rig.rightElbow, rig.leftLeg, rig.rightLeg, rig.leftKnee, rig.rightKnee]) {
    part.rotation.set(0, 0, 0)
  }
}

function easePulse(value: number) {
  return Math.sin(Math.min(1, Math.max(0, value)) * Math.PI)
}

type MountedWeapon = WeaponType | 'custom'

const SEKIRO_CENTERED_SERIES = '只狼 · 楔丸 · 基础攻击'

interface AnimationPackManifest {
  packs: Array<{
    id: string
    url: string
    format?: 'glb' | 'fbx'
    author: string
    pack: string
    actorMode: 'pack-rig' | 'original-rig'
    builtInProp: boolean
    rotationXDegrees?: number
    rotationYDegrees?: number
    mirrorX?: boolean
    lockHorizontalRootTranslation?: boolean
    groundingBaked?: boolean
    replacementProp?: {
      url: string
      bone: string
      hideNamePrefixes?: string[]
      scale?: number
      rotationDegrees?: [number, number, number]
      position?: [number, number, number]
    }
    clips: Array<{
      clipName: string
      sourceClipName?: string
      duration: number
      groundOffset?: number
      groundingTime?: number
      displayName?: string
      sourcePath: string
      boneMatch: string
      series?: string
    }>
  }>
}
type AnimationPackEntry = AnimationPackManifest['packs'][number]

interface FreeSwordWaistBridge {
  mesh: THREE.Mesh
  spine: THREE.Object3D
  leftLeg: THREE.Object3D
  rightLeg: THREE.Object3D
}

function updateFreeSwordWaistBridge(model: THREE.Group) {
  const bridge = model.userData.xsxbFreeSwordWaistBridge as FreeSwordWaistBridge | undefined
  if (!bridge) return
  model.updateMatrixWorld(true)
  const spinePosition = bridge.spine.getWorldPosition(new THREE.Vector3())
  const leftLegPosition = bridge.leftLeg.getWorldPosition(new THREE.Vector3())
  const rightLegPosition = bridge.rightLeg.getWorldPosition(new THREE.Vector3())
  const hipCenter = leftLegPosition.clone().add(rightLegPosition).multiplyScalar(0.5)
  const up = spinePosition.clone().sub(hipCenter)
  const segmentLength = up.length()
  const width = leftLegPosition.clone().sub(rightLegPosition)
  const hipWidth = width.length()
  if (segmentLength < 1e-4 || hipWidth < 1e-4) return
  up.normalize()
  width.normalize()
  const depth = new THREE.Vector3().crossVectors(up, width).normalize()
  width.crossVectors(depth, up).normalize()

  const center = hipCenter.clone().lerp(spinePosition, 0.52)
  const basis = new THREE.Matrix4().makeBasis(width, depth, up)
  const worldRotation = new THREE.Quaternion().setFromRotationMatrix(basis)
  const modelWorldRotation = model.getWorldQuaternion(new THREE.Quaternion())
  const modelWorldScale = model.getWorldScale(new THREE.Vector3())
  bridge.mesh.position.copy(model.worldToLocal(center))
  bridge.mesh.quaternion.copy(modelWorldRotation.invert().multiply(worldRotation))
  bridge.mesh.scale.set(
    Math.max(0.082, hipWidth * 0.54) / Math.max(Math.abs(modelWorldScale.x), 1e-4),
    Math.max(0.06, hipWidth * 0.38) / Math.max(Math.abs(modelWorldScale.y), 1e-4),
    Math.max(0.105, segmentLength * 0.68) / Math.max(Math.abs(modelWorldScale.z), 1e-4),
  )
}

function addFreeSwordWaistBridge(model: THREE.Group) {
  const findBone = (name: string) => {
    const normalized = name.toLowerCase().replace(/[^a-z0-9]/g, '')
    let result: THREE.Object3D | undefined
    model.traverse((object) => {
      if (result) return
      const candidate = object.name.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (candidate === normalized || candidate.endsWith(normalized)) result = object
    })
    return result
  }
  const spine = findBone('EEJANAIBot:Spine1')
  const leftLeg = findBone('EEJANAIBot:LeftUpLeg')
  const rightLeg = findBone('EEJANAIBot:RightUpLeg')
  if (!spine || !leftLeg || !rightLeg || model.getObjectByName('Waist_Bridge')) return

  const waist = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 20),
    new THREE.MeshStandardMaterial({
      color: 0xe9e8e1,
      roughness: 0.72,
      metalness: 0.02,
    }),
  )
  waist.name = 'Waist_Bridge'
  waist.castShadow = true
  waist.receiveShadow = true
  model.add(waist)
  model.userData.xsxbFreeSwordWaistBridge = {
    mesh: waist,
    spine,
    leftLeg,
    rightLeg,
  } satisfies FreeSwordWaistBridge
  updateFreeSwordWaistBridge(model)
}

function firstSkinnedMesh(model: THREE.Object3D | undefined) {
  let result: THREE.SkinnedMesh | undefined
  model?.traverse((object) => {
    if (!result && object instanceof THREE.SkinnedMesh) result = object
  })
  return result
}

function getCc0Series(name: string) {
  const library2 = /Chest_Open|Chop|ClimbUp|Consume|Farm_|Hit_Knockback|Idle_(FoldArms|Lantern|Rail|ShakeOff|Shield|TalkingPhone)|LayToIdle|Melee_Hook|NinjaJump|OverhandThrow|Shield_|Slide|Sword_(Block|Dash|Regular)|Walk_Carry|Yes|Zombie_/i
  return library2.test(name) ? 'Universal Animation Library 2' : 'Universal Animation Library'
}

const propSpecs: Partial<Record<WeaponType, {
  url: string
  hand: 'left' | 'right'
  size: number
  rotation: [number, number, number]
  position: [number, number, number]
}>> = {
  sword: { url: '/assets/quaternius/sword.glb', hand: 'right', size: 0.98, rotation: [0, -Math.PI / 2, 0], position: [0, 0, 0] },
  pistol: { url: '/assets/quaternius/pistol.glb', hand: 'right', size: 0.34, rotation: [0, 0, 0], position: [0, 0, 0] },
  shield: { url: '/assets/quaternius/shield-round.glb', hand: 'left', size: 0.66, rotation: [0, 0, 0], position: [0, 0, 0] },
  axe: { url: '/assets/quaternius/axe.glb', hand: 'right', size: 0.9, rotation: [0, 0, 0], position: [0, 0, 0] },
}

function applyMotion(rig: Rig, motion: MotionId, time: number, duration: number) {
  resetPose(rig)
  const progress = Math.min(1, Math.max(0, time / Math.max(duration, 0.01)))
  const wave = Math.sin(time * Math.PI * 2)
  const gait = Math.sin(time * Math.PI * 3.2)

  rig.chest.rotation.y = Math.sin(time * 1.6) * 0.025
  rig.hips.position.y += Math.sin(time * 2.4) * 0.008

  switch (motion) {
    case 'idle':
      rig.leftArm.rotation.z = -0.04 + wave * 0.012
      rig.rightArm.rotation.z = 0.04 - wave * 0.012
      break
    case 'walk':
      rig.root.position.z = progress * 0.72
      rig.hips.position.y += Math.abs(gait) * 0.025
      rig.leftLeg.rotation.x = gait * 0.55
      rig.rightLeg.rotation.x = -gait * 0.55
      rig.leftKnee.rotation.x = Math.max(0, -gait) * 0.58
      rig.rightKnee.rotation.x = Math.max(0, gait) * 0.58
      rig.leftArm.rotation.x = -gait * 0.42
      rig.rightArm.rotation.x = gait * 0.42
      break
    case 'run':
      rig.root.position.z = progress * 1.15
      rig.root.rotation.x = 0.08
      rig.hips.position.y += Math.abs(gait) * 0.055
      rig.leftLeg.rotation.x = gait * 0.82
      rig.rightLeg.rotation.x = -gait * 0.82
      rig.leftKnee.rotation.x = Math.max(0, -gait) * 1.05
      rig.rightKnee.rotation.x = Math.max(0, gait) * 1.05
      rig.leftArm.rotation.x = -gait * 0.72
      rig.rightArm.rotation.x = gait * 0.72
      break
    case 'wave':
      rig.rightArm.rotation.z = 2.35
      rig.rightArm.rotation.y = -0.18
      rig.rightElbow.rotation.z = 0.9 + Math.sin(time * 7) * 0.45
      rig.chest.rotation.y = -0.12
      break
    case 'guard':
      rig.leftArm.rotation.set(-0.8, 0, -0.55)
      rig.rightArm.rotation.set(-0.72, 0, 0.55)
      rig.leftElbow.rotation.x = -0.8
      rig.rightElbow.rotation.x = -0.9
      rig.leftLeg.rotation.x = 0.14
      rig.rightLeg.rotation.x = -0.18
      rig.chest.rotation.y = 0.22
      break
    case 'slash': {
      const strike = easePulse(progress)
      rig.rightArm.rotation.z = 1.8 - strike * 1.3
      rig.rightArm.rotation.y = -0.8 + strike * 1.6
      rig.rightElbow.rotation.x = -0.6 + strike * 0.45
      rig.chest.rotation.y = -0.62 + strike * 1.2
      rig.leftArm.rotation.z = -0.38
      break
    }
    case 'aim':
      rig.rightArm.rotation.set(-1.38, 0.08, 0.3)
      rig.leftArm.rotation.set(-1.25, -0.2, -0.3)
      rig.rightElbow.rotation.x = -0.35
      rig.leftElbow.rotation.x = -0.72
      rig.chest.rotation.y = -0.08
      break
    case 'crouch':
      rig.hips.position.y = 0.72 + Math.sin(time * 2) * 0.01
      rig.leftLeg.rotation.x = -0.62
      rig.rightLeg.rotation.x = -0.62
      rig.leftKnee.rotation.x = 1.25
      rig.rightKnee.rotation.x = 1.25
      rig.chest.rotation.x = 0.14
      break
    case 'jump': {
      const lift = Math.sin(progress * Math.PI)
      rig.root.position.y = lift * 0.58
      rig.leftLeg.rotation.x = -0.22 * lift
      rig.rightLeg.rotation.x = 0.18 * lift
      rig.leftKnee.rotation.x = 0.56 * lift
      rig.rightKnee.rotation.x = 0.4 * lift
      rig.leftArm.rotation.z = -1.3 * lift
      rig.rightArm.rotation.z = 1.3 * lift
      break
    }
    case 'hit': {
      const hit = easePulse(progress)
      rig.root.rotation.x = -0.34 * hit
      rig.chest.rotation.y = 0.34 * hit
      rig.leftArm.rotation.z = -0.8 * hit
      rig.rightArm.rotation.z = 0.92 * hit
      rig.hips.position.y -= 0.12 * hit
      break
    }
    case 'dance':
      rig.root.position.x = Math.sin(time * 3) * 0.12
      rig.hips.rotation.y = Math.sin(time * 4) * 0.38
      rig.chest.rotation.z = Math.sin(time * 3) * 0.16
      rig.leftArm.rotation.z = -1.25 + Math.sin(time * 5) * 0.4
      rig.rightArm.rotation.z = 1.25 + Math.cos(time * 5) * 0.4
      rig.leftLeg.rotation.x = Math.sin(time * 4) * 0.3
      rig.rightLeg.rotation.x = -Math.sin(time * 4) * 0.3
      break
  }
}

export class DirectorScene {
  readonly canvas: HTMLCanvasElement
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100)
  private readonly renderer: THREE.WebGLRenderer
  private readonly controls: OrbitControls
  private readonly pixelTarget = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: true,
  })
  private readonly pixelScene = new THREE.Scene()
  private readonly pixelCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly pixelMaterial: THREE.ShaderMaterial
  private readonly floor: THREE.Mesh
  private readonly floorGrid: THREE.GridHelper
  private rig: Rig
  private bodyType: BodyType
  private models: Partial<Record<BodyType, THREE.Group>> = {}
  private packModels = new Map<string, THREE.Group>()
  private packDefinitions = new Map<string, AnimationPackEntry>()
  private packLoadPromises = new Map<string, Promise<void>>()
  private activeModel?: THREE.Group
  private activeActorSource = 'procedural'
  private animationMixer?: THREE.AnimationMixer
  private animationClips = new Map<string, THREE.AnimationClip>()
  private packAnimationClips = new Map<string, Map<string, THREE.AnimationClip>>()
  private activeClipName = ''
  private activeLoadedClipDuration = 0
  private clipGroundingCache = new Map<string, THREE.Vector3>()
  private rigCalibrations = new Map<string, RigCalibrationProfile | undefined>()
  private appliedRigCalibration?: RigCalibrationProfile
  private tripoFootCorrectionApplied = false
  private modelTint = new THREE.Color('#ffffff')
  private weapon?: THREE.Group
  private weaponSelection: WeaponSelection = 'auto'
  private visibleWeapon: MountedWeapon = 'none'
  private propTemplates = new Map<WeaponType, THREE.Group>()
  private customWeapon?: THREE.Group
  private actorAngle = 0
  private resizeObserver: ResizeObserver
  private cameraLocked = false
  private exporting = false
  private mergedStage = false
  private eightDirectionPreviewActive = false
  private pixelSize = 1
  private toonStrength = 0
  private eightDirectionCameraState?: {
    position: THREE.Vector3
    quaternion: THREE.Quaternion
    target: THREE.Vector3
    floorVisible: boolean
    floorGridVisible: boolean
    background: THREE.Color | THREE.Texture | THREE.CubeTexture | null
    fog: THREE.Fog | THREE.FogExp2 | null
    clearAlpha: number
  }
  private pressedKeys = new Set<string>()
  private cameraMoveClock = new THREE.Clock()
  private readonly handleKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null
    if (target?.matches('input, select, textarea, [contenteditable="true"]')) return
    const key = event.key.toLowerCase()
    if (!['w', 'a', 's', 'd'].includes(key) || this.cameraLocked) return
    event.preventDefault()
    this.pressedKeys.add(key)
  }
  private readonly handleKeyUp = (event: KeyboardEvent) => {
    this.pressedKeys.delete(event.key.toLowerCase())
  }

  constructor(canvas: HTMLCanvasElement, bodyType: BodyType, onLibraryLoaded?: (clips: LibraryClipInfo[]) => void) {
    this.canvas = canvas
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.28
    this.pixelMaterial = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: this.pixelTarget.texture },
        resolution: { value: new THREE.Vector2(1, 1) },
        pixelSize: { value: 1 },
        toonStrength: { value: 0 },
        faceCenter: { value: new THREE.Vector2(-1, -1) },
        faceRadius: { value: 0 },
        eyeStrength: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D map;
        uniform vec2 resolution;
        uniform float pixelSize;
        uniform float toonStrength;
        uniform vec2 faceCenter;
        uniform float faceRadius;
        uniform float eyeStrength;
        varying vec2 vUv;

        float toonLuma(vec3 value) {
          return dot(value, vec3(0.2126, 0.7152, 0.0722));
        }

        void main() {
          vec4 color = texture2D(map, vUv);
          if (eyeStrength > 0.0 && faceRadius > 0.0) {
            vec2 pixelUv = (floor(vUv * resolution / pixelSize) + 0.5) * pixelSize / resolution;
            float aspect = resolution.x / resolution.y;
            vec2 faceLocal = vec2(
              (pixelUv.x - faceCenter.x) * aspect,
              pixelUv.y - faceCenter.y
            ) / faceRadius;
            float eyeRadius = max(0.13, pixelSize / resolution.y / faceRadius * 0.95);
            float leftEye = 1.0 - smoothstep(
              eyeRadius * 0.55,
              eyeRadius,
              length(faceLocal - vec2(-0.28, 0.06))
            );
            float rightEye = 1.0 - smoothstep(
              eyeRadius * 0.55,
              eyeRadius,
              length(faceLocal - vec2(0.28, 0.06))
            );
            float faceMask = 1.0 - smoothstep(
              0.78,
              1.0,
              length(vec2(faceLocal.x / 0.82, faceLocal.y))
            );
            float eyeMask = max(leftEye, rightEye) * faceMask * eyeStrength;
            color.rgb = mix(color.rgb, vec3(0.025, 0.009, 0.004), eyeMask * 0.94);
          }
          if (toonStrength > 0.001 && color.a > 0.001) {
            float strength = sqrt(clamp(toonStrength, 0.0, 1.0)) * 0.7;
            vec2 texel = vec2(max(1.0, pixelSize)) / resolution;
            vec4 sampleLeft = texture2D(map, vUv - vec2(texel.x, 0.0));
            vec4 sampleRight = texture2D(map, vUv + vec2(texel.x, 0.0));
            vec4 sampleUp = texture2D(map, vUv + vec2(0.0, texel.y));
            vec4 sampleDown = texture2D(map, vUv - vec2(0.0, texel.y));

            float centerLuma = toonLuma(color.rgb);
            float gradient = max(
              max(abs(centerLuma - toonLuma(sampleLeft.rgb)), abs(centerLuma - toonLuma(sampleRight.rgb))),
              max(abs(centerLuma - toonLuma(sampleUp.rgb)), abs(centerLuma - toonLuma(sampleDown.rgb)))
            );
            float alphaEdge = max(
              max(abs(color.a - sampleLeft.a), abs(color.a - sampleRight.a)),
              max(abs(color.a - sampleUp.a), abs(color.a - sampleDown.a))
            );

            float levels = mix(8.0, 4.0, strength);
            float celLuma = centerLuma;
            if (centerLuma >= 0.5 / levels) {
              celLuma = floor(centerLuma * levels + 0.5) / levels;
            }
            celLuma = max(celLuma, centerLuma * mix(0.82, 0.68, strength));
            vec3 celColor = clamp(color.rgb * celLuma / max(centerLuma, 0.025), 0.0, 1.0);
            float celGray = toonLuma(celColor);
            celColor = clamp(mix(vec3(celGray), celColor, 1.0 + strength * 0.12), 0.0, 1.0);

            float edgeSignal = max(gradient * 1.25, alphaEdge * 0.65);
            float edge = smoothstep(
              mix(0.24, 0.12, strength),
              mix(0.50, 0.30, strength),
              edgeSignal
            );
            vec3 outlined = mix(celColor, celColor * 0.18, edge * mix(0.35, 0.75, strength));
            float visibleTone = smoothstep(0.10, 0.28, centerLuma);
            color.rgb = mix(color.rgb, outlined, strength * visibleTone);
          }
          gl_FragColor = color;
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      toneMapped: false,
    })
    this.pixelScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.pixelMaterial))

    this.scene.background = new THREE.Color(0x171b20)
    this.scene.fog = new THREE.Fog(0x171b20, 7, 14)

    this.camera.position.set(3.2, 2.2, 4.8)
    this.scene.add(this.camera)
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.target.set(0, 1.05, 0)
    this.controls.enableDamping = true
    this.controls.minDistance = 2.2
    this.controls.maxDistance = 9

    const key = new THREE.DirectionalLight(0xffddb0, 3.6)
    key.position.set(3.4, 5.6, 4.2)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.camera.left = -4
    key.shadow.camera.right = 4
    key.shadow.camera.top = 4
    key.shadow.camera.bottom = -4
    this.scene.add(key)
    const rim = new THREE.DirectionalLight(0x9fdcf0, 3.0)
    rim.position.set(-4, 3.2, -2.8)
    this.scene.add(rim)
    this.scene.add(new THREE.HemisphereLight(0xd9e5eb, 0x4d4740, 2.25))
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.15))

    this.floor = mesh(new THREE.CircleGeometry(5.4, 72), new THREE.MeshStandardMaterial({ color: 0x242a30, roughness: 0.92 }))
    this.floor.rotation.x = -Math.PI / 2
    this.floor.receiveShadow = true
    this.scene.add(this.floor)
    this.floorGrid = new THREE.GridHelper(10, 20, 0x52616a, 0x343d43)
    this.floorGrid.position.y = 0.003
    this.scene.add(this.floorGrid)

    this.bodyType = bodyType
    this.rig = buildMannequin(bodyType)
    this.scene.add(this.rig.root)
    void this.loadAllLibraries(onLibraryLoaded)
    void this.loadPropAssets()
    window.addEventListener('keydown', this.handleKeyDown)
    window.addEventListener('keyup', this.handleKeyUp)

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(canvas.parentElement ?? canvas)
    this.resize()
  }

  setBodyType(bodyType: BodyType) {
    this.bodyType = bodyType
    if (this.weapon) {
      this.weapon.removeFromParent()
      this.weapon = undefined
    }
    if (this.models[bodyType] && this.activeActorSource === 'cc0') {
      this.activateActorSource('cc0')
      return
    }
    if (this.activeActorSource !== 'cc0' && this.activeActorSource !== 'procedural') return
    this.scene.remove(this.rig.root)
    this.rig = buildMannequin(bodyType)
    this.scene.add(this.rig.root)
    this.visibleWeapon = 'none'
  }

  refreshRigCalibration(actorSource: string) {
    if (actorSource === this.activeActorSource && this.activeModel) this.removeActiveRigCalibration()
    this.rigCalibrations.set(actorSource, loadRigCalibration(actorSource))
    this.clipGroundingCache.clear()
    if (actorSource === this.activeActorSource) this.activeClipName = ''
  }

  async refreshSkinWeights(actorSource: string) {
    const profile = await loadSkinWeightProfile(actorSource)
    const models = actorSource === 'cc0'
      ? Object.values(this.models).filter((model): model is THREE.Group => Boolean(model))
      : [this.packModels.get(actorSource)].filter((model): model is THREE.Group => Boolean(model))
    for (const model of models) {
      restoreBaseSkinWeights(model)
      applySkinWeightProfile(model, profile)
    }
    this.clipGroundingCache.clear()
    if (actorSource === this.activeActorSource) this.activeClipName = ''
  }

  setWeaponSelection(selection: WeaponSelection) {
    this.weaponSelection = selection
    this.setWeapon('none')
  }

  private setWeapon(type: MountedWeapon) {
    if (this.weapon) this.weapon.removeFromParent()
    if (type === 'none') {
      this.weapon = undefined
      this.visibleWeapon = 'none'
      return
    }
    const weapon = new THREE.Group()
    weapon.userData.type = type
    if (type === 'custom' && this.customWeapon) {
      weapon.add(this.customWeapon.clone(true))
    } else if (type !== 'custom') {
      const template = this.propTemplates.get(type)
      if (!template) {
        this.weapon = undefined
        this.visibleWeapon = 'none'
        return
      }
      weapon.add(template.clone(true))
    } else {
      this.weapon = undefined
      this.visibleWeapon = 'none'
      return
    }
    this.weapon = weapon
    this.visibleWeapon = type
    const baseSpec = type === 'custom' ? undefined : propSpecs[type]
    const spec = (
      type === 'sword'
      && this.activeActorSource === 'free-sword-animation'
      && baseSpec
    ) ? {
        ...baseSpec,
        // Match the Free Sword source blade axis instead of assuming that the
        // target hand bone's local Y axis is already the weapon direction.
        rotation: [0.740183, 0.420607, -1.005993] as [number, number, number],
      }
      : baseSpec
    const handSide = spec?.hand ?? 'right'
    const hand = this.findModelHand(handSide === 'left'
        ? ['hand_l', 'B-hand.L', 'LeftHand']
        : ['hand_r', 'B-hand.R', 'RightHand'])
      ?? (handSide === 'left' ? this.rig.leftHand : this.rig.rightHand)
    hand.add(weapon)
    weapon.rotation.set(...(spec?.rotation ?? [0, 0, 0]))
    weapon.position.set(...(spec?.position ?? [0, 0.015, 0]))
    const parentScale = hand.getWorldScale(new THREE.Vector3())
    weapon.scale.set(
      1 / Math.max(Math.abs(parentScale.x), 0.0001),
      1 / Math.max(Math.abs(parentScale.y), 0.0001),
      1 / Math.max(Math.abs(parentScale.z), 0.0001),
    )
  }

  private findModelHand(names: string[]) {
    if (!this.activeModel) return undefined
    for (const name of names) {
      const exact = this.activeModel.getObjectByName(name)
      if (exact) return exact
    }
    const normalized = names.map((name) => name.toLowerCase().replace(/[^a-z0-9]/g, ''))
    let match: THREE.Object3D | undefined
    this.activeModel.traverse((object) => {
      if (match) return
      const candidate = object.name.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (normalized.some((name) => candidate === name || candidate.endsWith(name))) match = object
    })
    return match
  }

  private async attachPackReplacementProp(
    model: THREE.Group,
    spec: NonNullable<AnimationPackEntry['replacementProp']>,
  ) {
    const prefixes = (spec.hideNamePrefixes ?? []).map((value) => value.toLowerCase())
    model.traverse((object) => {
      let cursor: THREE.Object3D | null = object
      while (cursor && cursor !== model) {
        if (prefixes.some((prefix) => cursor!.name.toLowerCase().startsWith(prefix))) {
          object.visible = false
          break
        }
        cursor = cursor.parent
      }
    })

    const mount = model.getObjectByName(spec.bone)
    if (!mount) throw new Error(`Replacement prop mount bone not found: ${spec.bone}`)
    const gltf = await createGltfLoader().loadAsync(spec.url)
    const prop = gltf.scene
    prop.name = 'WP_A_SOUL_REPLACEMENT'
    prop.position.set(...(spec.position ?? [0, 0, 0]))
    const rotation = spec.rotationDegrees ?? [0, 0, 0]
    prop.rotation.set(
      THREE.MathUtils.degToRad(rotation[0]),
      THREE.MathUtils.degToRad(rotation[1]),
      THREE.MathUtils.degToRad(rotation[2]),
    )
    prop.scale.setScalar(spec.scale ?? 1)
    prop.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return
      object.castShadow = true
      object.receiveShadow = true
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      for (const source of materials) {
        const material = source as THREE.MeshStandardMaterial
        material.roughness = 0.62
        material.metalness = Math.min(material.metalness, 0.18)
        material.needsUpdate = true
      }
    })
    mount.add(prop)
    prop.updateMatrixWorld(true)
  }

  private async loadPropAssets() {
    const loader = createGltfLoader()
    await Promise.all(Object.entries(propSpecs).map(async ([type, spec]) => {
      if (!spec) return
      const gltf = await loader.loadAsync(spec.url).catch(() => undefined)
      if (!gltf) return
      const model = gltf.scene
      const bounds = new THREE.Box3().setFromObject(model)
      const size = bounds.getSize(new THREE.Vector3())
      const longest = Math.max(size.x, size.y, size.z, 0.001)
      model.scale.setScalar(spec.size / longest)
      model.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.castShadow = true
          object.receiveShadow = true
        }
      })
      this.propTemplates.set(type as WeaponType, model)
    }))
  }

  async loadCustomWeapon(url: string) {
    const gltf = await createGltfLoader().loadAsync(url)
    const model = gltf.scene
    const bounds = new THREE.Box3().setFromObject(model)
    const size = new THREE.Vector3()
    bounds.getSize(size)
    const longest = Math.max(size.x, size.y, size.z, 0.001)
    model.position.sub(bounds.getCenter(new THREE.Vector3()))
    model.scale.setScalar(0.72 / longest)
    model.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.castShadow = true
        object.receiveShadow = true
      }
    })
    this.customWeapon = model
    this.weaponSelection = 'custom'
    this.setWeapon('custom')
  }

  setCameraPreset(preset: CameraPreset) {
    this.eightDirectionPreviewActive = false
    this.floor.visible = !this.mergedStage
    this.floorGrid.visible = !this.mergedStage
    const positions: Record<CameraPreset, THREE.Vector3> = {
      wide: new THREE.Vector3(3.2, 2.2, 4.8),
      portrait: new THREE.Vector3(0.15, 1.65, 3.15),
      low: new THREE.Vector3(2.6, 0.85, 4.1),
      profile: new THREE.Vector3(4.2, 1.65, 0.15),
    }
    this.camera.position.copy(positions[preset])
    this.controls.target.set(0, preset === 'low' ? 1.08 : 1.2, 0)
    this.controls.update()
  }

  setCameraLocked(locked: boolean) {
    this.cameraLocked = locked
    if (locked) this.pressedKeys.clear()
    this.controls.enabled = !locked
  }

  private updateKeyboardCamera() {
    const delta = Math.min(this.cameraMoveClock.getDelta(), 0.05)
    if (this.cameraLocked || this.pressedKeys.size === 0) return
    const forward = new THREE.Vector3().subVectors(this.controls.target, this.camera.position)
    forward.y = 0
    if (forward.lengthSq() < 0.0001) forward.set(0, 0, -1)
    forward.normalize()
    const right = new THREE.Vector3().crossVectors(forward, this.camera.up).normalize()
    const movement = new THREE.Vector3()
    if (this.pressedKeys.has('w')) movement.add(forward)
    if (this.pressedKeys.has('s')) movement.sub(forward)
    if (this.pressedKeys.has('d')) movement.add(right)
    if (this.pressedKeys.has('a')) movement.sub(right)
    if (movement.lengthSq() === 0) return
    movement.normalize().multiplyScalar(2.2 * delta)
    this.camera.position.add(movement)
    this.controls.target.add(movement)
  }

  setActorAngle(degrees: number) {
    this.actorAngle = THREE.MathUtils.degToRad(degrees)
  }

  setModelColor(value: string) {
    this.modelTint.set(value)
    whiteMaterial.color.set(value)
    jointMaterial.color.set(value).multiplyScalar(0.82)
    for (const model of [...Object.values(this.models), ...this.packModels.values()]) {
      if (model) this.applyModelTint(model)
    }
  }

  setBackground(value: string) {
    const colors: Record<string, number> = {
      slate: 0x171b20,
      studio: 0x30343a,
      warm: 0x332a24,
      chroma: 0x20b34b,
    }
    const color = value.startsWith('#') ? new THREE.Color(value) : new THREE.Color(colors[value] ?? colors.slate)
    this.scene.background = color
    this.scene.fog = new THREE.Fog(color, 7, 14)
  }

  setFloorColor(value: string) {
    const material = this.floor.material as THREE.MeshStandardMaterial
    material.color.set(value)
  }

  setMergedStage(merged: boolean) {
    this.mergedStage = merged
    if (this.eightDirectionPreviewActive) return
    this.floor.visible = !merged
    this.floorGrid.visible = !merged
  }

  setPixelSize(size: number) {
    this.pixelSize = Math.max(1, Math.round(size))
  }

  setToonStrength(strength: number) {
    this.toonStrength = THREE.MathUtils.clamp(strength / 100, 0, 1)
    this.pixelMaterial.uniforms.toonStrength.value = this.toonStrength
  }

  render(time: number, clips: TimelineClip[], weaponSelection: WeaponSelection = this.weaponSelection) {
    this.renderInternal(time, clips, weaponSelection, true)
  }

  beginExport(width: number, height: number) {
    this.exporting = true
    this.renderer.setPixelRatio(1)
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  beginEightDirectionExport(width: number, height: number, overheadDegrees: number) {
    this.beginExport(width, height)
    this.eightDirectionCameraState = {
      position: this.camera.position.clone(),
      quaternion: this.camera.quaternion.clone(),
      target: this.controls.target.clone(),
      floorVisible: this.floor.visible,
      floorGridVisible: this.floorGrid.visible,
      background: this.scene.background,
      fog: this.scene.fog,
      clearAlpha: this.renderer.getClearAlpha(),
    }
    this.floor.visible = false
    this.floorGrid.visible = false
    this.scene.background = null
    this.scene.fog = null
    this.renderer.setClearAlpha(0)
    this.applyEightDirectionFrontOverhead(overheadDegrees)
  }

  setEightDirectionPreview(active: boolean, overheadDegrees: number) {
    this.eightDirectionPreviewActive = active
    if (!active) {
      this.floor.visible = !this.mergedStage
      this.floorGrid.visible = !this.mergedStage
      return
    }
    this.floor.visible = false
    this.floorGrid.visible = false
    this.applyEightDirectionFrontOverhead(overheadDegrees)
  }

  resetEightDirectionExportView(overheadDegrees: number) {
    this.eightDirectionPreviewActive = true
    this.floor.visible = false
    this.floorGrid.visible = false
    const standardTarget = new THREE.Vector3(0, 1.2, 0)
    const standardDistance = new THREE.Vector3(0.15, 1.65, 3.15).distanceTo(standardTarget)
    this.applyEightDirectionFrontOverhead(overheadDegrees, standardDistance)
  }

  private applyEightDirectionFrontOverhead(overheadDegrees: number, distanceOverride?: number) {
    const distance = Math.max(
      0.01,
      distanceOverride ?? this.camera.position.distanceTo(this.controls.target),
    )
    const target = this.controls.target.set(0, 1.2, 0)
    const elevation = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(overheadDegrees, 0, 80))
    this.camera.position.copy(target)
      .add(new THREE.Vector3(0, Math.sin(elevation) * distance, Math.cos(elevation) * distance))
    this.camera.lookAt(target)
    this.controls.update()
  }

  renderExportFrame(time: number, clips: TimelineClip[], weaponSelection: WeaponSelection = this.weaponSelection) {
    this.renderInternal(time, clips, weaponSelection, false)
  }

  endEightDirectionExport() {
    const state = this.eightDirectionCameraState
    if (state) {
      this.camera.position.copy(state.position)
      this.camera.quaternion.copy(state.quaternion)
      this.controls.target.copy(state.target)
      this.floor.visible = state.floorVisible
      this.floorGrid.visible = state.floorGridVisible
      this.scene.background = state.background
      this.scene.fog = state.fog
      this.renderer.setClearAlpha(state.clearAlpha)
      this.controls.update()
      this.eightDirectionCameraState = undefined
    }
    this.endExport()
  }

  endExport() {
    this.exporting = false
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.resize()
  }

  getCurrentExportBounds() {
    const bounds = this.activeModel
      ? this.activeCharacterBounds()
      : new THREE.Box3().setFromObject(this.rig.root)
    if (this.weapon?.visible) bounds.expandByObject(this.weapon)
    return bounds
  }

  fitEightDirectionBounds(bounds: THREE.Box3, width: number, height: number, overheadDegrees: number) {
    if (bounds.isEmpty()) throw new Error('没有找到可以计算画布的角色范围。')
    const sphere = bounds.getBoundingSphere(new THREE.Sphere())
    const aspect = width / height
    const verticalFov = THREE.MathUtils.degToRad(this.camera.fov)
    const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * aspect)
    const limitingFov = Math.min(verticalFov, horizontalFov)
    const distance = Math.max(0.01, sphere.radius / Math.sin(limitingFov / 2) * 1.16)
    const elevation = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(overheadDegrees, 0, 80))
    this.controls.target.copy(sphere.center)
    this.camera.position.copy(sphere.center).add(
      new THREE.Vector3(0, Math.sin(elevation) * distance, Math.cos(elevation) * distance),
    )
    this.camera.lookAt(sphere.center)
    this.controls.update()
  }

  getEightDirectionCrop(bounds: THREE.Box3, width: number, height: number) {
    if (bounds.isEmpty()) throw new Error('没有找到可以裁切的角色范围。')
    const min = bounds.min
    const max = bounds.max
    const corners = [
      new THREE.Vector3(min.x, min.y, min.z),
      new THREE.Vector3(min.x, min.y, max.z),
      new THREE.Vector3(min.x, max.y, min.z),
      new THREE.Vector3(min.x, max.y, max.z),
      new THREE.Vector3(max.x, min.y, min.z),
      new THREE.Vector3(max.x, min.y, max.z),
      new THREE.Vector3(max.x, max.y, min.z),
      new THREE.Vector3(max.x, max.y, max.z),
    ]
    let left = Number.POSITIVE_INFINITY
    let top = Number.POSITIVE_INFINITY
    let right = Number.NEGATIVE_INFINITY
    let bottom = Number.NEGATIVE_INFINITY
    for (const corner of corners) {
      const projected = corner.project(this.camera)
      const x = (projected.x * 0.5 + 0.5) * width
      const y = (0.5 - projected.y * 0.5) * height
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
    }
    const padding = Math.max(8, Math.ceil(this.pixelSize * 1.5))
    const pixelGrid = Math.max(1, this.pixelSize)
    const x = Math.max(0, Math.floor((left - padding) / pixelGrid) * pixelGrid)
    const y = Math.max(0, Math.floor((top - padding) / pixelGrid) * pixelGrid)
    const cropRight = Math.min(width, Math.ceil((right + padding) / pixelGrid) * pixelGrid)
    const cropBottom = Math.min(height, Math.ceil((bottom + padding) / pixelGrid) * pixelGrid)
    const pivot = new THREE.Vector3(0, 0, 0).project(this.camera)
    const pivotX = (pivot.x * 0.5 + 0.5) * width - x
    const pivotY = (0.5 - pivot.y * 0.5) * height - y
    return {
      x,
      y,
      width: Math.max(1, cropRight - x),
      height: Math.max(1, cropBottom - y),
      padding,
      pivotX,
      pivotY,
      clipped: x === 0 || y === 0 || cropRight === width || cropBottom === height,
    }
  }

  private renderInternal(time: number, clips: TimelineClip[], weaponSelection: WeaponSelection, updateControls: boolean) {
    const active = clips.find((clip) => time >= clip.start && time < clip.start + clip.duration)
    const actorSource = active?.actorSource ?? (clips.length > 0 ? clips[clips.length - 1].actorSource : undefined) ?? 'cc0'
    if (actorSource !== this.activeActorSource) {
      if (actorSource === 'cc0' || this.packModels.has(actorSource)) {
        this.activateActorSource(actorSource)
      } else if (this.packDefinitions.has(actorSource)) {
        void this.ensurePackLoaded(actorSource)
      }
    }
    let loadedClipChanged = false
    let loadedLocalTime = 0
    if (this.animationMixer && this.activeModel) {
      this.removeActiveRigCalibration()
      const clipName = active?.clipName ?? 'Idle_A'
      const localTime = active ? active.sourceOffset + (time - active.start) * active.speed : time % 3.125
      loadedLocalTime = localTime
      loadedClipChanged = this.applyLoadedMotion(actorSource, clipName, localTime)
    } else if (active) applyMotion(
      this.rig,
      active.motionId as MotionId,
      active.sourceOffset + (time - active.start) * active.speed,
      active.sourceDuration,
    )
    else applyMotion(this.rig, 'idle', time, 2.4)
    if (this.activeModel) this.activeModel.rotation.y = (this.activeModel.userData.xsxbBaseRotationY as number ?? Math.PI / 2) + this.actorAngle
    else this.rig.root.rotation.y = this.actorAngle
    if (this.activeModel && this.activeActorSource !== 'cc0' && loadedClipChanged && this.animationMixer) {
      // One constant offset per clip: find the lowest actual contact frame,
      // then leave every frame-to-frame height difference untouched.
      this.alignActivePackClip(this.activeLoadedClipDuration, this.activeClipName)
      this.removeActiveRigCalibration()
      this.animationMixer.setTime(loadedLocalTime)
    }
    if (this.activeModel && this.animationMixer) this.applyActiveRigCalibration()
    if (active?.series === SEKIRO_CENTERED_SERIES) this.centerActiveModelHorizontalAxis()
    if (this.activeModel && this.activeActorSource === 'free-sword-animation') {
      updateFreeSwordWaistBridge(this.activeModel)
    }
    let resolvedWeapon: MountedWeapon = 'none'
    if (weaponSelection === 'custom' && this.customWeapon && active?.weaponSource !== 'none') resolvedWeapon = 'custom'
    else if (weaponSelection === 'auto' && active?.weaponSource === 'library') resolvedWeapon = active.suggestedWeapon
    if (resolvedWeapon !== this.visibleWeapon) this.setWeapon(resolvedWeapon)

    if (updateControls) {
      this.updateKeyboardCamera()
      this.controls.update()
    }
    this.renderScene()
  }

  private centerActiveModelHorizontalAxis() {
    if (!this.activeModel) return
    let pelvis: THREE.Bone | undefined
    this.activeModel.traverse((object) => {
      if (pelvis || !(object instanceof THREE.Bone)) return
      const name = object.name.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (name === 'pelvis') pelvis = object
    })
    if (!pelvis) return
    this.activeModel.updateMatrixWorld(true)
    const center = pelvis.getWorldPosition(new THREE.Vector3())
    this.activeModel.position.x -= center.x
    this.activeModel.position.z -= center.z
    this.activeModel.updateMatrixWorld(true)
  }

  private renderScene() {
    if (this.pixelSize <= 1 && this.toonStrength <= 0) {
      this.renderer.render(this.scene, this.camera)
      return
    }
    const drawingBufferSize = this.renderer.getDrawingBufferSize(new THREE.Vector2())
    this.updatePixelEyeEnhancement(drawingBufferSize)
    this.pixelTarget.setSize(
      Math.max(1, Math.ceil(drawingBufferSize.x / this.pixelSize)),
      Math.max(1, Math.ceil(drawingBufferSize.y / this.pixelSize)),
    )
    this.renderer.setRenderTarget(this.pixelTarget)
    this.renderer.render(this.scene, this.camera)
    this.renderer.setRenderTarget(null)
    this.renderer.render(this.pixelScene, this.pixelCamera)
  }

  private updatePixelEyeEnhancement(resolution: THREE.Vector2) {
    const uniforms = this.pixelMaterial.uniforms
    uniforms.resolution.value.copy(resolution)
    uniforms.pixelSize.value = this.pixelSize
    uniforms.eyeStrength.value = 0
    uniforms.faceRadius.value = 0

    const facing = Math.max(0, (Math.cos(this.actorAngle) - 0.25) / 0.75)
    const sizeStrength = THREE.MathUtils.smoothstep(this.pixelSize, 4, 14)
    if (facing <= 0 || sizeStrength <= 0) return

    let head: THREE.Object3D | undefined
    if (this.activeModel) {
      head = this.activeModel.getObjectByName('Head')
      if (!head) {
        this.activeModel.traverse((object) => {
          if (head || !(object instanceof THREE.Bone)) return
          if (object.name.toLowerCase().replace(/[^a-z0-9]/g, '') === 'head') head = object
        })
      }
    }

    const headPosition = new THREE.Vector3()
    if (head) {
      head.getWorldPosition(headPosition)
      const headUp = new THREE.Vector3(0, 1, 0).applyQuaternion(
        head.getWorldQuaternion(new THREE.Quaternion()),
      )
      headPosition.addScaledVector(headUp, 0.105)
    } else {
      this.rig.chest.localToWorld(headPosition.set(0, 0.79, 0))
    }

    const projectedCenter = headPosition.clone().project(this.camera)
    if (projectedCenter.z < -1 || projectedCenter.z > 1) return
    const cameraUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion)
    const projectedTop = headPosition.clone().addScaledVector(cameraUp, 0.1).project(this.camera)
    const faceRadius = Math.abs(projectedTop.y - projectedCenter.y) * 0.5
    if (faceRadius <= 0.001) return

    uniforms.faceCenter.value.set(
      projectedCenter.x * 0.5 + 0.5,
      projectedCenter.y * 0.5 + 0.5,
    )
    uniforms.faceRadius.value = faceRadius
    uniforms.eyeStrength.value = sizeStrength * facing
  }

  resize() {
    if (this.exporting) return
    const parent = this.canvas.parentElement
    if (!parent) return
    const width = Math.max(1, parent.clientWidth)
    const height = Math.max(1, parent.clientHeight)
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  dispose() {
    this.resizeObserver.disconnect()
    window.removeEventListener('keydown', this.handleKeyDown)
    window.removeEventListener('keyup', this.handleKeyUp)
    this.controls.dispose()
    this.pixelTarget.dispose()
    this.pixelScene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return
      object.geometry.dispose()
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of materials) material.dispose()
    })
    this.renderer.dispose()
  }

  private prepareModel(model: THREE.Group, forceSharedWhite = false) {
    if (model.userData.xsxbPrepared) return
    model.userData.xsxbPrepared = true
    model.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return
      const sourceMaterials = Array.isArray(object.material) ? object.material : [object.material]
      const materials = sourceMaterials.map((source) => {
        const material = forceSharedWhite ? whiteMaterial.clone() : source.clone()
        const color = (material as THREE.MeshStandardMaterial).color
        if (color instanceof THREE.Color) material.userData.xsxbBaseColor = color.clone()
        return material
      })
      object.material = Array.isArray(object.material) ? materials : materials[0]
      object.castShadow = true
      object.receiveShadow = true
    })
    this.applyModelTint(model)
  }

  private applyModelTint(model: THREE.Group) {
    model.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of materials) {
        const color = (material as THREE.MeshStandardMaterial).color
        const baseColor = material.userData.xsxbBaseColor as THREE.Color | undefined
        if (color instanceof THREE.Color && baseColor) color.copy(baseColor).multiply(this.modelTint)
      }
    })
  }

  private normalizeModel(
    model: THREE.Group,
    rotationXDegrees = 0,
    rotationYDegrees = 90,
    useMeshFloor = false,
    mirrorX = false,
  ) {
    const isPropMesh = (object: THREE.Object3D) => {
      let cursor: THREE.Object3D | null = object
      while (cursor && cursor !== model) {
        if (cursor.name.toLowerCase().startsWith('wp_a_')) return true
        cursor = cursor.parent
      }
      return false
    }
    const characterMeshBounds = () => {
      const bounds = new THREE.Box3()
      model.traverse((object) => {
        if (!(object instanceof THREE.SkinnedMesh) || isPropMesh(object)) return
        object.computeBoundingBox()
        bounds.union(new THREE.Box3().setFromObject(object))
      })
      return bounds
    }
    const skeletonBones = new Map<string, THREE.Bone>()
    model.traverse((object) => {
      if (object instanceof THREE.Bone) {
        skeletonBones.set(object.name.toLowerCase().replace(/[^a-z0-9]/g, ''), object)
      }
    })
    const head = skeletonBones.get('head')
    const leftFoot = skeletonBones.get('lfoot')
    const rightFoot = skeletonBones.get('rfoot')
    const pelvis = skeletonBones.get('pelvis')
    if (head && leftFoot && rightFoot && pelvis) {
      model.updateMatrixWorld(true)
      const headPosition = head.getWorldPosition(new THREE.Vector3())
      const leftFootPosition = leftFoot.getWorldPosition(new THREE.Vector3())
      const rightFootPosition = rightFoot.getWorldPosition(new THREE.Vector3())
      const initialMeshBounds = useMeshFloor ? characterMeshBounds() : new THREE.Box3()
      const floorY = !initialMeshBounds.isEmpty()
        ? initialMeshBounds.min.y
        : Math.min(leftFootPosition.y, rightFootPosition.y)
      const skeletonHeight = Math.max(0.01, headPosition.y - floorY)
      model.scale.setScalar(1.9 / (skeletonHeight * 1.12))
      if (mirrorX) model.scale.x *= -1
      model.rotation.order = 'YXZ'
      model.rotation.x = THREE.MathUtils.degToRad(rotationXDegrees)
      model.userData.xsxbBaseRotationY = THREE.MathUtils.degToRad(rotationYDegrees)
      model.rotation.y = model.userData.xsxbBaseRotationY
      model.updateMatrixWorld(true)
      pelvis.getWorldPosition(headPosition)
      leftFoot.getWorldPosition(leftFootPosition)
      rightFoot.getWorldPosition(rightFootPosition)
      model.position.x -= headPosition.x
      const normalizedMeshBounds = useMeshFloor ? characterMeshBounds() : new THREE.Box3()
      model.position.y -= !normalizedMeshBounds.isEmpty()
        ? normalizedMeshBounds.min.y
        : Math.min(leftFootPosition.y, rightFootPosition.y)
      model.position.z -= headPosition.z
      model.userData.xsxbBasePositionY = model.position.y
      model.userData.xsxbBasePosition = model.position.clone()
      return
    }
    const characterBounds = new THREE.Box3()
    let foundCharacterSkin = false
    model.traverse((object) => {
      if (!(object instanceof THREE.SkinnedMesh)) return
      object.computeBoundingBox()
      if (isPropMesh(object)) return
      characterBounds.union(new THREE.Box3().setFromObject(object))
      foundCharacterSkin = true
    })
    const bounds = foundCharacterSkin ? characterBounds : new THREE.Box3().setFromObject(model)
    const size = bounds.getSize(new THREE.Vector3())
    const longestSide = Math.max(0.01, size.x, size.y, size.z)
    model.scale.setScalar(1.9 / longestSide)
    if (mirrorX) model.scale.x *= -1
    // Correct each released pack's import axis first, then apply the user's
    // horizontal facing angle. Keeping these axes in YXZ avoids coupling them.
    model.rotation.order = 'YXZ'
    model.rotation.x = THREE.MathUtils.degToRad(rotationXDegrees)
    model.userData.xsxbBaseRotationY = THREE.MathUtils.degToRad(rotationYDegrees)
    model.rotation.y = model.userData.xsxbBaseRotationY
    model.updateMatrixWorld(true)
    const normalizedBounds = new THREE.Box3()
    model.traverse((object) => {
      if (!(object instanceof THREE.SkinnedMesh)) return
      if (isPropMesh(object)) return
      object.computeBoundingBox()
      normalizedBounds.union(new THREE.Box3().setFromObject(object))
    })
    if (normalizedBounds.isEmpty()) normalizedBounds.setFromObject(model)
    const center = normalizedBounds.getCenter(new THREE.Vector3())
    model.position.x -= center.x
    model.position.y -= normalizedBounds.min.y
    model.position.z -= center.z
    model.userData.xsxbBasePositionY = model.position.y
    model.userData.xsxbBasePosition = model.position.clone()
  }

  private activeCharacterBounds() {
    const bounds = new THREE.Box3()
    if (!this.activeModel) return bounds
    this.activeModel.updateMatrixWorld(true)
    if (this.activeActorSource.startsWith('sekiro-player')) {
      const points: THREE.Vector3[] = []
      this.activeModel.traverse((object) => {
        if (!(object instanceof THREE.Bone)) return
        const name = object.name.toLowerCase().replace(/[^a-z0-9]/g, '')
        if (['head', 'pelvis', 'lhand', 'rhand', 'lfoot', 'rfoot'].includes(name)) {
          points.push(object.getWorldPosition(new THREE.Vector3()))
        }
      })
      if (points.length >= 4) {
        bounds.setFromPoints(points)
        const height = Math.max(0.01, bounds.max.y - bounds.min.y)
        bounds.min.x -= height * 0.12
        bounds.max.x += height * 0.12
        bounds.min.z -= height * 0.12
        bounds.max.z += height * 0.12
        bounds.max.y += height * 0.14
        return bounds
      }
    }
    let foundCharacterSkin = false
    this.activeModel.traverse((object) => {
      if (!(object instanceof THREE.SkinnedMesh)) return
      object.computeBoundingBox()
      bounds.union(new THREE.Box3().setFromObject(object))
      foundCharacterSkin = true
    })
    if (!foundCharacterSkin) bounds.setFromObject(this.activeModel)
    return bounds
  }

  private activeCharacterMeshBounds() {
    const bounds = new THREE.Box3()
    if (!this.activeModel) return bounds
    this.activeModel.updateMatrixWorld(true)
    this.activeModel.traverse((object) => {
      if (!(object instanceof THREE.SkinnedMesh)) return
      let cursor: THREE.Object3D | null = object
      while (cursor && cursor !== this.activeModel) {
        if (cursor.name.toLowerCase().startsWith('wp_a_')) return
        cursor = cursor.parent
      }
      object.computeBoundingBox()
      bounds.union(new THREE.Box3().setFromObject(object))
    })
    return bounds
  }

  private activeFootBones() {
    let left: THREE.Bone | undefined
    let right: THREE.Bone | undefined
    this.activeModel?.traverse((object) => {
      if (!(object instanceof THREE.Bone)) return
      const name = object.name.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (!left && (name.includes('leftfoot') || name === 'lfoot')) left = object
      if (!right && (name.includes('rightfoot') || name === 'rfoot')) right = object
    })
    return left && right ? { left, right } : undefined
  }

  private alignActivePackClip(duration: number, clipName: string) {
    if (!this.activeModel || !this.animationMixer) return
    const packDefinition = this.packDefinitions.get(this.activeActorSource)
    const clipDefinition = packDefinition
      ?.clips.find((clip) => clip.clipName === clipName)
    const groundOffset = clipDefinition?.groundOffset ?? 0
    const groundingTime = clipDefinition?.groundingTime
    const cacheKey = `${this.activeActorSource}:${clipName}:${this.actorAngle.toFixed(6)}`
    const cachedPosition = this.clipGroundingCache.get(cacheKey)
    if (cachedPosition) {
      this.activeModel.position.copy(cachedPosition)
      this.activeModel.updateMatrixWorld(true)
      return
    }
    const basePosition = this.activeModel.userData.xsxbBasePosition as THREE.Vector3 | undefined
    if (basePosition) this.activeModel.position.copy(basePosition)
    else {
      const basePositionY = this.activeModel.userData.xsxbBasePositionY as number | undefined
      if (typeof basePositionY === 'number') this.activeModel.position.y = basePositionY
    }
    const weaponWasVisible = this.weapon?.visible
    if (this.weapon) this.weapon.visible = false
    this.removeActiveRigCalibration()
    this.animationMixer.setTime(0)
    this.applyActiveRigCalibration()
    const openingBounds = this.activeCharacterBounds()
    const actorHeight = openingBounds.getSize(new THREE.Vector3()).y
    if (!openingBounds.isEmpty()) {
      const center = openingBounds.getCenter(new THREE.Vector3())
      this.activeModel.position.x -= center.x
      this.activeModel.position.z -= center.z
    }
    if (packDefinition?.groundingBaked) {
      this.activeModel.position.y += groundOffset
      this.activeModel.updateMatrixWorld(true)
      this.clipGroundingCache.set(cacheKey, this.activeModel.position.clone())
      if (this.weapon) this.weapon.visible = weaponWasVisible ?? true
      return
    }
    const feet = this.activeFootBones()
    const leftPosition = new THREE.Vector3()
    const rightPosition = new THREE.Vector3()
    const footSamples: Array<{ height: number, gap: number, time: number }> = []
    let lowestBothFeetHeight = Number.POSITIVE_INFINITY
    let contactFloor = Number.POSITIVE_INFINITY
    let lowestMeshFloor = Number.POSITIVE_INFINITY
    const sampleCount = Math.max(1, Math.ceil(duration * 30))
    if (typeof groundingTime === 'number') {
      this.removeActiveRigCalibration()
      this.animationMixer.setTime(THREE.MathUtils.clamp(groundingTime, 0, duration))
      this.applyActiveRigCalibration()
      const contactBounds = this.activeActorSource.startsWith('sekiro-player')
        ? this.activeCharacterMeshBounds()
        : this.activeCharacterBounds()
      contactFloor = contactBounds.min.y
    } else {
      for (let sample = 0; sample < sampleCount; sample += 1) {
        this.removeActiveRigCalibration()
        this.animationMixer.setTime(duration * sample / sampleCount)
        this.applyActiveRigCalibration()
        if (this.activeActorSource === 'tripo-fantasy-character' && clipName === 'Tripo_Run_InPlace') {
          lowestMeshFloor = Math.min(lowestMeshFloor, this.activeCharacterBounds().min.y)
        }
        if (!feet) {
          const bounds = this.activeActorSource.startsWith('sekiro-player')
            ? this.activeCharacterMeshBounds()
            : this.activeCharacterBounds()
          contactFloor = Math.min(contactFloor, bounds.min.y)
          continue
        }
        feet.left.getWorldPosition(leftPosition)
        feet.right.getWorldPosition(rightPosition)
        const bothFeetHeight = Math.max(leftPosition.y, rightPosition.y)
        lowestBothFeetHeight = Math.min(lowestBothFeetHeight, bothFeetHeight)
        footSamples.push({
          height: bothFeetHeight,
          gap: Math.abs(leftPosition.y - rightPosition.y),
          time: duration * sample / sampleCount,
        })
      }
      if (feet && footSamples.length > 0) {
        const contactHeightLimit = lowestBothFeetHeight + actorHeight * 0.08
        const contact = footSamples
          .filter((sample) => sample.height <= contactHeightLimit)
          .reduce((best, sample) => sample.gap < best.gap ? sample : best)
        this.removeActiveRigCalibration()
        this.animationMixer.setTime(contact.time)
        this.applyActiveRigCalibration()
        const contactBounds = this.activeActorSource.startsWith('sekiro-player')
          ? this.activeCharacterMeshBounds()
          : this.activeCharacterBounds()
        contactFloor = contactBounds.min.y
      }
      if (Number.isFinite(lowestMeshFloor)) contactFloor = lowestMeshFloor
    }
    if (Number.isFinite(contactFloor)) this.activeModel.position.y -= contactFloor
    this.activeModel.position.y += groundOffset
    this.activeModel.updateMatrixWorld(true)
    this.clipGroundingCache.set(cacheKey, this.activeModel.position.clone())
    if (this.weapon) this.weapon.visible = weaponWasVisible ?? true
  }

  private async loadAllLibraries(onLibraryLoaded?: (clips: LibraryClipInfo[]) => void) {
    const clips: LibraryClipInfo[] = []
    clips.push(...await this.loadCc0Library())
    clips.push(...await this.loadPackLibraries())
    onLibraryLoaded?.(clips)
  }

  private async loadCc0Library(): Promise<LibraryClipInfo[]> {
    const loader = createGltfLoader()
    try {
      const [male, female, animationLibrary] = await Promise.all([
        loader.loadAsync('/assets/mesh2motion/human-base.glb'),
        loader.loadAsync('/assets/mesh2motion/human-female.glb'),
        loader.loadAsync('/assets/mesh2motion/human-base-animations.glb'),
      ])
      this.models = { male: male.scene, female: female.scene }
      for (const model of Object.values(this.models)) {
        if (!model) continue
        this.prepareModel(model, true)
        captureBaseSkinWeights(model)
        applySkinWeightProfile(model, await loadSkinWeightProfile('cc0'))
        this.normalizeModel(model)
      }
      for (const clip of animationLibrary.animations) this.animationClips.set(clip.name, clip)
      this.scene.remove(this.rig.root)
      this.activateActorSource('cc0')
      return animationLibrary.animations.map((clip) => ({
        clipName: clip.name,
        duration: clip.duration,
        actorSource: 'cc0',
        author: 'Quaternius',
        series: getCc0Series(clip.name),
        actorMode: 'shared-rig',
      }))
    } catch (error) {
      console.warn('CC0 GLB library could not be loaded; using the procedural fallback.', error)
      return []
    }
  }

  private async loadPackLibraries(): Promise<LibraryClipInfo[]> {
    for (const url of ['/local-assets/animation-packs.json', '/assets/animation-packs.json']) {
      try {
        const response = await fetch(url)
        if (response.status === 404) continue
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
        const manifest = await response.json() as AnimationPackManifest
        for (const pack of manifest.packs) this.packDefinitions.set(pack.id, pack)
        return manifest.packs.flatMap((pack) => (
          pack.clips.map((clip) => ({
            ...clip,
            actorSource: pack.id,
            author: pack.author,
            series: clip.series ?? pack.pack,
            actorMode: pack.actorMode,
            builtInProp: pack.builtInProp,
          } satisfies LibraryClipInfo))
        ))
      } catch (error) {
        console.warn(`Local animation pack manifest could not be loaded: ${url}`, error)
      }
    }
    return []
  }

  private ensurePackLoaded(actorSource: string) {
    if (this.packModels.has(actorSource)) return Promise.resolve()
    const existing = this.packLoadPromises.get(actorSource)
    if (existing) return existing
    const pack = this.packDefinitions.get(actorSource)
    if (!pack) return Promise.resolve()
    const pending = (async () => {
      const loaded = pack.format === 'fbx'
        ? await new FBXLoader().loadAsync(pack.url).then((model) => ({
          scene: model,
          animations: model.animations,
        }))
        : await createGltfLoader().loadAsync(pack.url)
      const model = loaded.scene
      const loadedAnimations = loaded.animations
      if (pack.id === 'free-sword-animation') {
        addFreeSwordWaistBridge(model)
      }
      this.prepareModel(model)
      if (isAdventurerGirlActorSource(pack.id)) {
        makeAdventurerMaterialsMatte(model)
      }
      captureBaseSkinWeights(model)
      applySkinWeightProfile(model, await loadSkinWeightProfile(pack.id))
      if (pack.id === 'soul-free-sword-animation') {
        model.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return
          const materials = Array.isArray(object.material) ? object.material : [object.material]
          for (const source of materials) {
            const material = source as THREE.MeshStandardMaterial
            if (!material.map) continue
            material.emissive.set(0x353535)
            material.emissiveMap = material.map
            material.emissiveIntensity = 0.42
            material.needsUpdate = true
          }
        })
      }
      if (pack.id.startsWith('sekiro-player')) {
        model.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return
          const materials = Array.isArray(object.material) ? object.material : [object.material]
          for (const source of materials) {
            const material = source as THREE.MeshStandardMaterial
            material.normalMap = null
            material.metalness = 0
            material.roughness = 0.76
            if (material.map) {
              material.emissive.set(0x242424)
              material.emissiveMap = material.map
              material.emissiveIntensity = 0.18
            }
            material.needsUpdate = true
          }
        })
      }
      if (pack.replacementProp) {
        await this.attachPackReplacementProp(model, pack.replacementProp)
      }
      if (loadedAnimations[0]) {
        const poseMixer = new THREE.AnimationMixer(model)
        poseMixer.clipAction(loadedAnimations[0]).reset().play()
        poseMixer.setTime(0)
        model.updateMatrixWorld(true)
      }
      this.normalizeModel(
        model,
        pack.rotationXDegrees,
        pack.rotationYDegrees,
        pack.id.startsWith('sekiro-player'),
        pack.mirrorX,
      )
      this.packModels.set(pack.id, model)
      const animationClips = new Map(loadedAnimations.map((clip) => [clip.name, clip]))
      for (const clip of pack.clips) {
        const source = animationClips.get(clip.sourceClipName ?? clip.clipName)
        if (!source) continue
        const playable = pack.lockHorizontalRootTranslation
          ? lockHorizontalRootTranslation(source)
          : source
        animationClips.set(clip.clipName, playable)
      }
      // Sekiro's exported meshes rely on the imported source pose. Resetting
      // this rig through Skeleton.pose() breaks its bind-space transforms and
      // expands the animated character to tens of thousands of world units.
      if (!pack.id.startsWith('sekiro-player')) firstSkinnedMesh(model)?.skeleton.pose()
      model.updateMatrixWorld(true)
      this.packAnimationClips.set(pack.id, animationClips)
    })().finally(() => {
      this.packLoadPromises.delete(actorSource)
    })
    this.packLoadPromises.set(actorSource, pending)
    return pending
  }

  private activateActorSource(actorSource: string) {
    const model = actorSource === 'cc0' ? this.models[this.bodyType] : this.packModels.get(actorSource)
    if (!model) return
    if (this.weapon) {
      this.weapon.removeFromParent()
      this.weapon = undefined
    }
    if (this.activeModel) {
      this.removeActiveRigCalibration()
      this.scene.remove(this.activeModel)
    }
    this.scene.remove(this.rig.root)
    this.activeModel = model
    this.activeActorSource = actorSource
    this.scene.add(model)
    this.animationMixer = new THREE.AnimationMixer(model)
    this.activeClipName = ''
    this.activeLoadedClipDuration = 0
    this.visibleWeapon = 'none'
    if (!this.rigCalibrations.has(actorSource)) this.refreshRigCalibration(actorSource)
  }

  private applyActiveRigCalibration() {
    if (!this.activeModel) return
    const profile = this.rigCalibrations.get(this.activeActorSource)
    applyRigCalibration(this.activeModel, profile)
    this.appliedRigCalibration = profile
    if (this.activeActorSource === 'tripo-fantasy-character') {
      this.tripoFootCorrectionApplied = applyTripoRightFootCorrection(this.activeModel)
    }
  }

  private removeActiveRigCalibration() {
    if (!this.activeModel) return
    if (this.tripoFootCorrectionApplied) {
      applyTripoRightFootCorrection(this.activeModel, true)
      this.tripoFootCorrectionApplied = false
    }
    if (this.appliedRigCalibration) removeRigCalibration(this.activeModel, this.appliedRigCalibration)
    this.appliedRigCalibration = undefined
  }

  private applyLoadedMotion(actorSource: string, clipName: string, localTime: number): boolean {
    if (!this.animationMixer) return false
    let changed = false
    if (clipName !== this.activeClipName) {
      this.animationMixer.stopAllAction()
      this.animationMixer.setTime(0)
      const library = actorSource === 'cc0' ? this.animationClips : this.packAnimationClips.get(actorSource)
      const clip = library?.get(clipName) ?? library?.get('Idle_A') ?? library?.values().next().value
      if (!clip) return false
      const action = this.animationMixer.clipAction(clip)
      action.reset().play()
      this.activeClipName = clipName
      this.activeLoadedClipDuration = clip.duration
      if (actorSource.startsWith('sekiro-player') && this.activeModel) {
        this.updateSekiroEmbeddedProps(this.activeModel, clipName)
      }
      changed = true
    }
    this.animationMixer.setTime(localTime)
    return changed
  }

  private updateSekiroEmbeddedProps(model: THREE.Group, clipName: string) {
    const prefix = clipName.match(/^a(\d{3})_/)?.[1] ?? ''
    const hiddenPrefixes = (
      this.packDefinitions.get(this.activeActorSource)?.replacementProp?.hideNamePrefixes ?? []
    ).map((value) => value.toUpperCase())
    const prostheticByAnimation: Record<string, string> = {
      '070': '0700',
      '071': '0710',
      '072': '0720',
      '073': '0730',
      '074': '0740',
      '075': '0750',
      '076': '0760',
      '077': '0770',
      '078': '0780',
      '079': '0790',
    }
    const visibleProsthetic = prostheticByAnimation[prefix]
    model.traverse((object) => {
      const name = object.name.toUpperCase()
      if (hiddenPrefixes.some((hidden) => name.startsWith(hidden))) {
        object.visible = false
      } else if (name.startsWith('WP_A_0300')) {
        object.visible = prefix !== '106'
      } else if (name.startsWith('WP_A_0310')) {
        object.visible = prefix === '106'
      } else {
        const match = name.match(/^WP_A_(07\d{2})/)
        if (match) object.visible = match[1] === visibleProsthetic
      }
    })
  }
}
