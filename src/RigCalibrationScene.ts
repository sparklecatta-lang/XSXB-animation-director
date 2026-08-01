import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { applyTripoRightFootCorrection } from './tripoCharacterFixes'
import type { BodyType } from './types'
import {
  RIG_SLOTS,
  applyRigCalibration,
  createRigCalibrationProfile,
} from './rigCalibration'
import type { RigCalibrationProfile, RigSlotId } from './rigCalibration'
import {
  applySkinWeightProfile,
  captureBaseSkinWeights,
  collectSkinnedMeshes,
  countEditedVertices,
  createSkinWeightProfile,
  loadSkinWeightProfile,
  readVertexSkinWeights,
  restoreBaseSkinWeights,
  writeVertexSkinWeights,
} from './skinWeightEdits'
import type { SkinWeightProfile, SkinnedMeshEntry, VertexSkinWeights } from './skinWeightEdits'

function createGltfLoader() {
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
}

export type RigEditMode = 'pose' | 'weights'
export type WeightPaintOperation = 'add' | 'remove'

export interface WeightPaintOptions {
  boneName: string
  operation: WeightPaintOperation
  radius: number
  strength: number
  heatmap: boolean
}

interface WeightUndoEntry {
  meshKey: string
  vertex: number
  value: VertexSkinWeights
  previousEdit?: VertexSkinWeights
}

interface AnimationPackEntry {
  id: string
  url: string
  format?: 'glb' | 'fbx'
  rotationXDegrees?: number
  rotationYDegrees?: number
  mirrorX?: boolean
  preserveSourcePose?: boolean
  replacementProp?: ReplacementProp
}

interface ReplacementProp {
  url: string
  bone: string
  hideNamePrefixes?: string[]
  scale?: number
  rotationDegrees?: [number, number, number]
  position?: [number, number, number]
}

interface LoadedCalibrationModel {
  url: string
  format: 'glb' | 'fbx'
  rotationXDegrees: number
  rotationYDegrees: number
  mirrorX: boolean
  preserveSourcePose: boolean
  replacementProp?: ReplacementProp
}

async function resolveModel(actorSource: string, bodyType: BodyType): Promise<LoadedCalibrationModel> {
  if (actorSource === 'cc0') {
    return {
      url: bodyType === 'female'
        ? '/assets/mesh2motion/human-female.glb'
        : '/assets/mesh2motion/human-base.glb',
      format: 'glb',
      rotationXDegrees: 0,
      rotationYDegrees: 90,
      mirrorX: false,
      preserveSourcePose: false,
    }
  }
  let pack: AnimationPackEntry | undefined
  for (const url of ['/local-assets/animation-packs.json', '/assets/animation-packs.json']) {
    const response = await fetch(url)
    if (response.status === 404) continue
    if (!response.ok) throw new Error(`动作包清单读取失败：${response.status}`)
    const manifest = await response.json() as { packs: AnimationPackEntry[] }
    pack = manifest.packs.find((item) => item.id === actorSource)
    if (pack) break
  }
  if (!pack) throw new Error(`没有找到模型：${actorSource}`)
  return {
    url: pack.url,
    format: pack.format ?? 'glb',
    rotationXDegrees: pack.rotationXDegrees ?? 0,
    rotationYDegrees: pack.rotationYDegrees ?? 90,
    mirrorX: pack.mirrorX ?? false,
    preserveSourcePose: pack.preserveSourcePose ?? false,
    replacementProp: pack.replacementProp,
  }
}

