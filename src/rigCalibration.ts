import * as THREE from 'three'

export const RIG_CALIBRATION_STORAGE_KEY = 'xsxb-rig-calibrations-v1'

export const RIG_SLOTS = [
  { id: 'hips', label: '骨盆', group: '躯干', aliases: ['Hips', 'Hip', 'Pelvis', 'Root', 'pelvis'] },
  { id: 'spine', label: '脊柱', group: '躯干', aliases: ['Waist', 'Spine', 'Spine1', 'spine_01'] },
  { id: 'chest', label: '胸腔', group: '躯干', aliases: ['Chest', 'Spine01', 'Spine1', 'spine_02'] },
  { id: 'upperChest', label: '上胸', group: '躯干', aliases: ['UpperChest', 'Spine02', 'Spine2', 'Spine3', 'spine_03'] },
  { id: 'neck', label: '颈部', group: '躯干', aliases: ['Neck', 'neck_01'] },
  { id: 'head', label: '头部', group: '躯干', aliases: ['Head'] },
  { id: 'leftShoulder', label: '左肩', group: '左臂', aliases: ['L_Shoulder', 'L_Clavicle', 'LeftShoulder', 'clavicle_l'] },
  { id: 'leftUpperArm', label: '左上臂', group: '左臂', aliases: ['L_UpperArm', 'LeftArm', 'LeftUpperArm', 'upperarm_l'] },
  { id: 'leftLowerArm', label: '左前臂', group: '左臂', aliases: ['L_Forearm', 'LeftForeArm', 'LeftLowerArm', 'lowerarm_l'] },
  { id: 'leftHand', label: '左手', group: '左臂', aliases: ['L_Hand', 'LeftHand', 'hand_l'] },
  { id: 'rightShoulder', label: '右肩', group: '右臂', aliases: ['R_Shoulder', 'R_Clavicle', 'RightShoulder', 'clavicle_r'] },
  { id: 'rightUpperArm', label: '右上臂', group: '右臂', aliases: ['R_UpperArm', 'RightArm', 'RightUpperArm', 'upperarm_r'] },
  { id: 'rightLowerArm', label: '右前臂', group: '右臂', aliases: ['R_Forearm', 'RightForeArm', 'RightLowerArm', 'lowerarm_r'] },
  { id: 'rightHand', label: '右手', group: '右臂', aliases: ['R_Hand', 'RightHand', 'hand_r'] },
  { id: 'leftUpperLeg', label: '左大腿', group: '左腿', aliases: ['L_Thigh', 'LeftUpLeg', 'LeftUpperLeg', 'thigh_l'] },
  { id: 'leftLowerLeg', label: '左小腿', group: '左腿', aliases: ['L_Calf', 'LeftLeg', 'LeftLowerLeg', 'calf_l'] },
  { id: 'leftFoot', label: '左脚', group: '左腿', aliases: ['L_Foot', 'LeftFoot', 'foot_l'] },
  { id: 'leftToes', label: '左脚趾', group: '左腿', aliases: ['L_ToeBase', 'LeftToeBase', 'LeftToes', 'ball_l'] },
  { id: 'rightUpperLeg', label: '右大腿', group: '右腿', aliases: ['R_Thigh', 'RightUpLeg', 'RightUpperLeg', 'thigh_r'] },
  { id: 'rightLowerLeg', label: '右小腿', group: '右腿', aliases: ['R_Calf', 'RightLeg', 'RightLowerLeg', 'calf_r'] },
  { id: 'rightFoot', label: '右脚', group: '右腿', aliases: ['R_Foot', 'RightFoot', 'foot_r'] },
  { id: 'rightToes', label: '右脚趾', group: '右腿', aliases: ['R_ToeBase', 'RightToeBase', 'RightToes', 'ball_r'] },
] as const

export type RigSlotId = typeof RIG_SLOTS[number]['id']

export interface RigSlotCalibration {
  boneName: string
  rotation: [number, number, number]
}

export interface RigCalibrationProfile {
  version: 1
  actorSource: string
  updatedAt: string
  slots: Partial<Record<RigSlotId, RigSlotCalibration>>
}

type RigCalibrationStore = Record<string, RigCalibrationProfile>

