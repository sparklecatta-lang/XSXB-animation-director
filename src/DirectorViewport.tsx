import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH, canEncodeVideo } from 'mediabunny'
import * as THREE from 'three'
import { DirectorScene } from './DirectorScene'
import { VIDEO_RESOLUTIONS } from './types'
import type {
  BodyType,
  CameraPreset,
  LibraryClipInfo,
  MotionDefinition,
  TimelineClip,
  VideoAspect,
  WeaponSelection,
} from './types'

export interface DirectorViewportHandle {
  exportMp4: (duration: number, fps: number, onProgress: (progress: number) => void) => Promise<void>
  exportPng: (frameNumber: number) => void
  exportEightDirectionPngs: (
    motions: MotionDefinition[],
    fps: number,
    overheadDegrees: number,
    originalScalePercent: number,
    onProgress: (progress: number) => void,
  ) => Promise<void>
  resetEightDirectionExportView: (overheadDegrees: number) => void
  loadCustomWeapon: (url: string) => Promise<void>
  refreshRigCalibration: (actorSource: string) => void
  refreshSkinWeights: (actorSource: string) => Promise<void>
}

interface Props {
  bodyType: BodyType
  weapon: WeaponSelection
  cameraPreset: CameraPreset
  cameraLocked: boolean
  actorAngle: number
  modelColor: string
  background: string
  floorColor: string
  mergeFloorBackground: boolean
  pixelSize: number
  toonStrength: number
  eightDirectionOverhead: number
  eightDirectionPreviewActive: boolean
  videoAspect: VideoAspect
  time: number
  clips: TimelineClip[]
  previewMotion?: MotionDefinition
  previewTime: number
  onLibraryLoaded: (clips: LibraryClipInfo[]) => void
}

function previewClipFor(motion: MotionDefinition): TimelineClip {
  return {
    ...motion,
    id: 'preview-motion',
    motionId: motion.id,
    start: 0,
    speed: 1,
    sourceOffset: 0,
    sourceDuration: motion.duration,
  }
}

function renderCurrent(scene: DirectorScene, current: Props) {
  if (current.previewMotion) {
    scene.render(current.previewTime, [previewClipFor(current.previewMotion)], current.weapon)
    return
  }
  scene.render(current.time, current.clips, current.weapon)
}

function renderCurrentForExport(scene: DirectorScene, current: Props) {
  if (current.previewMotion) {
    scene.renderExportFrame(current.previewTime, [previewClipFor(current.previewMotion)], current.weapon)
    return
  }
  scene.renderExportFrame(current.time, current.clips, current.weapon)
}

function canvasPngBytes(canvas: HTMLCanvasElement) {
  return new Promise<Uint8Array>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('画布没有生成 PNG 数据。'))
        return
      }
      void blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject)
    }, 'image/png')
  })
}

function safeFileName(value: string) {
  return value.trim().replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '-').replace(/\s+/g, '_') || 'action'
}

