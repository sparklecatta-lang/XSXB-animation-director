import * as THREE from 'three'

export const ADVENTURER_GIRL_ACTOR_SOURCE = 'tripo-adventurer-girl-6-moves'
export function isAdventurerGirlActorSource(actorSource: string) {
  return actorSource.startsWith('tripo-adventurer-girl-')
}

const HORIZONTAL_ROOT_TRACKS = new Set([
  'Root.position',
  'Master.position',
  'RootPos.position',
  'Wolf_Rig.position',
])

export function lockHorizontalRootTranslation(source: THREE.AnimationClip) {
  const clip = source.clone()
  for (const track of clip.tracks) {
    if (!HORIZONTAL_ROOT_TRACKS.has(track.name) || track.getValueSize() !== 3) continue
    const [x, , z] = track.values
    for (let index = 0; index < track.values.length; index += 3) {
      track.values[index] = x
      track.values[index + 2] = z
    }
  }
  return clip
}

export function makeAdventurerMaterialsMatte(model: THREE.Object3D) {
  model.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of materials) {
      if (material instanceof THREE.MeshPhongMaterial) {
        material.specular.set(0x080808)
        material.shininess = 2
        material.reflectivity = 0
      } else if (material instanceof THREE.MeshStandardMaterial) {
        material.metalness = 0
        material.roughness = 0.92
        material.envMapIntensity = 0.15
      }
      material.needsUpdate = true
    }
  })
}
