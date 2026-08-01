import assert from 'node:assert/strict'
import test from 'node:test'
import { MIN_TIMELINE_CLIP_DURATION, reorderTimelineClips, retimeTimelineClips, rippleTrimTimelineClips, trimTimelineClip } from '../src/timelineTrim.ts'

function clip(overrides = {}) {
  return {
    id: 'clip',
    motionId: 'walk',
    clipName: 'Walk',
    name: 'Walk',
    category: '移动',
    duration: 3,
    color: '#fff',
    tags: [],
    series: 'test',
    author: 'test',
    weaponSource: 'none',
    suggestedWeapon: 'none',
    start: 0,
    speed: 1,
    sourceOffset: 0,
    sourceDuration: 3,
    ...overrides,
  }
}

test('left trim moves the timeline edge and hides source time', () => {
  const result = trimTimelineClip(clip(), 'start', 0.5)
  assert.equal(result.start, 0.5)
  assert.equal(result.duration, 2.5)
  assert.equal(result.sourceOffset, 0.5)
  assert.equal(result.sourceDuration, 3)
})

test('right trim keeps the start and shortens the visible range', () => {
  const result = trimTimelineClip(clip(), 'end', -1)
  assert.equal(result.start, 0)
  assert.equal(result.duration, 2)
  assert.equal(result.sourceOffset, 0)
})

test('right trim pulls every later clip forward to close the shortened tail', () => {
  const first = clip({ id: 'first', duration: 2, sourceDuration: 3 })
  const second = clip({ id: 'second', start: 2, duration: 1, sourceDuration: 1 })
  const third = clip({ id: 'third', start: 3, duration: 1, sourceDuration: 1 })
  const result = rippleTrimTimelineClips([first, second, third], 'first', 'end', -0.5)

  assert.equal(result[0].duration, 1.5)
  assert.equal(result[1].start, 1.5)
  assert.equal(result[2].start, 2.5)
})

test('restoring a right-trimmed tail pushes later clips without losing source range', () => {
  const first = clip({ id: 'first', duration: 1.5, sourceDuration: 2 })
  const second = clip({ id: 'second', start: 1.5, duration: 1, sourceDuration: 1 })
  const result = rippleTrimTimelineClips([first, second], 'first', 'end', 1)

  assert.equal(result[0].duration, 2)
  assert.equal(result[0].sourceDuration, 2)
  assert.equal(result[1].start, 2)
})

test('hidden source can be restored but not extended past its original bounds', () => {
  const leftTrimmed = clip({ start: 1, duration: 2, sourceOffset: 1 })
  const restoredLeft = trimTimelineClip(leftTrimmed, 'start', -2)
  assert.equal(restoredLeft.start, 0)
  assert.equal(restoredLeft.duration, 3)
  assert.equal(restoredLeft.sourceOffset, 0)

  const rightTrimmed = clip({ duration: 2 })
  const restoredRight = trimTimelineClip(rightTrimmed, 'end', 5)
  assert.equal(restoredRight.duration, 3)
})

test('trim respects adjacent clips and the one-frame minimum', () => {
  const boundedLeft = trimTimelineClip(clip({ start: 2, sourceOffset: 1, sourceDuration: 4 }), 'start', -2, 1.5)
  assert.equal(boundedLeft.start, 1.5)

  const boundedRight = trimTimelineClip(clip({ start: 2 }), 'end', 2, 0, 5.5)
  assert.equal(boundedRight.duration, 3)

  const minimum = trimTimelineClip(clip(), 'end', -10)
  assert.equal(minimum.duration, MIN_TIMELINE_CLIP_DURATION)
})

test('source offsets are measured before playback speed is applied', () => {
  const result = trimTimelineClip(clip({ duration: 1.5, speed: 2 }), 'start', 0.25)
  assert.equal(result.start, 0.25)
  assert.equal(result.duration, 1.25)
  assert.equal(result.sourceOffset, 0.5)
})

test('timeline speed changes visible duration and shifts only later clips', () => {
  const first = clip({ id: 'first', duration: 2, sourceDuration: 2 })
  const selected = clip({ id: 'selected', start: 3, duration: 2, sourceDuration: 2 })
  const later = clip({ id: 'later', start: 6, duration: 1, sourceDuration: 1 })
  const result = retimeTimelineClips([first, selected, later], 'selected', 2)

  assert.equal(result[0].start, 0)
  assert.equal(result[1].duration, 1)
  assert.equal(result[1].speed, 2)
  assert.equal(result[2].start, 5)
})

test('timeline speed preserves the selected source range', () => {
  const selected = clip({ duration: 1, speed: 2, sourceOffset: 0.5, sourceDuration: 3 })
  const [result] = retimeTimelineClips([selected], 'clip', 0.5)

  assert.equal(result.duration, 4)
  assert.equal(result.duration * result.speed, 2)
  assert.equal(result.sourceOffset, 0.5)
  assert.equal(result.sourceDuration, 3)
})

test('drag reorder moves a clip to the front and makes displaced clips yield', () => {
  const first = clip({ id: 'first', duration: 2, sourceDuration: 2 })
  const second = clip({ id: 'second', start: 2, duration: 1, sourceDuration: 1 })
  const third = clip({ id: 'third', start: 3, duration: 3, sourceDuration: 3 })
  const result = reorderTimelineClips([first, second, third], 'third', 0)

  assert.deepEqual(result.map((item) => item.id), ['third', 'first', 'second'])
  assert.deepEqual(result.map((item) => item.start), [0, 3, 5])
})

test('drag reorder moves a clip to the end without changing total duration', () => {
  const first = clip({ id: 'first', duration: 2, sourceDuration: 2 })
  const second = clip({ id: 'second', start: 2, duration: 1, sourceDuration: 1 })
  const third = clip({ id: 'third', start: 3, duration: 3, sourceDuration: 3 })
  const result = reorderTimelineClips([first, second, third], 'first', 2)

  assert.deepEqual(result.map((item) => item.id), ['second', 'third', 'first'])
  assert.deepEqual(result.map((item) => item.start), [0, 1, 4])
  assert.equal(Math.max(...result.map((item) => item.start + item.duration)), 6)
})

test('drag reorder preserves trim, speed, and pre-existing timeline gaps', () => {
  const first = clip({ id: 'first', duration: 1, sourceDuration: 2 })
  const selected = clip({
    id: 'selected',
    start: 2,
    duration: 1,
    speed: 1.5,
    sourceOffset: 0.25,
    sourceDuration: 4,
  })
  const third = clip({ id: 'third', start: 4, duration: 1, sourceDuration: 1 })
  const result = reorderTimelineClips([first, selected, third], 'selected', 2)

  assert.deepEqual(result.map((item) => item.id), ['first', 'third', 'selected'])
  assert.deepEqual(result.map((item) => item.start), [0, 3, 4])
  assert.equal(result[2].speed, 1.5)
  assert.equal(result[2].sourceOffset, 0.25)
  assert.equal(result[2].sourceDuration, 4)
})
