import * as THREE from 'three'

export interface VertexSkinWeights {
  indices: [number, number, number, number]
  weights: [number, number, number, number]
}

export interface MeshSkinWeightEdits {
  meshKey: string
  vertexCount: number
  vertices: Record<string, VertexSkinWeights>
}

export interface SkinWeightProfile {
  version: 1
  actorSource: string
  updatedAt: string
  meshes: Record<string, MeshSkinWeightEdits>
}

export interface SkinnedMeshEntry {
  key: string
  mesh: THREE.SkinnedMesh
}

interface BaseSkinState {
  indices: ArrayLike<number>
  weights: ArrayLike<number>
}

const DATABASE_NAME = 'xsxb-animation-director'
const STORE_NAME = 'skin-weight-profiles'
const BASE_SKIN_STATE = 'xsxbBaseSkinState'

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'actorSource' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('蒙皮权重数据库打开失败'))
  })
}

export function createSkinWeightProfile(actorSource: string): SkinWeightProfile {
  return {
    version: 1,
    actorSource,
    updatedAt: new Date().toISOString(),
    meshes: {},
  }
}

export async function loadSkinWeightProfile(actorSource: string) {
  const database = await openDatabase()
  return new Promise<SkinWeightProfile | undefined>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly')
    const request = transaction.objectStore(STORE_NAME).get(actorSource)
    request.onsuccess = () => resolve(request.result as SkinWeightProfile | undefined)
    request.onerror = () => reject(request.error ?? new Error('蒙皮权重读取失败'))
    transaction.oncomplete = () => database.close()
  })
}

export async function saveSkinWeightProfile(profile: SkinWeightProfile) {
  const database = await openDatabase()
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).put(profile)
    transaction.oncomplete = () => {
      database.close()
      resolve()
    }
    transaction.onerror = () => reject(transaction.error ?? new Error('蒙皮权重保存失败'))
  })
}

export async function clearSkinWeightProfile(actorSource: string) {
  const database = await openDatabase()
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).delete(actorSource)
    transaction.oncomplete = () => {
      database.close()
      resolve()
    }
    transaction.onerror = () => reject(transaction.error ?? new Error('蒙皮权重清除失败'))
  })
}

export function collectSkinnedMeshes(model: THREE.Object3D): SkinnedMeshEntry[] {
  const entries: SkinnedMeshEntry[] = []
  model.traverse((object) => {
    if (!(object instanceof THREE.SkinnedMesh)) return
    const vertexCount = object.geometry.getAttribute('position')?.count ?? 0
    entries.push({
      key: `${entries.length}:${object.name || 'skinned-mesh'}:${vertexCount}`,
      mesh: object,
    })
  })
  return entries
}

export function captureBaseSkinWeights(model: THREE.Object3D) {
  for (const { mesh } of collectSkinnedMeshes(model)) {
    const indices = mesh.geometry.getAttribute('skinIndex') as THREE.BufferAttribute | undefined
    const weights = mesh.geometry.getAttribute('skinWeight') as THREE.BufferAttribute | undefined
    if (!indices || !weights || mesh.geometry.userData[BASE_SKIN_STATE]) continue
    mesh.geometry.userData[BASE_SKIN_STATE] = {
      indices: Array.from(indices.array),
      weights: Array.from(weights.array),
    } satisfies BaseSkinState
  }
}

export function restoreBaseSkinWeights(model: THREE.Object3D) {
  for (const { mesh } of collectSkinnedMeshes(model)) {
    const base = mesh.geometry.userData[BASE_SKIN_STATE] as BaseSkinState | undefined
    const indices = mesh.geometry.getAttribute('skinIndex') as THREE.BufferAttribute | undefined
    const weights = mesh.geometry.getAttribute('skinWeight') as THREE.BufferAttribute | undefined
    if (!base || !indices || !weights) continue
    for (let index = 0; index < indices.array.length; index += 1) {
      indices.array[index] = base.indices[index]
      weights.array[index] = base.weights[index]
    }
    indices.needsUpdate = true
    weights.needsUpdate = true
  }
}

export function readVertexSkinWeights(mesh: THREE.SkinnedMesh, vertex: number): VertexSkinWeights {
  const indices = mesh.geometry.getAttribute('skinIndex') as THREE.BufferAttribute
  const weights = mesh.geometry.getAttribute('skinWeight') as THREE.BufferAttribute
  return {
    indices: [indices.getX(vertex), indices.getY(vertex), indices.getZ(vertex), indices.getW(vertex)],
    weights: [weights.getX(vertex), weights.getY(vertex), weights.getZ(vertex), weights.getW(vertex)],
  }
}

export function writeVertexSkinWeights(mesh: THREE.SkinnedMesh, vertex: number, value: VertexSkinWeights) {
  const indices = mesh.geometry.getAttribute('skinIndex') as THREE.BufferAttribute
  const weights = mesh.geometry.getAttribute('skinWeight') as THREE.BufferAttribute
  indices.setXYZW(vertex, ...value.indices)
  weights.setXYZW(vertex, ...value.weights)
  indices.needsUpdate = true
  weights.needsUpdate = true
}

export function applySkinWeightProfile(model: THREE.Object3D, profile?: SkinWeightProfile) {
  if (!profile) return 0
  let applied = 0
  const entries = new Map(collectSkinnedMeshes(model).map((entry) => [entry.key, entry.mesh]))
  for (const meshEdit of Object.values(profile.meshes)) {
    const mesh = entries.get(meshEdit.meshKey)
    if (!mesh || mesh.geometry.getAttribute('position')?.count !== meshEdit.vertexCount) continue
    for (const [vertexKey, value] of Object.entries(meshEdit.vertices)) {
      const vertex = Number(vertexKey)
      if (!Number.isInteger(vertex) || vertex < 0 || vertex >= meshEdit.vertexCount) continue
      writeVertexSkinWeights(mesh, vertex, value)
      applied += 1
    }
  }
  return applied
}

export function countEditedVertices(profile?: SkinWeightProfile) {
  if (!profile) return 0
  return Object.values(profile.meshes).reduce((sum, mesh) => sum + Object.keys(mesh.vertices).length, 0)
}
