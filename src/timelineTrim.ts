import type { TimelineClip } from './types'

export type TrimEdge = 'start' | 'end'

export const MIN_TIMELINE_CLIP_DURATION = 1 / 30
export const MIN_TIMELINE_CLIP_SPEED = 0.25
export const MAX_TIMELINE_CLIP_SPEED = 2

export function getClipSourceOffset(clip: TimelineClip) {
  return Math.max(0, clip.sourceOffset ?? 0)
}

export function getClipSourceDuration(clip: TimelineClip) {
  const visibleSourceEnd = getClipSourceOffset(clip) + clip.duration * clip.speed
  return Math.max(visibleSourceEnd, clip.sourceDuration ?? visibleSourceEnd)
}

export function retimeTimelineClips(
  clips: TimelineClip[],
  clipId: string,
  requestedSpeed: number,
) {
  const selectedIndex = clips.findIndex((clip) => clip.id === clipId)
  if (selectedIndex < 0) return clips
  const selected = clips[selectedIndex]
  const speed = Math.min(
    MAX_TIMELINE_CLIP_SPEED,
    Math.max(MIN_TIMELINE_CLIP_SPEED, requestedSpeed),
  )
  const duration = selected.duration * selected.speed / speed
  const delta = duration - selected.duration
  return clips.map((clip, index) => {
    if (index === selectedIndex) return { ...clip, duration, speed }
    if (index > selectedIndex) return { ...clip, start: clip.start + delta }
    return clip
  })
}

export function reorderTimelineClips(
  clips: TimelineClip[],
  clipId: string,
  requestedIndex: number,
) {
  const selectedIndex = clips.findIndex((clip) => clip.id === clipId)
  if (selectedIndex < 0) return clips

  const destinationIndex = Math.min(
    Math.max(0, requestedIndex),
    clips.length - 1,
  )
  if (destinationIndex === selectedIndex) return clips

  const selected = clips[selectedIndex]
  const remaining = clips
    .filter((clip) => clip.id !== clipId)
    .map((clip, index) => index >= selectedIndex
      ? { ...clip, start: Math.max(0, clip.start - selected.duration) }
      : clip)
  const insertStart = destinationIndex < remaining.length
    ? remaining[destinationIndex].start
    : Math.max(0, ...remaining.map((clip) => clip.start + clip.duration))
  const shifted = remaining.map((clip, index) => index >= destinationIndex
    ? { ...clip, start: clip.start + selected.duration }
    : clip)

  shifted.splice(destinationIndex, 0, { ...selected, start: insertStart })
  return shifted
}

export function trimTimelineClip(
  clip: TimelineClip,
  edge: TrimEdge,
  deltaSeconds: number,
  previousEnd = 0,
  nextStart = Number.POSITIVE_INFINITY,
) {
  const speed = Math.max(0.01, clip.speed)
  const sourceOffset = getClipSourceOffset(clip)
  const sourceDuration = getClipSourceDuration(clip)

  if (edge === 'start') {
    const earliestSourceStart = clip.start - sourceOffset / speed
    const earliestStart = Math.max(0, previousEnd, earliestSourceStart)
    const latestStart = clip.start + clip.duration - MIN_TIMELINE_CLIP_DURATION
    const start = Math.min(latestStart, Math.max(earliestStart, clip.start + deltaSeconds))
    const appliedDelta = start - clip.start
    return {
      ...clip,
      start,
      duration: clip.duration - appliedDelta,
      sourceOffset: Math.max(0, sourceOffset + appliedDelta * speed),
      sourceDuration,
    }
  }

  const earliestEnd = clip.start + MIN_TIMELINE_CLIP_DURATION
  const latestSourceEnd = clip.start + (sourceDuration - sourceOffset) / speed
  const latestEnd = Math.min(nextStart, latestSourceEnd)
  const end = Math.min(latestEnd, Math.max(earliestEnd, clip.start + clip.duration + deltaSeconds))
  return {
    ...clip,
    duration: end - clip.start,
    sourceOffset,
    sourceDuration,
  }
}

export function rippleTrimTimelineClips(
  clips: TimelineClip[],
  clipId: string,
  edge: TrimEdge,
  deltaSeconds: number,
) {
  const selectedIndex = clips.findIndex((clip) => clip.id === clipId)
  if (selectedIndex < 0) return clips
  const selected = clips[selectedIndex]
  const previousEnd = selectedIndex > 0
    ? clips[selectedIndex - 1].start + clips[selectedIndex - 1].duration
    : 0
  const nextStart = edge === 'end'
    ? Number.POSITIVE_INFINITY
    : clips[selectedIndex + 1]?.start ?? Number.POSITIVE_INFINITY
  const trimmed = trimTimelineClip(
    selected,
    edge,
    deltaSeconds,
    previousEnd,
    nextStart,
  )
  const rippleDelta = edge === 'end' ? trimmed.duration - selected.duration : 0
  return clips.map((clip, index) => {
    if (index === selectedIndex) return trimmed
    if (index > selectedIndex && rippleDelta !== 0) {
      return { ...clip, start: clip.start + rippleDelta }
    }
    return clip
  })
}