const DirectorViewport = forwardRef<DirectorViewportHandle, Props>(function DirectorViewport(props, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sceneRef = useRef<DirectorScene | null>(null)
  const propsRef = useRef(props)
  const exportingRef = useRef(false)
  propsRef.current = props

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const scene = new DirectorScene(canvas, props.bodyType, (clips) => propsRef.current.onLibraryLoaded(clips))
    sceneRef.current = scene
    let frame = 0
    const tick = () => {
      if (!exportingRef.current) renderCurrent(scene, propsRef.current)
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => {
      cancelAnimationFrame(frame)
      scene.dispose()
      sceneRef.current = null
    }
  }, [])

  useEffect(() => sceneRef.current?.setBodyType(props.bodyType), [props.bodyType])
  useEffect(() => sceneRef.current?.setWeaponSelection(props.weapon), [props.weapon])
  useEffect(() => {
    if (!props.eightDirectionPreviewActive) sceneRef.current?.setCameraPreset(props.cameraPreset)
  }, [props.cameraPreset, props.eightDirectionPreviewActive])
  useEffect(() => sceneRef.current?.setCameraLocked(props.cameraLocked), [props.cameraLocked])
  useEffect(() => sceneRef.current?.setActorAngle(props.actorAngle), [props.actorAngle])
  useEffect(() => sceneRef.current?.setModelColor(props.modelColor), [props.modelColor])
  useEffect(() => sceneRef.current?.setBackground(props.background), [props.background])
  useEffect(() => sceneRef.current?.setFloorColor(props.floorColor), [props.floorColor])
  useEffect(() => sceneRef.current?.setMergedStage(props.mergeFloorBackground), [props.mergeFloorBackground])
  useEffect(() => sceneRef.current?.setPixelSize(props.pixelSize), [props.pixelSize])
  useEffect(() => sceneRef.current?.setToonStrength(props.toonStrength), [props.toonStrength])
  useEffect(
    () => sceneRef.current?.setEightDirectionPreview(
      props.eightDirectionPreviewActive,
      props.eightDirectionOverhead,
    ),
    [props.eightDirectionOverhead, props.eightDirectionPreviewActive],
  )

  useImperativeHandle(ref, () => ({
    resetEightDirectionExportView(overheadDegrees) {
      sceneRef.current?.resetEightDirectionExportView(overheadDegrees)
    },
    refreshRigCalibration(actorSource) {
      sceneRef.current?.refreshRigCalibration(actorSource)
    },
    refreshSkinWeights(actorSource) {
      return sceneRef.current?.refreshSkinWeights(actorSource) ?? Promise.resolve()
    },
    loadCustomWeapon(url) {
      return sceneRef.current?.loadCustomWeapon(url) ?? Promise.reject(new Error('3D 舞台尚未就绪'))
    },
    exportPng(frameNumber) {
      const canvas = canvasRef.current
      const scene = sceneRef.current
      if (!canvas || !scene) throw new Error('3D 舞台尚未就绪')
      const current = propsRef.current
      const { width, height } = VIDEO_RESOLUTIONS[current.videoAspect]
      exportingRef.current = true
      scene.beginExport(width, height)
      try {
        renderCurrentForExport(scene, current)
        const anchor = document.createElement('a')
        anchor.href = canvas.toDataURL('image/png')
        anchor.download = `animation-frame-${String(frameNumber).padStart(5, '0')}-${width}x${height}.png`
        anchor.click()
      } finally {
        scene.endExport()
        exportingRef.current = false
      }
    },
    async exportEightDirectionPngs(motions, fps, overheadDegrees, originalScalePercent, onProgress) {
      const canvas = canvasRef.current
      const scene = sceneRef.current
      if (!canvas || !scene) throw new Error('3D 舞台尚未就绪')
      if (motions.length === 0) throw new Error('至少选择一个要导出的动作。')
      const { Zip, ZipPassThrough, strToU8 } = await import('fflate')
      const current = propsRef.current
      const { width, height } = VIDEO_RESOLUTIONS[current.videoAspect]
      const pixelScale = Math.max(1, Math.round(current.pixelSize))
      const pixelDensityScale = pixelScale > 1 ? Math.min(window.devicePixelRatio, 2) : 1
      const renderWidth = Math.max(1, Math.round(width * pixelDensityScale))
      const renderHeight = Math.max(1, Math.round(height * pixelDensityScale))
      const directions = Array.from({ length: 8 }, (_, index) => ({
        angle: index * 45,
        folder: `dir_${index}_${String(index * 45).padStart(3, '0')}deg`,
      }))
      const actions = motions.map((motion, index) => {
        const frameCount = Math.max(1, Math.ceil(motion.duration * fps))
        const baseId = safeFileName(motion.clipName || motion.id)
        return {
          motion,
          id: `${String(index).padStart(2, '0')}_${baseId}`,
          frameCount,
        }
      })
      const totalFrames = actions.reduce((total, action) => total + action.frameCount * directions.length, 0)
      const chunks: ArrayBuffer[] = []
      let resolveArchive!: () => void
      let rejectArchive!: (reason?: unknown) => void
      const archiveComplete = new Promise<void>((resolve, reject) => {
        resolveArchive = resolve
        rejectArchive = reject
      })
      const archive = new Zip((error, data, final) => {
        if (error) {
          rejectArchive(error)
          return
        }
        chunks.push(Uint8Array.from(data).buffer)
        if (final) resolveArchive()
      })
      const addArchiveFile = (name: string, bytes: Uint8Array) => {
        const file = new ZipPassThrough(name)
        archive.add(file)
        file.push(bytes, true)
      }

      exportingRef.current = true
      scene.beginEightDirectionExport(renderWidth, renderHeight, overheadDegrees)
      try {
        const worldBounds = new THREE.Box3()
        let measured = 0
        for (const direction of directions) {
          scene.setActorAngle(direction.angle)
          for (const action of actions) {
            for (let frame = 0; frame < action.frameCount; frame += 1) {
              scene.renderExportFrame(frame / fps, [previewClipFor(action.motion)], current.weapon)
              worldBounds.union(scene.getCurrentExportBounds())
              measured += 1
              onProgress(measured / (totalFrames * 2))
              if (measured % 24 === 0) await new Promise(requestAnimationFrame)
            }
          }
        }

        scene.fitEightDirectionBounds(worldBounds, renderWidth, renderHeight, overheadDegrees)
        const crop = scene.getEightDirectionCrop(worldBounds, renderWidth, renderHeight)
        if (crop.clipped) throw new Error('统一画布仍然触碰基础画布边界，请降低俯视角后重试。')

        const smoothScale = pixelScale === 1
          ? THREE.MathUtils.clamp(originalScalePercent / 100, 0.25, 1)
          : 1
        const outputWidth = Math.max(1, Math.round(crop.width * smoothScale / pixelScale))
        const outputHeight = Math.max(1, Math.round(crop.height * smoothScale / pixelScale))
        const outputPivotX = crop.pivotX * outputWidth / crop.width
        const outputPivotY = crop.pivotY * outputHeight / crop.height
        const outputCanvas = document.createElement('canvas')
        outputCanvas.width = outputWidth
        outputCanvas.height = outputHeight
        const outputContext = outputCanvas.getContext('2d', { alpha: true })
        if (!outputContext) throw new Error('浏览器无法创建透明 PNG 画布。')
        outputContext.imageSmoothingEnabled = pixelScale === 1 && smoothScale < 1
        outputContext.imageSmoothingQuality = 'high'

        const manifestActions = actions.map((action) => ({
          id: action.id,
          name: action.motion.name,
          clipName: action.motion.clipName,
          actorSource: action.motion.actorSource ?? 'cc0',
          sourcePath: action.motion.sourcePath ?? null,
          fps,
          frameDurationMs: 1000 / fps,
          frameCount: action.frameCount,
          durationSeconds: action.motion.duration,
          loopSuggested: /idle|walk|run|sprint|crouch|swim/i.test(action.motion.clipName),
          directions: directions.map((direction) => {
            const folder = `actions/${action.id}/${direction.folder}`
            return {
              index: directions.indexOf(direction),
              angleDegrees: direction.angle,
              folder,
              frames: Array.from(
                { length: action.frameCount },
                (_, frame) => `${folder}/frame_${String(frame).padStart(5, '0')}.png`,
              ),
            }
          }),
        }))
        addArchiveFile('manifest.json', strToU8(JSON.stringify({
          schema: 'xsxb-eight-direction-sprite-pack',
          schemaVersion: 1,
          generatedAt: new Date().toISOString(),
          image: {
            format: 'png',
            colorSpace: 'srgb',
            transparent: true,
            width: outputWidth,
            height: outputHeight,
            uniformCanvas: true,
            pixelMode: pixelScale > 1
              ? 'true-pixel'
              : smoothScale < 1 ? 'smooth-scaled' : 'full-resolution',
            pixelSize: pixelScale,
            truePixelResolution: pixelScale > 1,
            previewPixelDensityScale: pixelDensityScale,
            toonFilterStrength: current.toonStrength,
            smoothScaled: pixelScale === 1 && smoothScale < 1,
            scalePercent: pixelScale === 1 ? Math.round(smoothScale * 100) : 100,
            paddingPixels: crop.padding * outputWidth / crop.width,
            sourceCropWidth: crop.width,
            sourceCropHeight: crop.height,
            sourcePaddingPixels: crop.padding,
          },
          pivot: {
            meaning: 'character ground origin',
            x: outputPivotX,
            y: outputPivotY,
            normalizedX: outputPivotX / outputWidth,
            normalizedY: outputPivotY / outputHeight,
          },
          coordinateSystem: {
            imageOrigin: 'top-left',
            frameIndexBase: 0,
            directionIndexBase: 0,
            directionOrder: 'clockwise',
            direction0: 'front',
            angleUnit: 'degrees',
          },
          camera: {
            projection: 'perspective',
            overheadDegrees,
            sourceRenderWidth: renderWidth,
            sourceRenderHeight: renderHeight,
            baseRenderWidth: width,
            baseRenderHeight: height,
          },
          directions: directions.map((direction, index) => ({
            index,
            angleDegrees: direction.angle,
            folderName: direction.folder,
          })),
          actions: manifestActions,
        }, null, 2)))

        let completed = 0
        for (const direction of directions) {
          scene.setActorAngle(direction.angle)
          for (const action of actions) {
            for (let frame = 0; frame < action.frameCount; frame += 1) {
              scene.renderExportFrame(frame / fps, [previewClipFor(action.motion)], current.weapon)
              outputContext.clearRect(0, 0, outputWidth, outputHeight)
              outputContext.drawImage(
                canvas,
                crop.x,
                crop.y,
                crop.width,
                crop.height,
                0,
                0,
                outputWidth,
                outputHeight,
              )
              const bytes = await canvasPngBytes(outputCanvas)
              const folder = `actions/${action.id}/${direction.folder}`
              addArchiveFile(`${folder}/frame_${String(frame).padStart(5, '0')}.png`, bytes)
              completed += 1
              onProgress((totalFrames + completed) / (totalFrames * 2))
            }
          }
        }
        archive.end()
        await archiveComplete
        const url = URL.createObjectURL(new Blob(chunks, { type: 'application/zip' }))
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = `eight-direction-${safeFileName(motions[0].actorSource ?? motions[0].series)}-${new Date().toISOString().slice(0, 10)}.zip`
        anchor.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      } finally {
        scene.setActorAngle(current.actorAngle)
        scene.endEightDirectionExport()
        exportingRef.current = false
      }
    },
    async exportMp4(duration, fps, onProgress) {
      const canvas = canvasRef.current
      const scene = sceneRef.current
      if (!canvas || !scene) throw new Error('3D 舞台尚未就绪')

      const current = propsRef.current
      const { width, height } = VIDEO_RESOLUTIONS[current.videoAspect]
      const canEncodeAvc = await canEncodeVideo('avc', { width, height, bitrate: QUALITY_HIGH })
      if (!canEncodeAvc) throw new Error('当前浏览器无法编码 H.264 MP4，请使用最新版 Chrome 或 Edge。')

      exportingRef.current = true
      scene.beginExport(width, height)
      try {
        const target = new BufferTarget()
        const output = new Output({ format: new Mp4OutputFormat(), target })
        const videoSource = new CanvasSource(canvas, { codec: 'avc', bitrate: QUALITY_HIGH })
        output.addVideoTrack(videoSource)
        await output.start()

        const frameDuration = 1 / fps
        const frameCount = Math.max(1, Math.ceil(duration * fps))
        for (let frame = 0; frame < frameCount; frame += 1) {
          scene.renderExportFrame(frame * frameDuration, current.clips, current.weapon)
          await videoSource.add(frame * frameDuration, frameDuration)
          onProgress((frame + 1) / frameCount)
        }

        await output.finalize()
        if (!target.buffer) throw new Error('MP4 编码完成，但没有生成视频数据。')
        const url = URL.createObjectURL(new Blob([target.buffer], { type: 'video/mp4' }))
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = `animation-director-${current.videoAspect}-${width}x${height}-${new Date().toISOString().slice(0, 10)}.mp4`
        anchor.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      } finally {
        scene.endExport()
        exportingRef.current = false
      }
    },
  }))

  return (
    <div className={`director-canvas-shell stage-canvas-${props.videoAspect}`}>
      <canvas ref={canvasRef} aria-label="3D 动画导演舞台" />
    </div>
  )
})

export default DirectorViewport
