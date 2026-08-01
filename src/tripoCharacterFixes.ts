import * as THREE from 'three'

const TRIPO_RIGHT_FOOT_PITCH_DEGREES = 16

export function applyTripoRightFootCorrection(model: THREE.Object3D, inverse = false) {
  const rightFoot = model.getObjectByName('R_Foot')
  if (!(rightFoot instanceof THREE.Bone) || !rightFoot.parent) return false
  model.updateMatrixWorld(true)
  const parentWorldRotation = rightFoot.parent.getWorldQuaternion(new THREE.Quaternion())
  const parentSpacePitchAxis = new THREE.Vector3(1, 0, 0)
    .applyQuaternion(parentWorldRotation.invert())
    .normalize()
  const correction = new THREE.Quaternion().setFromAxisAngle(
    parentSpacePitchAxis,
    THREE.MathUtils.degToRad(TRIPO_RIGHT_FOOT_PITCH_DEGREES * (inverse ? -1 : 1)),
  )
  rightFoot.quaternion.premultiply(correction)
  model.updateMatrixWorld(true)
  return true
}