export class RigCalibrationScene {
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(34, 1, 0.05, 100)
  private readonly renderer: THREE.WebGLRenderer
  private readonly controls: OrbitControls
  private readonly raycaster = new THREE.Raycaster()
  private readonly pointer = new THREE.Vector2()
  private readonly handles = new Map<string, THREE.Mesh>()
  private readonly restQuaternions = new Map<string, THREE.Quaternion>()
  private readonly materialStates: Array<{
    material: THREE.Material & { opacity: number, transparent: boolean, depthWrite: boolean }
    opacity: number
    transparent: boolean
    depthWrite: boolean
  }> = []
  private model?: THREE.Group
  private skeleton?: THREE.SkeletonHelper
  private animationFrame = 0
  private resizeObserver: ResizeObserver
  private profile?: RigCalibrationProfile
  private skinWeightProfile?: SkinWeightProfile
  private actorSource = ''
  private skinnedMeshes: SkinnedMeshEntry[] = []
  private editMode: RigEditMode = 'pose'
  private weightPaintOptions: WeightPaintOptions = {
    boneName: '',
    operation: 'add',
    radius: 0.08,
    strength: 0.25,
    heatmap: true,
  }
  private painting = false
  private lastPaintAt = 0
  private currentStroke = new Map<string, WeightUndoEntry>()
  private undoStack: WeightUndoEntry[][] = []
  private selectedBoneName = ''
  private readonly handlePointerDown = (event: PointerEvent) => this.pointerDown(event)
  private readonly handlePointerMove = (event: PointerEvent) => this.pointerMove(event)
  private readonly handlePointerUp = (event: PointerEvent) => this.pointerUp(event)

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onBoneSelected: (boneName: string) => void,
    private readonly onWeightStatus: (editedVertices: number, canUndo: boolean) => void = () => undefined,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.22
    this.scene.background = new THREE.Color(0x12181e)

    this.camera.position.set(3.1, 1.7, 4.4)
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.target.set(0, 1, 0)
    this.controls.enableDamping = true
    this.controls.minDistance = 1.5
    this.controls.maxDistance = 8

