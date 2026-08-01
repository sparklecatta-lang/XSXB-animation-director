export type BodyType = 'male' | 'female'
export type WeaponType = 'none' | 'sword' | 'pistol' | 'shield' | 'axe' | 'rifle' | 'staff'
export type WeaponSelection = 'auto' | 'none' | 'custom'
export type WeaponSource = 'none' | 'library' | 'slot' | 'embedded'
export type CameraPreset = 'wide' | 'portrait' | 'low' | 'profile'
export type MotionCategory = '基础' | '移动' | '战斗' | '表演'
export type MotionId = 'idle' | 'walk' | 'run' | 'wave' | 'guard' | 'slash' | 'aim' | 'crouch' | 'jump' | 'hit' | 'dance'

export interface MotionDefinition {
  id: string
  clipName: string
  name: string
  category: MotionCategory
  duration: number
  color: string
  tags: string[]
  series: string
  author: string
  weaponSource: WeaponSource
  suggestedWeapon: WeaponType
  /** Which locally installed model/rig pack must play this clip. */
  actorSource?: string
  actorMode?: 'shared-rig' | 'pack-rig' | 'original-rig'
  sourcePath?: string
  boneMatch?: string
  builtInProp?: boolean
}

export interface TimelineClip extends MotionDefinition {
  motionId: string
  start: number
  speed: number
  /** Hidden source time before the visible portion, measured in source seconds. */
  sourceOffset: number
  /** Full, untrimmed source length in source seconds. */
  sourceDuration: number
}

export interface LibraryClipInfo {
  clipName: string
  displayName?: string
  duration: number
  actorSource: string
  author: string
  series: string
  actorMode: 'shared-rig' | 'pack-rig' | 'original-rig'
  sourcePath?: string
  boneMatch?: string
  builtInProp?: boolean
}

export type VideoAspect = 'square' | 'classic' | 'widescreen'

export const VIDEO_ASPECTS: Array<{ id: VideoAspect; label: string }> = [
  { id: 'square', label: '1:1' },
  { id: 'classic', label: '4:3' },
  { id: 'widescreen', label: '16:9' },
]

export const VIDEO_RESOLUTIONS: Record<VideoAspect, { width: number; height: number }> = {
  square: { width: 720, height: 720 },
  classic: { width: 960, height: 720 },
  widescreen: { width: 1280, height: 720 },
}
