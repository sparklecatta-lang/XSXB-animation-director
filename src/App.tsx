import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import DirectorViewport, { type DirectorViewportHandle } from './DirectorViewport'
import RigCalibrationPanel from './RigCalibrationPanel'
import { exportRigCalibrations } from './rigCalibration'
import { getClipSourceDuration, getClipSourceOffset, reorderTimelineClips, retimeTimelineClips, rippleTrimTimelineClips, type TrimEdge } from './timelineTrim'
import { VIDEO_ASPECTS, VIDEO_RESOLUTIONS } from './types'
import type {
  BodyType,
  CameraPreset,
  LibraryClipInfo,
  MotionCategory,
  MotionDefinition,
  TimelineClip,
  VideoAspect,
  WeaponSelection,
  WeaponType,
} from './types'

const fps = 30
const SPRITE_EXPORT_FPS_OPTIONS = [6, 8, 10, 12, 15] as const
const ORIGINAL_EXPORT_SCALE_OPTIONS = [100, 50, 25] as const
const categoryStyle: Record<MotionCategory, string> = {
  基础: '#7b8790',
  移动: '#26798d',
  战斗: '#d13d42',
  表演: '#986a42',
}

function getWeaponForMotion(name: string): WeaponType {
  if (/^Pistol_/i.test(name)) return 'pistol'
  if (/Sword|1H|2H|1Hand|2Hand/i.test(name)) return 'sword'
  if (/^(?:Idle_)?Shield(?:_|$)/i.test(name)) return 'shield'
  if (/^Chop_Tree$/i.test(name)) return 'axe'
  return 'none'
}

function describeLibraryClip(clip: LibraryClipInfo): MotionDefinition {
  const name = clip.displayName ?? clip.clipName
  const detectionName = `${clip.clipName} ${name}`
  const gun = /Pistol|Rifle|Gun/i.test(detectionName)
  const sword = /Sword|1H|2H|1Hand|2Hand/i.test(detectionName)
  const packWeapon = getWeaponForMotion(detectionName)
  const missingProp = /Shield|Torch|Lantern|Chop_Tree|Farm_|Walk_Carry|Driving|Bow|Polearm|WeaponHold/i.test(detectionName)
  const melee = sword || /Melee|Chop|Shield|Punch|Slash|Battle|Defensive|Deffensive/i.test(detectionName)
  const armed = Boolean(clip.builtInProp) || packWeapon !== 'none' || gun || sword || missingProp
  const combat = gun || sword || /Melee|Shield|Punch|Hit|Spell|Attack|Combat|Slash|Battle|Defensive|Deffensive/i.test(detectionName)
  const movement = /Walk|Jog|Run|Sprint|Jump|Roll|Swim|Slide|Climb|Dash|移动|短步|走路|跑步/i.test(detectionName)
  const performance = /Dance|Talking|Yes|Consume|Interact|Farm|Driving|PickUp|Throw|Chest/i.test(detectionName)
  const category: MotionCategory = combat ? '战斗' : movement ? '移动' : performance ? '表演' : '基础'
  const tags = new Set<string>()
  tags.add(combat ? '战斗' : '非战斗')
  tags.add(armed ? '有武器' : '无武器')
  if (gun) tags.add('枪械')
  if (melee) tags.add('近战')
  if (movement) tags.add('移动')
  if (performance) tags.add('表演')
  if (/Idle|待机/i.test(detectionName)) tags.add('待机')
  if (/Aim/i.test(detectionName)) tags.add('瞄准')
  if (/Attack|Sword|Punch|Chop/i.test(detectionName)) tags.add('攻击')
  if (/Hit/i.test(detectionName)) tags.add('受击')
  const suggestedWeapon: WeaponType = packWeapon !== 'none' ? packWeapon : gun ? 'rifle' : 'none'
  return {
    id: `library:${clip.actorSource}:${clip.clipName}`,
    clipName: clip.clipName,
    name: name.replaceAll('_', ' '),
    category,
    duration: clip.duration,
    color: categoryStyle[category],
    tags: [...tags],
    series: clip.series,
    author: clip.author,
    weaponSource: clip.builtInProp ? 'embedded' : packWeapon !== 'none' || armed ? 'slot' : 'none',
    suggestedWeapon,
    actorSource: clip.actorSource,
    actorMode: clip.actorMode,
    sourcePath: clip.sourcePath,
    boneMatch: clip.boneMatch,
    builtInProp: clip.builtInProp,
  }
}

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const rest = seconds - minutes * 60
  return `${String(minutes).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}`
}

function weaponSourceLabel(motion: MotionDefinition | TimelineClip) {
  const labels: Record<WeaponType, string> = {
    none: '无', sword: '单手剑', pistol: '手枪', shield: '盾牌', axe: '斧头', rifle: '步枪', staff: '长柄武器',
  }
  if (motion.weaponSource === 'embedded') return '动作内嵌武器'
  if (motion.weaponSource === 'library') return `按动作自动挂载 · ${labels[motion.suggestedWeapon]}`
  if (motion.weaponSource === 'slot' && motion.suggestedWeapon === 'none') return '原包无道具 · 需要自定义槽位'
  if (motion.weaponSource === 'slot') return `原包无道具 · 建议导入${labels[motion.suggestedWeapon]}`
  return '空手动作'
}

interface TrimDrag {
  clips: TimelineClip[]
  clip: TimelineClip
  edge: TrimEdge
  pointerId: number
  originX: number
  pixelsPerSecond: number
  timelineDuration: number
}