    const key = new THREE.DirectionalLight(0xffe1bd, 3.4)
    key.position.set(3, 5, 4)
    this.scene.add(key)
    const rim = new THREE.DirectionalLight(0x78dff5, 2.5)
    rim.position.set(-4, 3, -3)
    this.scene.add(rim)
    this.scene.add(new THREE.HemisphereLight(0xe7f8ff, 0x27323a, 2.1))
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.75))

    const grid = new THREE.GridHelper(8, 32, 0x42606d, 0x25333b)
    grid.position.y = 0
    this.scene.add(grid)

    canvas.addEventListener('pointerdown', this.handlePointerDown)
    canvas.addEventListener('pointermove', this.handlePointerMove)
    canvas.addEventListener('pointerup', this.handlePointerUp)
    canvas.addEventListener('pointercancel', this.handlePointerUp)
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(canvas.parentElement ?? canvas)
    this.resize()
    this.tick()
  }

  async load(actorSource: string, bodyType: BodyType) {
    this.actorSource = actorSource
    const source = await resolveModel(actorSource, bodyType)
    const model = source.format === 'fbx'
      ? await new FBXLoader().loadAsync(source.url)
      : (await createGltfLoader().loadAsync(source.url)).scene
    this.prepareModel(model)
    captureBaseSkinWeights(model)
    this.skinWeightProfile = await loadSkinWeightProfile(actorSource) ?? createSkinWeightProfile(actorSource)
    applySkinWeightProfile(model, this.skinWeightProfile)
    this.skinnedMeshes = collectSkinnedMeshes(model)
    if (source.replacementProp) await this.attachReplacementProp(model, source.replacementProp)
    this.normalizeModel(model, source.rotationXDegrees, source.rotationYDegrees, source.mirrorX)
    this.model = model
    this.scene.add(model)

    const bones: THREE.Bone[] = []
    model.traverse((object) => {
      if (!(object instanceof THREE.Bone)) return
      bones.push(object)
    })
    const boneNames = bones.map((bone) => bone.name)
    this.profile = createRigCalibrationProfile(actorSource, boneNames)
    if (!source.preserveSourcePose && actorSource !== 'tripo-fantasy-character') this.applyAutomaticTPose(model, this.profile)
    model.traverse((object) => {
      if (object instanceof THREE.Bone) this.restQuaternions.set(object.name, object.quaternion.clone())
    })
    this.createSkeleton(model)
    this.createBoneHandles(bones, this.profile)
    this.createTPoseGuides(model, this.profile)
    this.setProfile(this.profile)
    this.refreshWeightStatus()
    this.frameModel()
    return { boneNames, profile: this.profile }
  }

  setProfile(profile: RigCalibrationProfile) {
    if (!this.model) return
    this.profile = profile
    const bones: THREE.Bone[] = []
    this.model.traverse((object) => {
      if (!(object instanceof THREE.Bone)) return
      bones.push(object)
      const rest = this.restQuaternions.get(object.name)
      if (rest) object.quaternion.copy(rest)
    })
    this.createBoneHandles(bones, profile)
    applyRigCalibration(this.model, profile)
    if (this.actorSource === 'tripo-fantasy-character') applyTripoRightFootCorrection(this.model)
    this.refreshHandleColors()
  }

  selectSlot(slotId: RigSlotId) {
    const boneName = this.profile?.slots[slotId]?.boneName ?? ''
    this.selectedBoneName = boneName
    this.weightPaintOptions.boneName = boneName
    this.refreshHandleColors()
    this.refreshHeatmap()
  }

  setEditMode(mode: RigEditMode) {
    this.editMode = mode
    this.canvas.style.cursor = mode === 'weights' ? 'crosshair' : 'default'
    this.controls.mouseButtons.LEFT = mode === 'weights' ? -1 as THREE.MOUSE : THREE.MOUSE.ROTATE
    this.controls.mouseButtons.RIGHT = mode === 'weights' ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN
    this.setSkeletonVisible(mode === 'pose')
    this.refreshHeatmap()
  }

  setWeightPaintOptions(options: Partial<WeightPaintOptions>) {
    this.weightPaintOptions = { ...this.weightPaintOptions, ...options }
    this.refreshHeatmap()
  }

  getSkinWeightProfile() {
    if (!this.skinWeightProfile) return undefined
    return {
      ...this.skinWeightProfile,
      updatedAt: new Date().toISOString(),
    }
  }

  undoWeightStroke() {
    const stroke = this.undoStack.pop()
    if (!stroke || !this.skinWeightProfile) return
    const meshes = new Map(this.skinnedMeshes.map((entry) => [entry.key, entry.mesh]))
    for (const entry of stroke) {
      const mesh = meshes.get(entry.meshKey)
      const meshEdit = this.skinWeightProfile.meshes[entry.meshKey]
      if (!mesh || !meshEdit) continue
      writeVertexSkinWeights(mesh, entry.vertex, entry.value)
      if (entry.previousEdit) meshEdit.vertices[String(entry.vertex)] = entry.previousEdit
      else delete meshEdit.vertices[String(entry.vertex)]
      if (Object.keys(meshEdit.vertices).length === 0) delete this.skinWeightProfile.meshes[entry.meshKey]
    }
    this.refreshHeatmap()
    this.refreshWeightStatus()
  }

  resetWeightEdits() {
    if (!this.model) return
    restoreBaseSkinWeights(this.model)
    this.skinWeightProfile = createSkinWeightProfile(this.actorSource)
    this.undoStack = []
    this.refreshHeatmap()
    this.refreshWeightStatus()
  }

  setSkeletonVisible(visible: boolean) {
    if (this.skeleton) this.skeleton.visible = visible
    for (const handle of this.handles.values()) handle.visible = visible
  }

  setModelOpacity(opacity: number) {
    const clamped = THREE.MathUtils.clamp(opacity, 0.12, 1)
    for (const state of this.materialStates) {
      state.material.opacity = state.opacity * clamped
      state.material.transparent = clamped < 1 || state.transparent
      state.material.depthWrite = clamped >= 0.98 && state.depthWrite
      state.material.needsUpdate = true
    }
  }

  resetView() {
    this.frameModel()
  }

  dispose() {
    cancelAnimationFrame(this.animationFrame)
    this.resizeObserver.disconnect()
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown)
    this.canvas.removeEventListener('pointermove', this.handlePointerMove)
    this.canvas.removeEventListener('pointerup', this.handlePointerUp)
    this.canvas.removeEventListener('pointercancel', this.handlePointerUp)
    this.controls.dispose()
    this.renderer.dispose()
  }

  private prepareModel(model: THREE.Group) {
    model.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return
      object.geometry = object.geometry.clone()
      const sourceMaterials = Array.isArray(object.material) ? object.material : [object.material]
      const materials = sourceMaterials.map((source) => {
        const material = source.clone() as THREE.Material & {
          opacity: number
          transparent: boolean
          depthWrite: boolean
        }
        this.materialStates.push({
          material,
          opacity: material.opacity,
          transparent: material.transparent,
          depthWrite: material.depthWrite,
        })
        return material
      })
      object.material = Array.isArray(object.material) ? materials : materials[0]
    })
  }

  private async attachReplacementProp(model: THREE.Group, spec: ReplacementProp) {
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
    })
    mount.add(prop)
  }

  private normalizeModel(
    model: THREE.Group,
    rotationXDegrees: number,
    rotationYDegrees: number,
    mirrorX: boolean,
  ) {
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
      const floorY = Math.min(leftFootPosition.y, rightFootPosition.y)
      const skeletonHeight = Math.max(0.01, headPosition.y - floorY)
      model.scale.setScalar(1.9 / (skeletonHeight * 1.12))
      if (mirrorX) model.scale.x *= -1
      model.rotation.order = 'YXZ'
      model.rotation.x = THREE.MathUtils.degToRad(rotationXDegrees)
      model.rotation.y = THREE.MathUtils.degToRad(rotationYDegrees)
      model.updateMatrixWorld(true)
      pelvis.getWorldPosition(headPosition)
      leftFoot.getWorldPosition(leftFootPosition)
      rightFoot.getWorldPosition(rightFootPosition)
      model.position.set(
        model.position.x - headPosition.x,
        model.position.y - Math.min(leftFootPosition.y, rightFootPosition.y),
        model.position.z - headPosition.z,
      )
      model.updateMatrixWorld(true)
      return
    }
    const isPropMesh = (object: THREE.Object3D) => {
      let cursor: THREE.Object3D | null = object
      while (cursor && cursor !== model) {
        if (cursor.name.toLowerCase().startsWith('wp_a_')) return true
        cursor = cursor.parent
      }
      return false
    }
    const bounds = new THREE.Box3()
    model.traverse((object) => {
      if (!(object instanceof THREE.SkinnedMesh)) return
      if (isPropMesh(object)) return
      object.computeBoundingBox()
      bounds.union(new THREE.Box3().setFromObject(object))
    })
    if (bounds.isEmpty()) bounds.setFromObject(model)
    const size = bounds.getSize(new THREE.Vector3())
    model.scale.setScalar(1.9 / Math.max(0.01, size.x, size.y, size.z))
    if (mirrorX) model.scale.x *= -1
    model.rotation.order = 'YXZ'
    model.rotation.x = THREE.MathUtils.degToRad(rotationXDegrees)
    model.rotation.y = THREE.MathUtils.degToRad(rotationYDegrees)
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
    model.position.set(-center.x, -normalizedBounds.min.y, -center.z)
    model.updateMatrixWorld(true)
  }

  private createSkeleton(model: THREE.Group) {
    this.skeleton = new THREE.SkeletonHelper(model)
    const material = this.skeleton.material as THREE.LineBasicMaterial
    material.color.set(0x7de8ff)
    material.depthTest = false
    material.transparent = true
    material.opacity = 0.92
    this.skeleton.renderOrder = 20
    this.scene.add(this.skeleton)
  }

  private applyAutomaticTPose(model: THREE.Group, profile: RigCalibrationProfile) {
    const bones = new Map<string, THREE.Bone>()
    model.traverse((object) => {
      if (object instanceof THREE.Bone) bones.set(object.name, object)
    })
    const leftUpperArm = bones.get(profile.slots.leftUpperArm?.boneName ?? '')
    const leftLowerArm = bones.get(profile.slots.leftLowerArm?.boneName ?? '')
    const leftHand = bones.get(profile.slots.leftHand?.boneName ?? '')
    const rightUpperArm = bones.get(profile.slots.rightUpperArm?.boneName ?? '')
    const rightLowerArm = bones.get(profile.slots.rightLowerArm?.boneName ?? '')
    const rightHand = bones.get(profile.slots.rightHand?.boneName ?? '')
    if (!leftUpperArm || !leftLowerArm || !leftHand || !rightUpperArm || !rightLowerArm || !rightHand) return

    model.updateMatrixWorld(true)
    const leftShoulder = leftUpperArm.getWorldPosition(new THREE.Vector3())
    const rightShoulder = rightUpperArm.getWorldPosition(new THREE.Vector3())
    const leftDirection = leftShoulder.sub(rightShoulder)
    leftDirection.y = 0
    if (leftDirection.lengthSq() < 1e-6) leftDirection.set(-1, 0, 0)
    leftDirection.normalize()
    const rightDirection = leftDirection.clone().negate()

    const alignBone = (bone: THREE.Bone, child: THREE.Bone, desiredDirection: THREE.Vector3) => {
      model.updateMatrixWorld(true)
      const head = bone.getWorldPosition(new THREE.Vector3())
      const childHead = child.getWorldPosition(new THREE.Vector3())
      const currentDirection = childHead.sub(head).normalize()
      if (currentDirection.lengthSq() < 1e-6) return
      const swing = new THREE.Quaternion().setFromUnitVectors(currentDirection, desiredDirection)
      const currentWorld = bone.getWorldQuaternion(new THREE.Quaternion())
      const desiredWorld = swing.multiply(currentWorld)
      const parentWorld = bone.parent?.getWorldQuaternion(new THREE.Quaternion()) ?? new THREE.Quaternion()
      bone.quaternion.copy(parentWorld.invert().multiply(desiredWorld))
      bone.updateMatrixWorld(true)
    }

    alignBone(leftUpperArm, leftLowerArm, leftDirection)
    alignBone(rightUpperArm, rightLowerArm, rightDirection)
    alignBone(leftLowerArm, leftHand, leftDirection)
    alignBone(rightLowerArm, rightHand, rightDirection)
    model.updateMatrixWorld(true)
  }

  private createBoneHandles(bones: THREE.Bone[], profile: RigCalibrationProfile) {
    const mappedNames = new Set(Object.values(profile.slots).map((slot) => slot?.boneName).filter(Boolean))
    for (const bone of bones) {
      if (!mappedNames.has(bone.name) || this.handles.has(bone.name)) continue
      const material = new THREE.MeshBasicMaterial({
        color: 0x7de8ff,
        depthTest: false,
        transparent: true,
        opacity: 0.95,
      })
      const handle = new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 8), material)
      handle.userData.boneName = bone.name
      handle.renderOrder = 30
      this.handles.set(bone.name, handle)
      this.scene.add(handle)
    }
    this.refreshHandleColors()
  }

  private createTPoseGuides(model: THREE.Group, profile: RigCalibrationProfile) {
    const bones = new Map<string, THREE.Bone>()
    model.traverse((object) => {
      if (object instanceof THREE.Bone) bones.set(object.name, object)
    })
    const leftArm = bones.get(profile.slots.leftUpperArm?.boneName ?? '')
    const rightArm = bones.get(profile.slots.rightUpperArm?.boneName ?? '')
    const leftPosition = new THREE.Vector3()
    const rightPosition = new THREE.Vector3()
    leftArm?.getWorldPosition(leftPosition)
    rightArm?.getWorldPosition(rightPosition)
    const shoulderY = leftArm && rightArm ? (leftPosition.y + rightPosition.y) / 2 : 1.4
    const material = new THREE.LineDashedMaterial({
      color: 0xffd84d,
      dashSize: 0.08,
      gapSize: 0.045,
      transparent: true,
      opacity: 0.78,
      depthTest: false,
    })
    const geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-1.25, shoulderY, 0),
      new THREE.Vector3(1.25, shoulderY, 0),
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 2.1, 0),
    ])
    const guide = new THREE.LineSegments(geometry, material)
    guide.computeLineDistances()
    guide.renderOrder = 10
    this.scene.add(guide)
  }

  private frameModel() {
    if (!this.model) return
    const bounds = new THREE.Box3().setFromObject(this.model)
    const center = bounds.getCenter(new THREE.Vector3())
    const size = bounds.getSize(new THREE.Vector3())
    const radius = Math.max(1.2, size.length() * 0.8)
    this.controls.target.copy(center)
    this.camera.position.set(center.x + radius * 0.8, center.y + radius * 0.15, center.z + radius * 1.35)
    this.camera.near = Math.max(0.01, radius / 100)
    this.camera.far = radius * 20
    this.camera.updateProjectionMatrix()
    this.controls.update()
  }

  private pickBone(event: PointerEvent) {
    if (event.button !== 0 || this.handles.size === 0) return
    const bounds = this.canvas.getBoundingClientRect()
    this.pointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
    )
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hit = this.raycaster.intersectObjects([...this.handles.values()], false)[0]
    const boneName = hit?.object.userData.boneName as string | undefined
    if (boneName) this.onBoneSelected(boneName)
  }

  private pointerDown(event: PointerEvent) {
    if (this.editMode === 'pose') {
      this.pickBone(event)
      return
    }
    if (event.button !== 0 || event.altKey || !this.weightPaintOptions.boneName) return
    event.preventDefault()
    this.painting = true
    this.currentStroke.clear()
    this.controls.enabled = false
    this.canvas.setPointerCapture(event.pointerId)
    this.paintAt(event)
  }

  private pointerMove(event: PointerEvent) {
    if (!this.painting || this.editMode !== 'weights') return
    const now = performance.now()
    if (now - this.lastPaintAt < 35) return
    this.paintAt(event)
  }

  private pointerUp(event: PointerEvent) {
    if (!this.painting) return
    this.painting = false
    this.controls.enabled = true
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId)
    if (this.currentStroke.size > 0) {
      this.undoStack.push([...this.currentStroke.values()])
      if (this.undoStack.length > 20) this.undoStack.shift()
      this.currentStroke.clear()
      this.refreshWeightStatus()
    }
  }

  private paintAt(event: PointerEvent) {
    if (!this.model || !this.skinWeightProfile) return
    this.lastPaintAt = performance.now()
    const bounds = this.canvas.getBoundingClientRect()
    this.pointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
    )
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hit = this.raycaster.intersectObjects(this.skinnedMeshes.map((entry) => entry.mesh), false)[0]
    if (!hit || !(hit.object instanceof THREE.SkinnedMesh)) return
    const meshEntry = this.skinnedMeshes.find((entry) => entry.mesh === hit.object)
    if (!meshEntry) return
    const boneIndex = hit.object.skeleton.bones.findIndex((bone) => bone.name === this.weightPaintOptions.boneName)
    if (boneIndex < 0) return

    const position = hit.object.geometry.getAttribute('position') as THREE.BufferAttribute
    const local = new THREE.Vector3()
    const world = new THREE.Vector3()
    const radiusSquared = this.weightPaintOptions.radius ** 2
    let meshEdit = this.skinWeightProfile.meshes[meshEntry.key]
    if (!meshEdit) {
      meshEdit = {
        meshKey: meshEntry.key,
        vertexCount: position.count,
        vertices: {},
      }
      this.skinWeightProfile.meshes[meshEntry.key] = meshEdit
    }

    for (let vertex = 0; vertex < position.count; vertex += 1) {
      local.fromBufferAttribute(position, vertex)
      hit.object.applyBoneTransform(vertex, local)
      world.copy(local)
      hit.object.localToWorld(world)
      const distanceSquared = world.distanceToSquared(hit.point)
      if (distanceSquared > radiusSquared) continue
      const falloff = 1 - Math.sqrt(distanceSquared) / this.weightPaintOptions.radius
      const strength = THREE.MathUtils.clamp(this.weightPaintOptions.strength * falloff, 0, 1)
      if (strength <= 0.002) continue
      const strokeKey = `${meshEntry.key}:${vertex}`
      const before = readVertexSkinWeights(hit.object, vertex)
      if (!this.currentStroke.has(strokeKey)) {
        this.currentStroke.set(strokeKey, {
          meshKey: meshEntry.key,
          vertex,
          value: before,
          previousEdit: meshEdit.vertices[String(vertex)],
        })
      }
      const after = this.paintVertexWeight(before, boneIndex, strength, this.weightPaintOptions.operation)
      writeVertexSkinWeights(hit.object, vertex, after)
      meshEdit.vertices[String(vertex)] = after
    }
    this.refreshHeatmap()
    this.refreshWeightStatus()
  }

  private paintVertexWeight(
    before: VertexSkinWeights,
    boneIndex: number,
    strength: number,
    operation: WeightPaintOperation,
  ): VertexSkinWeights {
    const indices = [...before.indices] as VertexSkinWeights['indices']
    const weights = [...before.weights] as VertexSkinWeights['weights']
    let slot = indices.findIndex((index) => index === boneIndex)

    if (operation === 'add') {
      if (slot < 0) {
        slot = weights.indexOf(Math.min(...weights))
        indices[slot] = boneIndex
        weights[slot] = 0
      }
      const old = weights[slot]
      const target = old + (1 - old) * strength
      const otherSum = Math.max(0, 1 - old)
      for (let index = 0; index < 4; index += 1) {
        if (index === slot) continue
        weights[index] = otherSum > 1e-6 ? weights[index] * (1 - target) / otherSum : 0
      }
      weights[slot] = target
    } else if (slot >= 0) {
      const old = weights[slot]
      const target = old * (1 - strength)
      const removed = old - target
      const otherSum = Math.max(0, 1 - old)
      if (otherSum > 1e-6) {
        for (let index = 0; index < 4; index += 1) {
          if (index !== slot) weights[index] += removed * weights[index] / otherSum
        }
        weights[slot] = target
      }
    }

    const sum = weights.reduce((total, weight) => total + Math.max(0, weight), 0)
    if (sum > 1e-6) {
      for (let index = 0; index < 4; index += 1) weights[index] = Math.max(0, weights[index]) / sum
    }
    return { indices, weights }
  }

  private refreshWeightStatus() {
    this.onWeightStatus(countEditedVertices(this.skinWeightProfile), this.undoStack.length > 0)
  }

  private refreshHeatmap() {
    const enabled = this.editMode === 'weights' && this.weightPaintOptions.heatmap
    for (const { mesh } of this.skinnedMeshes) {
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      for (const source of materials) {
        const material = source as THREE.MeshStandardMaterial
        const saved = material.userData.xsxbHeatmapState as {
          map: THREE.Texture | null
          color: THREE.Color
          emissive: THREE.Color
          emissiveIntensity: number
          vertexColors: boolean
        } | undefined
        if (enabled) {
          if (!saved) {
            material.userData.xsxbHeatmapState = {
              map: material.map,
              color: material.color.clone(),
              emissive: material.emissive.clone(),
              emissiveIntensity: material.emissiveIntensity,
              vertexColors: material.vertexColors,
            }
          }
          material.map = null
          material.color.set(0xffffff)
          material.emissive.set(0x242424)
          material.emissiveIntensity = 0.75
          material.vertexColors = true
        } else if (saved) {
          material.map = saved.map
          material.color.copy(saved.color)
          material.emissive.copy(saved.emissive)
          material.emissiveIntensity = saved.emissiveIntensity
          material.vertexColors = saved.vertexColors
          delete material.userData.xsxbHeatmapState
        }
        material.needsUpdate = true
      }
      if (!enabled || !this.weightPaintOptions.boneName) {
        mesh.geometry.deleteAttribute('color')
        continue
      }
      const vertexCount = mesh.geometry.getAttribute('position').count
      let colors = mesh.geometry.getAttribute('color') as THREE.BufferAttribute | undefined
      if (!colors || colors.count !== vertexCount) {
        colors = new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3)
        mesh.geometry.setAttribute('color', colors)
      }
      const boneIndex = mesh.skeleton.bones.findIndex((bone) => bone.name === this.weightPaintOptions.boneName)
      for (let vertex = 0; vertex < vertexCount; vertex += 1) {
        const value = readVertexSkinWeights(mesh, vertex)
        const slot = value.indices.findIndex((index) => index === boneIndex)
        const weight = slot >= 0 ? value.weights[slot] : 0
        const red = THREE.MathUtils.clamp(weight * 2, 0.05, 1)
        const green = THREE.MathUtils.clamp(1 - Math.abs(weight - 0.5) * 2, 0.08, 0.95)
        const blue = THREE.MathUtils.clamp((0.5 - weight) * 1.6, 0.03, 0.9)
        colors.setXYZ(vertex, red, green, blue)
      }
      colors.needsUpdate = true
    }
  }

  private refreshHandleColors() {
    const boneGroups = new Map<string, string>()
    if (this.profile) {
      for (const slot of RIG_SLOTS) {
        const boneName = this.profile.slots[slot.id]?.boneName
        if (boneName) boneGroups.set(boneName, slot.group)
      }
    }
    for (const [boneName, handle] of this.handles) {
      const material = handle.material as THREE.MeshBasicMaterial
      const group = boneGroups.get(boneName) ?? ''
      const baseColor = group.startsWith('左') ? 0xff6b78 : group.startsWith('右') ? 0xffd84d : 0x7de8ff
      material.color.set(boneName === this.selectedBoneName ? 0xffffff : baseColor)
      handle.scale.setScalar(boneName === this.selectedBoneName ? 1.75 : 1)
    }
  }

  private updateHandles() {
    if (!this.model) return
    const bones = new Map<string, THREE.Bone>()
    this.model.traverse((object) => {
      if (object instanceof THREE.Bone && this.handles.has(object.name)) bones.set(object.name, object)
    })
    for (const [boneName, handle] of this.handles) bones.get(boneName)?.getWorldPosition(handle.position)
  }

  private resize() {
    const parent = this.canvas.parentElement
    if (!parent) return
    const width = Math.max(1, parent.clientWidth)
    const height = Math.max(1, parent.clientHeight)
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private tick = () => {
    this.updateHandles()
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
    this.animationFrame = requestAnimationFrame(this.tick)
  }
}