function normalizeBoneName(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function readStore(): RigCalibrationStore {
  try {
    const raw = window.localStorage.getItem(RIG_CALIBRATION_STORAGE_KEY)
    return raw ? JSON.parse(raw) as RigCalibrationStore : {}
  } catch {
    return {}
  }
}

export function loadRigCalibration(actorSource: string) {
  return readStore()[actorSource]
}

export function saveRigCalibration(profile: RigCalibrationProfile) {
  const store = readStore()
  store[profile.actorSource] = profile
  window.localStorage.setItem(RIG_CALIBRATION_STORAGE_KEY, JSON.stringify(store))
}

export function clearRigCalibration(actorSource: string) {
  const store = readStore()
  delete store[actorSource]
  window.localStorage.setItem(RIG_CALIBRATION_STORAGE_KEY, JSON.stringify(store))
}

export function exportRigCalibrations() {
  return readStore()
}

export function inferBoneName(slotId: RigSlotId, boneNames: string[]) {
  const slot = RIG_SLOTS.find((item) => item.id === slotId)
  if (!slot) return ''
  let bestName = ''
  let bestScore = 0
  for (const boneName of boneNames) {
    const normalizedBone = normalizeBoneName(boneName)
    for (const alias of slot.aliases) {
      const normalizedAlias = normalizeBoneName(alias)
      const score = normalizedBone === normalizedAlias
        ? 1000
        : normalizedBone.endsWith(normalizedAlias)
          ? 800
          : normalizedBone.includes(normalizedAlias)
            ? 600
            : 0
      if (score > bestScore) {
        bestName = boneName
        bestScore = score
      }
    }
  }
  return bestName
}

export function createRigCalibrationProfile(
  actorSource: string,
  boneNames: string[],
  saved: RigCalibrationProfile | null | undefined = loadRigCalibration(actorSource),
): RigCalibrationProfile {
  const slots: RigCalibrationProfile['slots'] = {}
  for (const slot of RIG_SLOTS) {
    const savedSlot = saved?.slots[slot.id]
    const savedBoneExists = savedSlot && boneNames.includes(savedSlot.boneName)
    const boneName = savedBoneExists ? savedSlot.boneName : inferBoneName(slot.id, boneNames)
    if (!boneName) continue
    slots[slot.id] = {
      boneName,
      rotation: savedBoneExists ? [...savedSlot.rotation] as [number, number, number] : [0, 0, 0],
    }
  }
  return {
    version: 1,
    actorSource,
    updatedAt: saved?.updatedAt ?? new Date(0).toISOString(),
    slots,
  }
}

export function applyRigCalibration(model: THREE.Object3D, profile?: RigCalibrationProfile) {
  if (!profile) return
  const bones = new Map<string, THREE.Bone>()
  model.traverse((object) => {
    if (object instanceof THREE.Bone) bones.set(object.name, object)
  })
  const adjusted = new Set<string>()
  for (const slot of RIG_SLOTS) {
    const value = profile.slots[slot.id]
    if (!value || adjusted.has(value.boneName)) continue
    const bone = bones.get(value.boneName)
    if (!bone) continue
    const correction = new THREE.Quaternion().setFromEuler(new THREE.Euler(
      THREE.MathUtils.degToRad(value.rotation[0]),
      THREE.MathUtils.degToRad(value.rotation[1]),
      THREE.MathUtils.degToRad(value.rotation[2]),
      'XYZ',
    ))
    bone.quaternion.multiply(correction)
    adjusted.add(value.boneName)
  }
  model.updateMatrixWorld(true)
}

export function removeRigCalibration(model: THREE.Object3D, profile?: RigCalibrationProfile) {
  if (!profile) return
  const bones = new Map<string, THREE.Bone>()
  model.traverse((object) => {
    if (object instanceof THREE.Bone) bones.set(object.name, object)
  })
  const adjusted = new Set<string>()
  for (const slot of RIG_SLOTS) {
    const value = profile.slots[slot.id]
    if (!value || adjusted.has(value.boneName)) continue
    const bone = bones.get(value.boneName)
    if (!bone) continue
    const correction = new THREE.Quaternion().setFromEuler(new THREE.Euler(
      THREE.MathUtils.degToRad(value.rotation[0]),
      THREE.MathUtils.degToRad(value.rotation[1]),
      THREE.MathUtils.degToRad(value.rotation[2]),
      'XYZ',
    ))
    bone.quaternion.multiply(correction.invert())
    adjusted.add(value.boneName)
  }
  model.updateMatrixWorld(true)
}