export default function App() {
  const [categoryFilter, setCategoryFilter] = useState('全部')
  const [seriesFilter, setSeriesFilter] = useState('全部系列')
  const [tagFilters, setTagFilters] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [availableMotions, setAvailableMotions] = useState<MotionDefinition[]>([])
  const [bodyType, setBodyType] = useState<BodyType>('male')
  const [weapon, setWeapon] = useState<WeaponSelection>('auto')
  const [customWeaponName, setCustomWeaponName] = useState('')
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('wide')
  const [cameraLocked, setCameraLocked] = useState(false)
  const [actorAngle, setActorAngle] = useState(0)
  const [modelColor, setModelColor] = useState('#ffffff')
  const [background, setBackground] = useState('#202326')
  const [floorColor, setFloorColor] = useState('#242a30')
  const [mergeFloorBackground, setMergeFloorBackground] = useState(false)
  const [pixelSize, setPixelSize] = useState(1)
  const [toonStrength, setToonStrength] = useState(0)
  const [eightDirectionOverhead, setEightDirectionOverhead] = useState(30)
  const [eightDirectionPreviewActive, setEightDirectionPreviewActive] = useState(false)
  const [videoAspect, setVideoAspect] = useState<VideoAspect>('widescreen')
  const [clips, setClips] = useState<TimelineClip[]>([])
  const [copiedClip, setCopiedClip] = useState<TimelineClip | null>(null)
  const [draggedMotionId, setDraggedMotionId] = useState('')
  const [draggedClipId, setDraggedClipId] = useState('')
  const [dropIndex, setDropIndex] = useState<number | null>(null)
  const [trimDrag, setTrimDrag] = useState<TrimDrag | null>(null)
  const [selectedClipId, setSelectedClipId] = useState<string>('')
  const [previewMotionId, setPreviewMotionId] = useState(() => new URLSearchParams(window.location.search).get('preview') ?? '')
  const [previewTime, setPreviewTime] = useState(0)
  const [previewPlaybackRate, setPreviewPlaybackRate] = useState(1)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [exportProgress, setExportProgress] = useState<number | null>(null)
  const [exportTask, setExportTask] = useState<'video' | 'eight-direction' | null>(null)
  const [eightDirectionPickerOpen, setEightDirectionPickerOpen] = useState(false)
  const [eightDirectionSelection, setEightDirectionSelection] = useState<string[]>([])
  const [eightDirectionSearch, setEightDirectionSearch] = useState('')
  const [spriteExportFps, setSpriteExportFps] = useState(12)
  const [originalExportScale, setOriginalExportScale] = useState(100)
  const [calibrationTarget, setCalibrationTarget] = useState<{ actorSource: string, title: string } | null>(null)
  const [notice, setNotice] = useState('动作素材不随代码发布。请让你的 Agent 下载并载入本地素材包。')
  const viewportRef = useRef<DirectorViewportHandle>(null)
  const weaponInputRef = useRef<HTMLInputElement>(null)
  const suppressMotionClick = useRef(false)
  const suppressClipClick = useRef(false)
  const clipDragRef = useRef<{
    clipId: string
    pointerId: number
    originX: number
    dropIndex: number
    dragging: boolean
  } | null>(null)
  const startedAt = useRef(0)
  const startedFrom = useRef(0)
  const previewStartedAt = useRef(0)
  const previewStartedFrom = useRef(0)

  const duration = useMemo(() => Math.max(8, ...clips.map((clip) => clip.start + clip.duration)), [clips])
  const exportResolution = VIDEO_RESOLUTIONS[videoAspect]
  const selectedClip = clips.find((clip) => clip.id === selectedClipId)
  const previewMotion = availableMotions.find((motion) => motion.id === previewMotionId)
  const eightDirectionAction = previewMotion ?? selectedClip
  const eightDirectionActorSource = eightDirectionAction?.actorSource ?? 'cc0'
  const eightDirectionCandidates = useMemo(
    () => availableMotions.filter((motion) => (motion.actorSource ?? 'cc0') === eightDirectionActorSource),
    [availableMotions, eightDirectionActorSource],
  )
  const selectedEightDirectionMotions = eightDirectionCandidates.filter((motion) => eightDirectionSelection.includes(motion.id))
  const visibleEightDirectionCandidates = eightDirectionCandidates.filter((motion) => {
    const term = eightDirectionSearch.trim().toLowerCase()
    return !term || `${motion.name} ${motion.clipName} ${motion.tags.join(' ')}`.toLowerCase().includes(term)
  })
  const selectedEightDirectionFrameCount = selectedEightDirectionMotions.reduce(
    (total, motion) => total + Math.max(1, Math.ceil(motion.duration * spriteExportFps)) * 8,
    0,
  )
  const draggedMotion = availableMotions.find((motion) => motion.id === draggedMotionId)
  const displayClips = draggedClipId && dropIndex !== null
    ? reorderTimelineClips(clips, draggedClipId, dropIndex)
    : clips
  const displayClipById = new Map(displayClips.map((clip) => [clip.id, clip]))
  const actionEnd = clips.length ? Math.max(...clips.map((clip) => clip.start + clip.duration)) : 0
  const dropStart = dropIndex === null ? actionEnd : clips[dropIndex]?.start ?? actionEnd
  const timelineDuration = trimDrag?.timelineDuration ?? (draggedMotion && dropIndex !== null
    ? Math.max(8, actionEnd + draggedMotion.duration)
    : duration)
  const series = useMemo(() => ['全部系列', ...new Set(availableMotions.map((motion) => motion.series))], [availableMotions])
  const popularTags = ['战斗', '非战斗', '有武器', '无武器', '近战', '枪械', '移动', '表演']
  const visibleMotions = useMemo(() => availableMotions.filter((motion) => {
    const term = search.trim().toLowerCase()
    return (categoryFilter === '全部' || motion.category === categoryFilter)
      && (seriesFilter === '全部系列' || motion.series === seriesFilter)
      && tagFilters.every((tag) => motion.tags.includes(tag))
      && (!term || `${motion.name} ${motion.clipName} ${motion.author} ${motion.series} ${motion.tags.join(' ')}`.toLowerCase().includes(term))
  }), [availableMotions, categoryFilter, search, seriesFilter, tagFilters])
  const groupedMotions = useMemo(() => {
    const authors = new Map<string, Map<string, MotionDefinition[]>>()
    for (const motion of visibleMotions) {
      const packs = authors.get(motion.author) ?? new Map<string, MotionDefinition[]>()
      const motions = packs.get(motion.series) ?? []
      motions.push(motion)
      packs.set(motion.series, motions)
      authors.set(motion.author, packs)
    }
    return [...authors].map(([author, packs]) => ({ author, packs: [...packs] }))
  }, [visibleMotions])

  useEffect(() => {
    if (!playing) return
    startedAt.current = performance.now()
    startedFrom.current = time
    let frame = 0
    const tick = (now: number) => {
      const next = startedFrom.current + (now - startedAt.current) / 1000 * previewPlaybackRate
      if (next >= duration) {
        setTime(duration)
        setPlaying(false)
        return
      }
      setTime(next)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, duration, previewPlaybackRate])

  useEffect(() => {
    if (!previewMotion) return
    previewStartedAt.current = performance.now()
    previewStartedFrom.current = previewTime
    let frame = 0
    const tick = (now: number) => {
      setPreviewTime((
        previewStartedFrom.current
        + (now - previewStartedAt.current) / 1000 * previewPlaybackRate
      ) % Math.max(.01, previewMotion.duration))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [previewMotionId, previewMotion?.duration, previewPlaybackRate])

  useEffect(() => {
    if (!trimDrag) return

    const handlePointerMove = (event: PointerEvent) => {
      if (event.pointerId !== trimDrag.pointerId) return
      event.preventDefault()
      const rawDelta = (event.clientX - trimDrag.originX) / trimDrag.pixelsPerSecond
      const snappedDelta = Math.round(rawDelta * fps) / fps
      const trimmedClips = rippleTrimTimelineClips(
        trimDrag.clips,
        trimDrag.clip.id,
        trimDrag.edge,
        snappedDelta,
      )
      const trimmed = trimmedClips.find((clip) => clip.id === trimDrag.clip.id) ?? trimDrag.clip
      setClips(trimmedClips)
      setTime(trimDrag.edge === 'start'
        ? trimmed.start
        : Math.max(trimmed.start, trimmed.start + trimmed.duration - 1 / fps))
    }

    const finishTrim = (event: PointerEvent) => {
      if (event.pointerId !== trimDrag.pointerId) return
      setTrimDrag(null)
      setNotice('片段已非破坏性裁剪；被隐藏的素材仍保留，可向外拖回恢复。')
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: false })
    window.addEventListener('pointerup', finishTrim)
    window.addEventListener('pointercancel', finishTrim)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', finishTrim)
      window.removeEventListener('pointercancel', finishTrim)
    }
  }, [trimDrag])

  useEffect(() => {
    const handleTimelineKeys = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.matches('input, select, textarea, [contenteditable="true"]')) return
      const key = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && key === 'c' && selectedClip) {
        event.preventDefault()
        copySelectedClip()
      } else if ((event.ctrlKey || event.metaKey) && key === 'v' && copiedClip) {
        event.preventDefault()
        pasteCopiedClip()
      } else if (event.key === 'Delete' && selectedClipId) removeSelectedClip()
    }
    window.addEventListener('keydown', handleTimelineKeys)
    return () => window.removeEventListener('keydown', handleTimelineKeys)
  }, [selectedClipId, selectedClip, copiedClip, clips])

  function toggleTag(tag: string) {
    setTagFilters((current) => current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag])
  }

  function previewLibraryMotion(motionId: string) {
    const motion = availableMotions.find((item) => item.id === motionId)
    if (!motion) return
    setPlaying(false)
    setPreviewMotionId(motionId)
    setPreviewTime(0)
    setNotice(`正在预览“${motion.name}”；拖到下方动作轨才会添加。`)
  }

  function insertMotionAt(motionId: string, index: number) {
    const motion = availableMotions.find((item) => item.id === motionId)
    if (!motion) return
    const safeIndex = Math.min(Math.max(0, index), clips.length)
    const insertStart = clips[safeIndex]?.start ?? actionEnd
    const clip: TimelineClip = {
      ...motion,
      id: crypto.randomUUID(),
      motionId: motion.id,
      start: insertStart,
      speed: 1,
      sourceOffset: 0,
      sourceDuration: motion.duration,
    }
    setClips((current) => {
      const next = current.map((item, itemIndex) => itemIndex >= safeIndex
        ? { ...item, start: item.start + clip.duration }
        : item)
      next.splice(safeIndex, 0, clip)
      return next
    })
    setSelectedClipId(clip.id)
    setPreviewMotionId('')
    setTime(insertStart)
    setNotice(`已在第 ${Math.min(index, clips.length) + 1} 段插入“${motion.name}”；${weaponSourceLabel(motion)}。`)
  }

  function copySelectedClip() {
    if (!selectedClip) return
    setCopiedClip({ ...selectedClip, tags: [...selectedClip.tags] })
    setNotice(`已复制“${selectedClip.name}”，按 Ctrl+V 粘贴到当前片段之后。`)
  }

  function pasteCopiedClip() {
    if (!copiedClip) return
    const selectedIndex = clips.findIndex((clip) => clip.id === selectedClipId)
    const insertIndex = selectedIndex >= 0 ? selectedIndex + 1 : clips.length
    const insertStart = clips[insertIndex]?.start ?? actionEnd
    const pasted: TimelineClip = { ...copiedClip, tags: [...copiedClip.tags], id: crypto.randomUUID(), start: insertStart }
    setClips((current) => {
      const next = current.map((clip, clipIndex) => clipIndex >= insertIndex
        ? { ...clip, start: clip.start + pasted.duration }
        : clip)
      next.splice(Math.min(insertIndex, next.length), 0, pasted)
      return next
    })
    setSelectedClipId(pasted.id)
    setPreviewMotionId('')
    setTime(insertStart)
    setNotice(`已粘贴“${pasted.name}”。`)
  }

  function loadFullLibrary(library: LibraryClipInfo[]) {
    const motions = library.map(describeLibraryClip)
    setAvailableMotions(motions)
    setNotice(motions.length > 0
      ? `本地动作库已就绪：载入 ${motions.length} 段动作。`
      : '尚未载入动作。把下载位置告诉你的 Agent，由 Agent 转换、登记并验证素材。')
  }

  function removeSelectedClip() {
    if (!selectedClip) return
    const selectedIndex = clips.findIndex((clip) => clip.id === selectedClip.id)
    const remaining = clips
      .filter((clip) => clip.id !== selectedClip.id)
      .map((clip, index) => index >= selectedIndex ? { ...clip, start: Math.max(0, clip.start - selectedClip.duration) } : clip)
    setClips(remaining)
    setSelectedClipId(remaining[0]?.id ?? '')
    setTime(0)
    setNotice('已删除动作并自动收紧动作轨。')
  }

  function setSelectedClipSpeed(nextSpeed: number) {
    if (!selectedClip) return
    const speed = Math.min(2, Math.max(.25, nextSpeed))
    setClips((current) => retimeTimelineClips(current, selectedClip.id, speed))
    setNotice(`“${selectedClip.name}”已调整为 ${speed.toFixed(2)}×。`)
  }

  function openRigCalibration(motion: MotionDefinition | TimelineClip) {
    setPlaying(false)
    setCalibrationTarget({
      actorSource: motion.actorSource ?? 'cc0',
      title: motion.series,
    })
  }

  function beginTrim(event: ReactPointerEvent<HTMLSpanElement>, clip: TimelineClip, edge: TrimEdge) {
    const track = event.currentTarget.closest('.clip-track')
    if (!(track instanceof HTMLElement)) return
    event.preventDefault()
    event.stopPropagation()
    setPlaying(false)
    setPreviewMotionId('')
    setSelectedClipId(clip.id)
    const bounds = track.getBoundingClientRect()
    setTrimDrag({
      clips,
      clip,
      edge,
      pointerId: event.pointerId,
      originX: event.clientX,
      pixelsPerSecond: Math.max(1, bounds.width / timelineDuration),
      timelineDuration,
    })
    setTime(edge === 'start' ? clip.start : Math.max(clip.start, clip.start + clip.duration - 1 / fps))
  }

  function beginClipReorder(event: ReactPointerEvent<HTMLButtonElement>, clip: TimelineClip, index: number) {
    if (event.button !== 0 || event.target instanceof Element && event.target.closest('.trim-handle')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    clipDragRef.current = {
      clipId: clip.id,
      pointerId: event.pointerId,
      originX: event.clientX,
      dropIndex: index,
      dragging: false,
    }
  }

  function moveClipReorder(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = clipDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (!drag.dragging && Math.abs(event.clientX - drag.originX) < 5) return

    if (!drag.dragging) {
      drag.dragging = true
      setPlaying(false)
      setPreviewMotionId('')
      setDraggedMotionId('')
      setDraggedClipId(drag.clipId)
      setSelectedClipId(drag.clipId)
      const clip = clips.find((item) => item.id === drag.clipId)
      setNotice(`正在移动“${clip?.name ?? '动作片段'}”；经过其他片段时，它们会自动让开。`)
    }

    const track = event.currentTarget.closest('.clip-track')
    if (!(track instanceof HTMLElement)) return
    const candidates = [...track.querySelectorAll<HTMLElement>('.timeline-clip')]
      .filter((element) => element.dataset.clipId !== drag.clipId)
      .sort((left, right) => left.getBoundingClientRect().left - right.getBoundingClientRect().left)
    const index = candidates.findIndex((element) => {
      const bounds = element.getBoundingClientRect()
      return event.clientX < bounds.left + bounds.width / 2
    })
    drag.dropIndex = index < 0 ? candidates.length : index
    setDropIndex(drag.dropIndex)
    event.preventDefault()
  }

  function finishClipReorder(event: ReactPointerEvent<HTMLButtonElement>, cancelled = false) {
    const drag = clipDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    clipDragRef.current = null
    if (!drag.dragging) return

    event.preventDefault()
    event.stopPropagation()
    if (!cancelled) {
      const reordered = reorderTimelineClips(clips, drag.clipId, drag.dropIndex)
      const moved = reordered.find((clip) => clip.id === drag.clipId)
      setClips(reordered)
      setSelectedClipId(drag.clipId)
      setPreviewMotionId('')
      if (moved) setTime(moved.start)
      setNotice(`已把“${moved?.name ?? '动作片段'}”移到第 ${reordered.findIndex((clip) => clip.id === drag.clipId) + 1} 段。`)
    }
    setDraggedClipId('')
    setDropIndex(null)
    suppressClipClick.current = true
    window.setTimeout(() => { suppressClipClick.current = false }, 0)
  }

  async function importCustomWeapon(file?: File) {
    if (!file) return
    const url = URL.createObjectURL(file)
    try {
      await viewportRef.current?.loadCustomWeapon(url)
      setCustomWeaponName(file.name)
      setWeapon('custom')
      setNotice(`已把 ${file.name} 装入右手武器槽。`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '自定义武器读取失败')
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  function saveProject() {
    const data = JSON.stringify({
      version: 9, bodyType, weapon, customWeaponName, cameraPreset, cameraLocked, actorAngle,
      modelColor, background, floorColor, mergeFloorBackground, pixelSize, toonStrength, eightDirectionOverhead, videoAspect, clips,
      rigCalibrations: exportRigCalibrations(),
    }, null, 2)
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'animation-director-project.json'
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setNotice('项目参数已保存。')
  }

  async function exportVideo() {
    if (!viewportRef.current || exportProgress !== null || clips.length === 0) return
    setPlaying(false)
    setPreviewMotionId('')
    setExportProgress(0)
    setExportTask('video')
    setNotice(`正在一次录制全部 ${clips.length} 段动作。`)
    try {
      await viewportRef.current.exportMp4(duration, fps, setExportProgress)
      setNotice('整段 MP4 已导出。')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '视频导出失败')
    } finally {
      setExportProgress(null)
      setExportTask(null)
    }
  }

  function openEightDirectionPicker() {
    if (!eightDirectionAction || exportProgress !== null) return
    const currentMotionId = previewMotion?.id ?? selectedClip?.motionId
    const defaultMotion = eightDirectionCandidates.find((motion) => motion.id === currentMotionId)
      ?? eightDirectionCandidates[0]
    setEightDirectionSelection(defaultMotion ? [defaultMotion.id] : [])
    setEightDirectionSearch('')
    setEightDirectionPickerOpen(true)
  }

  async function exportEightDirectionFrames(motions: MotionDefinition[]) {
    if (!viewportRef.current || motions.length === 0 || exportProgress !== null) return
    setEightDirectionPickerOpen(false)
    setPlaying(false)
    setExportProgress(0)
    setExportTask('eight-direction')
    const frameCount = motions.reduce(
      (total, motion) => total + Math.max(1, Math.ceil(motion.duration * spriteExportFps)) * 8,
      0,
    )
    setNotice(`正在扫描 ${motions.length} 个动作的 ${frameCount} 帧，计算统一透明画布。`)
    try {
      await viewportRef.current.exportEightDirectionPngs(
        motions,
        spriteExportFps,
        eightDirectionOverhead,
        originalExportScale,
        setExportProgress,
      )
      setNotice(`${motions.length} 个动作的透明八向序列帧与游戏导入 JSON 已导出。`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '八向序列帧导出失败')
    } finally {
      setExportProgress(null)
      setExportTask(null)
    }
  }

  function resetEightDirectionExportView() {
    setEightDirectionPreviewActive(true)
    viewportRef.current?.resetEightDirectionExportView(eightDirectionOverhead)
    setNotice(`已恢复八方向导出的标准视距，并应用 ${eightDirectionOverhead}° 俯视角。`)
  }

  function exportCurrentFrame() {
    if (!viewportRef.current) return
    setPlaying(false)
    const frameNumber = Math.round((previewMotion ? previewTime : time) * fps)
    try {
      viewportRef.current.exportPng(frameNumber)
      setNotice(`已导出第 ${frameNumber} 帧 PNG。`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '静态帧导出失败')
    }
  }

  return (<>
    <main className="director-shell">
      <header className="topbar">
        <div className="brand-block">
          <span className="brand-mark" aria-hidden="true" />
          <div><strong>ANIMATION DIRECTOR</strong><small>MULTI-PACK MOTION LAB</small></div>
        </div>
        <div className="transport" aria-label="播放控制">
          <button className="icon-button" onClick={() => { setPreviewMotionId(''); setPlaying(false); setTime(0) }} aria-label="回到开头">↤</button>
          <button className="play-button" onClick={() => { setPreviewMotionId(''); if (time >= duration) setTime(0); setPlaying((value) => !value) }}>
            <span>{playing ? 'Ⅱ' : '▶'}</span>{playing ? '暂停' : '播放'}
          </button>
          <span className="timecode">{formatTime(time)} <i>/ {formatTime(duration)}</i></span>
        </div>
        <div className="aspect-control" aria-label="画布比例">
          <span>画布</span>
          <div>
            {VIDEO_ASPECTS.map((aspect) => (
              <button key={aspect.id} className={videoAspect === aspect.id ? 'active' : ''} onClick={() => setVideoAspect(aspect.id)}>
                {aspect.label}
              </button>
            ))}
          </div>
          <small>{exportResolution.width}×{exportResolution.height}</small>
        </div>
        <div className="top-actions">
          <button onClick={saveProject}>保存项目</button>
          <button className="frame-export-button" onClick={exportCurrentFrame}>导出当前帧</button>
          <button className="export-button" onClick={exportVideo} disabled={exportProgress !== null || clips.length === 0}>
            {exportTask === 'video' && exportProgress !== null ? `录制 ${Math.round(exportProgress * 100)}%` : '导出整段视频'}
          </button>
        </div>
      </header>

      <aside className="motion-rack panel">
        <div className="panel-heading">
          <div><small>MOTION RACK</small><h2>动作库</h2></div><span>{availableMotions.length}</span>
        </div>
        <div className="library-controls">
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索动作 / 作者 / 标签" />
          <div className="library-filter">
            {['全部', '基础', '移动', '战斗', '表演'].map((category) => <button key={category} className={categoryFilter === category ? 'active' : ''} onClick={() => setCategoryFilter(category)}>{category}</button>)}
          </div>
          <select value={seriesFilter} onChange={(event) => setSeriesFilter(event.target.value)} aria-label="动作系列">
            {series.map((item) => <option key={item}>{item}</option>)}
          </select>
          <div className="tag-filter">
            {popularTags.map((tag) => <button key={tag} className={tagFilters.includes(tag) ? 'active' : ''} onClick={() => toggleTag(tag)}>#{tag}</button>)}
          </div>
        </div>
        <div className="motion-count">找到 {visibleMotions.length} 个动作 · 单击预览 / 拖入添加</div>
        <div className="motion-list">
          {availableMotions.length === 0 && <section className="empty-library" aria-label="尚未载入动作素材">
            <strong>动作库是空的</strong>
            <p>本仓库不附带 GLB、FBX 或动作库。</p>
            <ol>
              <li>下载你有权使用的免费动作包</li>
              <li>把下载文件或 Unity 工程位置告诉 Agent</li>
              <li>让 Agent 转换、登记并在此处验证</li>
            </ol>
            <code>“请把 &lt;素材路径&gt; 载入 XSXB Animation Director。”</code>
          </section>}
          {groupedMotions.map(({ author, packs }) => <section className="motion-author-group" key={author}>
            <h3>{author}</h3>
            {packs.map(([pack, motions]) => <div className="motion-pack-group" key={`${author}:${pack}`}>
              <h4><span>{pack}</span><b>{motions.length}</b><button className="pack-rig-button" onClick={() => openRigCalibration(motions[0])}>骨架/蒙皮</button></h4>
              {motions.map((motion) => (
              <button key={motion.id} draggable data-motion-id={motion.id} className={`motion-card ${draggedMotionId === motion.id ? 'dragging' : ''} ${previewMotionId === motion.id ? 'previewing' : ''}`}
              onClick={() => { if (!suppressMotionClick.current) previewLibraryMotion(motion.id) }}
              onDragStart={(event) => {
                suppressMotionClick.current = true
                event.dataTransfer.effectAllowed = 'copy'
                event.dataTransfer.setData('text/plain', motion.id)
                setDraggedMotionId(motion.id)
                setNotice(`把“${motion.name}”拖到动作轨，片段会自动让出位置。`)
              }}
              onDragEnd={() => {
                setDraggedMotionId('')
                setDropIndex(null)
                window.setTimeout(() => { suppressMotionClick.current = false }, 0)
              }}>
              <span className="motion-swatch" style={{ background: motion.color }} />
              <span className="motion-copy">
                <strong>{motion.name}</strong>
                <small>{motion.duration.toFixed(2)}s · {motion.actorMode === 'shared-rig' || !motion.actorMode ? '共享角色' : '原包角色'}</small>
                <em>{motion.sourcePath ? motion.sourcePath.split('/').slice(-2).join('/') : motion.series}</em>
                <span className="mini-tags">{motion.tags.slice(0, 3).map((tag) => <i key={tag}>#{tag}</i>)}</span>
              </span>
              <b aria-label="预览">▶</b>
            </button>
              ))}
            </div>)}
          </section>)}
        </div>
      </aside>

      <section className="stage panel">
        <div className="stage-meta"><span><i className={previewMotion ? 'preview-dot' : 'live-dot'} /> {previewMotion ? `PREVIEW · ${previewMotion.name}` : 'LIVE STAGE'}</span><span>{cameraLocked ? 'CAMERA LOCKED' : 'CAMERA FREE'}</span></div>
        <label className="stage-speed-control">
          <span>取景框预览速度</span>
          <output>{previewPlaybackRate.toFixed(2)}×</output>
          <input
            aria-label="取景框预览速度"
            type="range"
            min="0.25"
            max="2"
            step="0.05"
            value={previewPlaybackRate}
            onChange={(event) => setPreviewPlaybackRate(Number(event.target.value))}
          />
          <small>仅影响预览，不参与导出</small>
          <button type="button" onClick={() => setPreviewPlaybackRate(1)}>重置 1×</button>
        </label>
        <DirectorViewport ref={viewportRef} bodyType={bodyType} weapon={weapon} cameraPreset={cameraPreset} cameraLocked={cameraLocked}
          actorAngle={actorAngle} modelColor={modelColor} background={background} floorColor={floorColor} mergeFloorBackground={mergeFloorBackground}
          pixelSize={pixelSize} toonStrength={toonStrength} eightDirectionOverhead={eightDirectionOverhead} eightDirectionPreviewActive={eightDirectionPreviewActive}
          videoAspect={videoAspect} time={time} clips={clips}
          previewMotion={previewMotion} previewTime={previewTime} onLibraryLoaded={loadFullLibrary} />
        <div className="stage-crosshair" aria-hidden="true"><span /><span /></div>
        <div className="stage-note">{notice}</div>
      </section>

      <aside className="inspector panel">
        <div className="panel-heading"><div><small>SHOT SETUP</small><h2>导演参数</h2></div><span>A</span></div>
        <section className="control-section">
          <h3>01 / 角色</h3>
          <div className="segmented">
            <button className={bodyType === 'male' ? 'active' : ''} onClick={() => setBodyType('male')}>男性</button>
            <button className={bodyType === 'female' ? 'active' : ''} onClick={() => setBodyType('female')}>女性</button>
          </div>
          <label className="color-row">整体乘色 <input type="color" value={modelColor} onChange={(event) => setModelColor(event.target.value)} /><code>{modelColor}</code></label>
          <p>下载包动作会自动切换到该发布包自己的角色和骨架；白色表示保留原材质，其他颜色会在原材质上整体乘色。</p>
          <label>人物角度 <output>{actorAngle}°</output><input type="range" min="-180" max="180" step="1" value={actorAngle} onChange={(event) => setActorAngle(Number(event.target.value))} /></label>
        </section>

        <section className="control-section">
          <h3>02 / 武器槽</h3>
          <label>挂载方式
            <select value={weapon} onChange={(event) => setWeapon(event.target.value as WeaponSelection)}>
              <option value="auto">按动作自动挂载（推荐）</option>
              <option value="none">不显示武器</option>
              {customWeaponName && <option value="custom">自定义 · {customWeaponName}</option>}
            </select>
          </label>
          <button className="utility-button" onClick={() => weaponInputRef.current?.click()}>导入自己的武器 GLB</button>
          <input ref={weaponInputRef} className="hidden-input" type="file" accept=".glb,model/gltf-binary" onChange={(event) => { void importCustomWeapon(event.target.files?.[0]); event.currentTarget.value = '' }} />
          <p>角色模型内已有的道具会随原包保留；额外道具只有在挂点和朝向校准后才会显示。也可以导入自己的 GLB 到武器槽。</p>
        </section>

        <section className="control-section">
          <h3>03 / 镜头</h3>
          <div className="camera-grid">
            {([['wide', '全景'], ['portrait', '正面'], ['low', '低机位'], ['profile', '侧面']] as const).map(([value, label]) => <button key={value} className={cameraPreset === value && !eightDirectionPreviewActive ? 'active' : ''} onClick={() => {
              setEightDirectionPreviewActive(false)
              setCameraPreset(value)
            }}>{label}</button>)}
          </div>
          <button className={`camera-lock ${cameraLocked ? 'active' : ''}`} onClick={() => setCameraLocked((value) => !value)}>{cameraLocked ? '✓ 镜头已固定 · 点击解除' : '固定当前镜头'}</button>
          <label className="color-row">背景颜色 <input type="color" value={background} onChange={(event) => setBackground(event.target.value)} /><code>{background}</code></label>
          <label className="color-row">地板颜色 <input type="color" value={floorColor} disabled={mergeFloorBackground} onChange={(event) => setFloorColor(event.target.value)} /><code>{floorColor}</code></label>
          <label className="merge-toggle"><input type="checkbox" checked={mergeFloorBackground} onChange={(event) => {
            setMergeFloorBackground(event.target.checked)
            setNotice(event.target.checked ? '已进入无空间背景模式，适合作为 2D 动作参考。' : '已恢复独立地板与空间网格。')
          }} /><span><strong>合并地板和背景</strong><small>隐藏地平线、网格与落地阴影</small></span></label>
        </section>

        <section className="control-section export-sequence-controls">
          <h3>04 / 像素化与八向序列</h3>
          <label>像素化强度 <output>{pixelSize === 1 ? '关闭' : `${pixelSize}px`}</output>
            <input type="range" min="1" max="24" step="1" value={pixelSize} onChange={(event) => setPixelSize(Number(event.target.value))} />
          </label>
          <label>导出俯视角 <output>{eightDirectionOverhead}°</output>
            <input type="range" min="0" max="60" step="1" value={eightDirectionOverhead} onChange={(event) => {
              setEightDirectionPreviewActive(true)
              setEightDirectionOverhead(Number(event.target.value))
            }} />
          </label>
          <button className="reset-export-view" onClick={resetEightDirectionExportView}>
            重置为导出标准视距
          </button>
          <label className="toon-filter-control">三渲二滤镜 <output>{toonStrength === 0 ? '关闭' : `${toonStrength}%`}</output>
            <input type="range" min="0" max="100" step="1" value={toonStrength} onChange={(event) => setToonStrength(Number(event.target.value))} />
            <small>增强色块分层、明暗硬边与轮廓感，同时作用于预览和导出。</small>
          </label>
          <button className="eight-direction-export" onClick={openEightDirectionPicker} disabled={!eightDirectionAction || exportProgress !== null}>
            {exportTask === 'eight-direction' && exportProgress !== null
              ? `打包 ${Math.round(exportProgress * 100)}%`
              : '选择动作并导出八向 ZIP'}
          </button>
          <p>{eightDirectionAction
            ? `当前角色：${eightDirectionAction.series} · 可选 ${eightDirectionCandidates.length} 个动作 · 透明 PNG`
            : availableMotions.length === 0 ? '载入素材后可一键导出透明八方向序列。' : '先预览动作或在时间轴选择一个动作。'}</p>
        </section>

        <div className="clip-inspector">
          <small>SELECTED ACTION</small>
          {selectedClip ? <>
            <strong>{selectedClip.name}</strong>
            <p className="source-line">作者：{selectedClip.author} · 系列：{selectedClip.series}</p>
            <div className="inspector-tags">{selectedClip.tags.map((tag) => <i key={tag}>#{tag}</i>)}</div>
            <p className="clip-speed-summary">当前片段速度：<b>{selectedClip.speed.toFixed(2)}×</b> · 当前时长 {selectedClip.duration.toFixed(2)}s</p>
            <dl>
              <div><dt>角色骨架</dt><dd>{selectedClip.actorMode === 'shared-rig' || !selectedClip.actorMode ? '共享角色' : '原包角色'}</dd></div>
              <div><dt>武器</dt><dd>{weaponSourceLabel(selectedClip)}</dd></div>
              {selectedClip.boneMatch && <div><dt>骨骼匹配</dt><dd>{selectedClip.boneMatch}</dd></div>}
              {selectedClip.sourcePath && <div><dt>来源证据</dt><dd title={selectedClip.sourcePath}>{selectedClip.sourcePath.split('/').slice(-2).join('/')}</dd></div>}
              <div><dt>时间轴入点</dt><dd>{selectedClip.start.toFixed(2)}s</dd></div>
              <div><dt>可见时长</dt><dd>{selectedClip.duration.toFixed(2)}s</dd></div>
              <div>
                <dt>素材范围</dt>
                <dd>{getClipSourceOffset(selectedClip).toFixed(2)}–{(getClipSourceOffset(selectedClip) + selectedClip.duration * selectedClip.speed).toFixed(2)}s / {getClipSourceDuration(selectedClip).toFixed(2)}s</dd>
              </div>
            </dl>
            <div className="copy-actions"><button onClick={copySelectedClip}>复制 · Ctrl+C</button><button onClick={pasteCopiedClip} disabled={!copiedClip}>粘贴到后面 · Ctrl+V</button></div>
            <button className="rig-editor-button" onClick={() => openRigCalibration(selectedClip)}>模型骨架与蒙皮调整</button>
            <button className="danger-button" onClick={removeSelectedClip}>删除这个动作（Delete）</button>
          </> : <p>{availableMotions.length === 0 ? '等待 Agent 载入本地素材。' : '点击时间轴上的动作查看信息。'}</p>}
        </div>
      </aside>

      <section className="timeline panel">
        <div className="timeline-tools">
          <div><small>MASTER TIMELINE</small><strong>{clips.length} 个动作片段</strong></div>
          <span>{fps} FPS · 当前 {Math.round(time * fps)}f</span>
          {selectedClip ? <div className="timeline-speed-editor">
            <div><b>选中片段变速</b><output>{selectedClip.speed.toFixed(2)}× · {selectedClip.duration.toFixed(2)}s</output></div>
            <input aria-label="时间轴片段速度" type="range" min="0.25" max="2" step="0.05" value={selectedClip.speed} onChange={(event) => setSelectedClipSpeed(Number(event.target.value))} />
            <div className="timeline-speed-presets">
              {[0.5, 1, 2].map((speed) => <button key={speed} type="button" className={selectedClip.speed === speed ? 'active' : ''} onClick={() => setSelectedClipSpeed(speed)}>{speed}×</button>)}
            </div>
            <small>{selectedClip.speed < 1 ? '慢放：片段会变长' : selectedClip.speed > 1 ? '快放：片段会缩短' : '原速：片段保持原长度'} · 参与导出</small>
          </div> : <p>点击时间轴片段后可变速</p>}
          <p>{clips.length === 0 ? '从动作库拖入动作后即可排序、修剪与导出' : '拖动片段主体可排序；拖动两侧红色把手可裁剪'}</p>
        </div>
        <div className="timeline-area">
          <div className="ruler">{Array.from({ length: Math.ceil(timelineDuration) + 1 }, (_, index) => <span key={index} style={{ left: `${(index / timelineDuration) * 100}%` }}>{index}s</span>)}</div>
          <div className="track-row"><b>动作</b><div className={`clip-track ${draggedMotion || draggedClipId ? 'accepting-drop' : ''} ${draggedClipId ? 'reordering' : ''}`}
            onDragOver={(event) => {
              event.preventDefault()
              event.dataTransfer.dropEffect = 'copy'
              const bounds = event.currentTarget.getBoundingClientRect()
              const pointerTime = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)) * timelineDuration
              const index = clips.findIndex((clip) => pointerTime < clip.start + clip.duration / 2)
              setDropIndex(index < 0 ? clips.length : index)
            }}
            onDragLeave={(event) => {
              if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget as Node)) setDropIndex(null)
            }}
            onDrop={(event) => {
              event.preventDefault()
              const motionId = draggedMotionId || event.dataTransfer.getData('text/plain')
              if (motionId) insertMotionAt(motionId, dropIndex ?? clips.length)
              setDraggedMotionId('')
              setDropIndex(null)
            }}>
            {draggedMotion && dropIndex !== null && <div className="drop-slot" style={{ left: `${(dropStart / timelineDuration) * 100}%`, width: `${(draggedMotion.duration / timelineDuration) * 100}%` }}><span>插入 {draggedMotion.name}</span></div>}
            {clips.map((storedClip, index) => {
              const clip = displayClipById.get(storedClip.id) ?? storedClip
              const shiftedStart = clip.start + (draggedMotion && dropIndex !== null && index >= dropIndex ? draggedMotion.duration : 0)
              const selected = selectedClipId === clip.id
              return <button
                key={clip.id}
                data-clip-id={clip.id}
                className={`timeline-clip ${selected ? 'selected' : ''} ${trimDrag?.clip.id === clip.id ? 'trimming' : ''} ${draggedClipId === clip.id ? 'dragging' : ''}`}
                style={{ left: `${(shiftedStart / timelineDuration) * 100}%`, width: `${(clip.duration / timelineDuration) * 100}%`, '--clip-color': clip.color } as React.CSSProperties}
                onClick={() => {
                  if (suppressClipClick.current) return
                  setPreviewMotionId('')
                  setSelectedClipId(clip.id)
                  setTime(clip.start)
                }}
                onPointerDown={(event) => beginClipReorder(event, clip, index)}
                onPointerMove={moveClipReorder}
                onPointerUp={(event) => finishClipReorder(event)}
                onPointerCancel={(event) => finishClipReorder(event, true)}
                title={`${clip.name} · ${clip.duration.toFixed(2)}s · ${clip.speed.toFixed(2)}×`}
              >
                <strong>{clip.name}</strong><small>{clip.author} · {clip.speed.toFixed(2)}×</small>
                {selected && <>
                  <span
                    className="trim-handle trim-handle-start"
                    role="separator"
                    aria-label="裁剪片段左边缘"
                    title="拖动以隐藏或恢复片段开头"
                    onPointerDown={(event) => beginTrim(event, clip, 'start')}
                    onClick={(event) => event.stopPropagation()}
                  />
                  <span
                    className="trim-handle trim-handle-end"
                    role="separator"
                    aria-label="裁剪片段右边缘"
                    title="拖动以隐藏或恢复片段结尾"
                    onPointerDown={(event) => beginTrim(event, clip, 'end')}
                    onClick={(event) => event.stopPropagation()}
                  />
                </>}
              </button>
            })}
          </div></div>
          <div className="playhead" style={{ left: `calc(70px + (100% - 70px) * ${time / timelineDuration})` }}><i /></div>
          <input className="scrubber" aria-label="时间轴播放头" type="range" min="0" max={duration} step="0.01" value={time} onChange={(event) => { setPreviewMotionId(''); setPlaying(false); setTime(Number(event.target.value)) }} />
        </div>
      </section>
    </main>
    {eightDirectionPickerOpen && <div
      className="sprite-export-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setEightDirectionPickerOpen(false)
      }}
    >
      <section className="sprite-export-dialog" role="dialog" aria-modal="true" aria-labelledby="sprite-export-title">
        <header className="sprite-export-header">
          <div>
            <small>SPRITE PACK / ALPHA PNG</small>
            <h2 id="sprite-export-title">选择要包含的动作</h2>
            <p>只列出当前角色和同一套骨架，所有选中动作共用一套无裁切画布。</p>
          </div>
          <button aria-label="关闭动作选择" onClick={() => setEightDirectionPickerOpen(false)}>×</button>
        </header>

        <div className={`sprite-export-summary${pixelSize === 1 ? ' has-image-scale' : ''}`}>
          <div><small>当前角色</small><strong>{eightDirectionAction?.series ?? '未选择'}</strong></div>
          <div><small>已选动作</small><strong>{selectedEightDirectionMotions.length}</strong></div>
          <div><small>PNG 总帧</small><strong>{selectedEightDirectionFrameCount}</strong></div>
          <label>
            <small>精灵导出 FPS</small>
            <select
              aria-label="精灵导出帧率"
              value={spriteExportFps}
              onChange={(event) => setSpriteExportFps(Number(event.target.value))}
            >
              {SPRITE_EXPORT_FPS_OPTIONS.map((value) => <option key={value} value={value}>{value} FPS</option>)}
            </select>
          </label>
          {pixelSize === 1 && <label>
            <small>原图导出比例</small>
            <select
              aria-label="原图导出比例"
              value={originalExportScale}
              onChange={(event) => setOriginalExportScale(Number(event.target.value))}
            >
              {ORIGINAL_EXPORT_SCALE_OPTIONS.map((value) => <option key={value} value={value}>{value}%</option>)}
            </select>
          </label>}
        </div>

        <div className="sprite-export-directions" aria-label="八方向顺序">
          {Array.from({ length: 8 }, (_, index) => <span key={index}>{String(index * 45).padStart(3, '0')}°</span>)}
        </div>

        <div className="sprite-export-toolbar">
          <input
            type="search"
            value={eightDirectionSearch}
            placeholder="搜索动作名或标签"
            onChange={(event) => setEightDirectionSearch(event.target.value)}
          />
          <button onClick={() => setEightDirectionSelection(eightDirectionCandidates.map((motion) => motion.id))}>全选本角色</button>
          <button onClick={() => setEightDirectionSelection([])}>清空</button>
        </div>

        <div className="sprite-export-list">
          {visibleEightDirectionCandidates.map((motion) => {
            const checked = eightDirectionSelection.includes(motion.id)
            return <label key={motion.id} className={checked ? 'selected' : ''}>
              <input type="checkbox" checked={checked} onChange={() => {
                setEightDirectionSelection((selection) => checked
                  ? selection.filter((id) => id !== motion.id)
                  : [...selection, motion.id])
              }} />
              <i style={{ '--motion-color': motion.color } as React.CSSProperties} />
              <span>
                <strong>{motion.name}</strong>
                <small>{motion.clipName}</small>
              </span>
              <code>{Math.max(1, Math.ceil(motion.duration * spriteExportFps))}f × 8</code>
            </label>
          })}
          {visibleEightDirectionCandidates.length === 0 && <p>没有匹配的动作。</p>}
        </div>

        <footer className="sprite-export-actions">
          <p>
            输出：透明 PNG · 统一尺寸 · 统一地面锚点 · 显式帧路径 JSON
            {pixelSize > 1 && ` · ${pixelSize}× 真像素分辨率`}
            {pixelSize === 1 && originalExportScale < 100 && ` · ${originalExportScale}% 平滑缩放`}
          </p>
          <button onClick={() => setEightDirectionPickerOpen(false)}>取消</button>
          <button
            className="confirm"
            disabled={selectedEightDirectionMotions.length === 0}
            onClick={() => void exportEightDirectionFrames(selectedEightDirectionMotions)}
          >
            导出 {selectedEightDirectionMotions.length} 个动作
          </button>
        </footer>
      </section>
    </div>}
    {calibrationTarget && <RigCalibrationPanel
      actorSource={calibrationTarget.actorSource}
      title={calibrationTarget.title}
      bodyType={bodyType}
      onClose={() => setCalibrationTarget(null)}
      onSaved={(profile) => {
        viewportRef.current?.refreshRigCalibration(profile.actorSource)
        void viewportRef.current?.refreshSkinWeights(profile.actorSource).finally(() => {
          setCalibrationTarget(null)
          setNotice(`已保存“${calibrationTarget.title}”的 T Pose、骨架映射与蒙皮权重；预览和导出已使用新设置。`)
        })
      }}
    />}
  </>
  )
}
