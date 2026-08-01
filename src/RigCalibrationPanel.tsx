import { useEffect, useMemo, useRef, useState } from 'react'
import { RigCalibrationScene } from './RigCalibrationScene'
import type { RigEditMode, WeightPaintOperation } from './RigCalibrationScene'
import { RIG_SLOTS, createRigCalibrationProfile, loadRigCalibration, saveRigCalibration } from './rigCalibration'
import type { RigCalibrationProfile, RigSlotId } from './rigCalibration'
import { saveSkinWeightProfile } from './skinWeightEdits'
import type { BodyType } from './types'

interface Props {
  actorSource: string
  title: string
  bodyType: BodyType
  onClose: () => void
  onSaved: (profile: RigCalibrationProfile) => void
}

const AXES = [
  { index: 0, label: 'X · 前后抬起' },
  { index: 1, label: 'Y · 沿骨骼扭转' },
  { index: 2, label: 'Z · 向两侧展开' },
] as const

export default function RigCalibrationPanel({ actorSource, title, bodyType, onClose, onSaved }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sceneRef = useRef<RigCalibrationScene | null>(null)
  const profileRef = useRef<RigCalibrationProfile | undefined>(undefined)
  const [profile, setProfile] = useState<RigCalibrationProfile>()
  const [boneNames, setBoneNames] = useState<string[]>([])
  const [selectedSlotId, setSelectedSlotId] = useState<RigSlotId>('leftUpperArm')
  const [mode, setMode] = useState<RigEditMode>('pose')
  const [paintOperation, setPaintOperation] = useState<WeightPaintOperation>('add')
  const [brushRadius, setBrushRadius] = useState(0.08)
  const [brushStrength, setBrushStrength] = useState(0.25)
  const [heatmap, setHeatmap] = useState(true)
  const [editedVertices, setEditedVertices] = useState(0)
  const [canUndo, setCanUndo] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [skeletonVisible, setSkeletonVisible] = useState(true)
  const [modelOpacity, setModelOpacity] = useState(0.72)
  const [poseDirty, setPoseDirty] = useState(false)
  const [weightDirty, setWeightDirty] = useState(false)
  const hadSavedProfile = Boolean(loadRigCalibration(actorSource))

  profileRef.current = profile
  const selectedSlot = RIG_SLOTS.find((slot) => slot.id === selectedSlotId) ?? RIG_SLOTS[0]
  const selectedValue = profile?.slots[selectedSlotId]
  const groupedSlots = useMemo(() => {
    const groups = new Map<string, typeof RIG_SLOTS[number][]>()
    for (const slot of RIG_SLOTS) groups.set(slot.group, [...(groups.get(slot.group) ?? []), slot])
    return [...groups]
  }, [])
  const mappedCount = profile ? Object.values(profile.slots).filter((slot) => slot?.boneName).length : 0
  const dirty = poseDirty || weightDirty

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const scene = new RigCalibrationScene(
      canvas,
      (boneName) => {
        const match = RIG_SLOTS.find((slot) => profileRef.current?.slots[slot.id]?.boneName === boneName)
        if (match) setSelectedSlotId(match.id)
      },
      (count, undoAvailable) => {
        setEditedVertices(count)
        setCanUndo(undoAvailable)
      },
    )
    sceneRef.current = scene
    void scene.load(actorSource, bodyType).then(({ boneNames: loadedBoneNames, profile: loadedProfile }) => {
      setBoneNames(loadedBoneNames)
      setProfile(loadedProfile)
      setLoading(false)
      scene.setModelOpacity(modelOpacity)
      scene.selectSlot(selectedSlotId)
    }).catch((reason) => {
      setError(reason instanceof Error ? reason.message : '模型骨架读取失败')
      setLoading(false)
    })
    return () => {
      scene.dispose()
      sceneRef.current = null
    }
  }, [actorSource, bodyType])

  useEffect(() => {
    if (profile) sceneRef.current?.setProfile(profile)
  }, [profile])
  useEffect(() => sceneRef.current?.selectSlot(selectedSlotId), [selectedSlotId])
  useEffect(() => sceneRef.current?.setEditMode(mode), [mode])
  useEffect(() => {
    sceneRef.current?.setWeightPaintOptions({
      boneName: selectedValue?.boneName ?? '',
      operation: paintOperation,
      radius: brushRadius,
      strength: brushStrength,
      heatmap,
    })
  }, [selectedValue?.boneName, paintOperation, brushRadius, brushStrength, heatmap])
  useEffect(() => {
    if (mode === 'pose') sceneRef.current?.setSkeletonVisible(skeletonVisible)
  }, [skeletonVisible, mode])
  useEffect(() => sceneRef.current?.setModelOpacity(modelOpacity), [modelOpacity])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && mode === 'weights') {
        event.preventDefault()
        sceneRef.current?.undoWeightStroke()
        setWeightDirty(true)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [mode, onClose])

  function updateSelectedSlot(update: (value: NonNullable<typeof selectedValue>) => NonNullable<typeof selectedValue>) {
    if (!profile || !selectedValue) return
    setProfile({
      ...profile,
      slots: {
        ...profile.slots,
        [selectedSlotId]: update(selectedValue),
      },
    })
    setPoseDirty(true)
  }

  function setRotation(axis: 0 | 1 | 2, degrees: number) {
    updateSelectedSlot((value) => {
      const rotation = [...value.rotation] as [number, number, number]
      rotation[axis] = Math.max(-180, Math.min(180, degrees))
      return { ...value, rotation }
    })
  }

  function resetAllPose() {
    if (!boneNames.length) return
    setProfile(createRigCalibrationProfile(actorSource, boneNames, null))
    setSelectedSlotId('leftUpperArm')
    setPoseDirty(true)
  }

  function undoWeights() {
    sceneRef.current?.undoWeightStroke()
    setWeightDirty(true)
  }

  function resetWeights() {
    sceneRef.current?.resetWeightEdits()
    setWeightDirty(true)
  }

  async function saveAndReturn() {
    if (!profile || !sceneRef.current) return
    setSaving(true)
    try {
      const saved = { ...profile, updatedAt: new Date().toISOString() }
      saveRigCalibration(saved)
      const skinProfile = sceneRef.current.getSkinWeightProfile()
      if (skinProfile) await saveSkinWeightProfile(skinProfile)
      onSaved(saved)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败')
      setSaving(false)
    }
  }

  return (
    <div className="rig-calibration-overlay" role="dialog" aria-modal="true" aria-labelledby="rig-calibration-title">
      <header className="rig-calibration-header">
        <div className="rig-calibration-brand">
          <span className="rig-calibration-mark" aria-hidden="true">骨</span>
          <div>
            <small>T POSE / SKIN WEIGHTS</small>
            <h1 id="rig-calibration-title">模型骨架与蒙皮调整</h1>
          </div>
        </div>
        <div className="rig-calibration-target">
          <div className="rig-mode-switch" aria-label="编辑模式">
            <button className={mode === 'pose' ? 'active' : ''} onClick={() => setMode('pose')}>骨架姿势</button>
            <button className={mode === 'weights' ? 'active' : ''} onClick={() => setMode('weights')}>蒙皮权重</button>
          </div>
          <strong>{title}</strong>
          <code>{actorSource}</code>
        </div>
        <div className="rig-calibration-actions">
          <button onClick={onClose}>取消</button>
          <button className="rig-save-button" disabled={!profile || loading || saving} onClick={() => void saveAndReturn()}>
            {saving ? '正在保存…' : '保存并返回动作库'}
          </button>
        </div>
      </header>

      <aside className="rig-guide-panel">
        <div className="rig-guide-heading">
          <small>{mode === 'pose' ? '骨架姿势' : '真正的逐顶点蒙皮'}</small>
          <strong>{mode === 'pose' ? '先让 T Pose 和骨架对齐' : '把粘错的衣服和肢体刷回正确骨骼'}</strong>
        </div>
        {mode === 'pose' ? (
          <ol>
            <li><b>1</b><span><strong>选身体部位</strong><small>先调上臂，再看前臂和手。</small></span></li>
            <li><b>2</b><span><strong>确认骨骼对应</strong><small>左右是角色自身，不是屏幕左右。</small></span></li>
            <li><b>3</b><span><strong>对齐黄色 T 线</strong><small>肩平、手臂展开、手掌不过度扭转。</small></span></li>
          </ol>
        ) : (
          <ol>
            <li><b>1</b><span><strong>选目标骨骼</strong><small>裙摆乱跟手动，就选腰、髋或腿；手臂粘错就选正确手臂。</small></span></li>
            <li><b>2</b><span><strong>在模型表面拖刷</strong><small>红色权重大，蓝色权重小；一次只修当前骨骼。</small></span></li>
            <li><b>3</b><span><strong>切到“减弱”清错权重</strong><small>右键旋转镜头，滚轮缩放；Ctrl+Z 撤销上一笔。</small></span></li>
          </ol>
        )}
        <div className="rig-view-options">
          {mode === 'pose' && <label>
            <input type="checkbox" checked={skeletonVisible} onChange={(event) => setSkeletonVisible(event.target.checked)} />
            显示骨架与关节点
          </label>}
          <label>
            模型透明度 <output>{Math.round(modelOpacity * 100)}%</output>
            <input type="range" min="0.12" max="1" step="0.01" value={modelOpacity} onChange={(event) => setModelOpacity(Number(event.target.value))} />
          </label>
          <button onClick={() => sceneRef.current?.resetView()}>镜头回到全身</button>
        </div>
        <div className="rig-side-legend">
          <span><i className="left" />角色左侧骨骼</span>
          <span><i className="right" />角色右侧骨骼</span>
          <p>{mode === 'pose' ? '点击画面里的彩色关节点也能选中骨骼。' : '画笔真正修改 skinIndex / skinWeight，保存后会跟着动作预览和视频导出。'}</p>
        </div>
      </aside>

      <section className={`rig-calibration-stage ${mode === 'weights' ? 'weight-painting' : ''}`}>
        <canvas
          ref={canvasRef}
          aria-label={`${title} ${mode === 'pose' ? 'T Pose 骨架校准' : '蒙皮权重绘制'}视图`}
          onPointerDown={() => {
            if (mode === 'weights') setWeightDirty(true)
          }}
        />
        {mode === 'pose' ? <>
          <div className="rig-tpose-label screen-left">← 角色右手</div>
          <div className="rig-tpose-label screen-right">角色左手 →</div>
        </> : <div className="rig-paint-hint">左键拖刷 · 右键旋转 · 滚轮缩放</div>}
        {loading && <div className="rig-loading"><span />正在读取模型骨架…</div>}
        {error && <div className="rig-error"><strong>出现问题</strong><p>{error}</p><button onClick={onClose}>返回动作库</button></div>}
        <div className="rig-stage-status">
          <span>{mode === 'pose' ? `${mappedCount}/${RIG_SLOTS.length} 个人体部位已对应` : `已修改 ${editedVertices.toLocaleString()} 个顶点`}</span>
          <b>{dirty ? '有未保存调整' : hadSavedProfile || editedVertices > 0 ? '已载入上次校准' : '自动识别完成'}</b>
        </div>
      </section>

      <aside className="rig-bone-panel">
        <div className="rig-bone-list">
          <div className="rig-panel-title"><small>HUMAN BONES</small><strong>人体骨骼</strong></div>
          {groupedSlots.map(([group, slots]) => (
            <section key={group}>
              <h2>{group}</h2>
              <div>
                {slots.map((slot) => {
                  const mapped = profile?.slots[slot.id]?.boneName
                  return <button key={slot.id} className={`${selectedSlotId === slot.id ? 'active' : ''} ${mapped ? 'mapped' : 'missing'}`} onClick={() => setSelectedSlotId(slot.id)}>
                    <span>{slot.label}</span><i>{mapped ? '●' : '×'}</i>
                  </button>
                })}
              </div>
            </section>
          ))}
        </div>

        <div className="rig-bone-editor">
          <div className="rig-selected-bone">
            <small>SELECTED BONE</small>
            <strong>{selectedSlot.label}</strong>
            <span>{selectedSlot.group.startsWith('左') ? '角色自身左侧' : selectedSlot.group.startsWith('右') ? '角色自身右侧' : '身体中线'}</span>
          </div>
          <label className="rig-mapping-select">
            这个部位对应模型里的哪根骨骼
            <select value={selectedValue?.boneName ?? ''} onChange={(event) => {
              const boneName = event.target.value
              if (!profile) return
              setProfile({
                ...profile,
                slots: {
                  ...profile.slots,
                  [selectedSlotId]: { boneName, rotation: [0, 0, 0] },
                },
              })
              setPoseDirty(true)
            }}>
              <option value="">未对应</option>
              {boneNames.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>

          {mode === 'pose' ? (
            selectedValue ? <div className="rig-rotation-controls">
              <div className="rig-axis-heading"><strong>局部旋转修正</strong><button onClick={() => updateSelectedSlot((value) => ({ ...value, rotation: [0, 0, 0] }))}>这根骨骼归零</button></div>
              {AXES.map((axis) => (
                <label key={axis.index}>
                  <span>{axis.label}</span><output>{selectedValue.rotation[axis.index].toFixed(0)}°</output>
                  <input type="range" min="-180" max="180" step="1" value={selectedValue.rotation[axis.index]} onChange={(event) => setRotation(axis.index, Number(event.target.value))} />
                  <div>
                    <button onClick={() => setRotation(axis.index, selectedValue.rotation[axis.index] - 5)}>−5°</button>
                    <button onClick={() => setRotation(axis.index, selectedValue.rotation[axis.index] + 5)}>+5°</button>
                  </div>
                </label>
              ))}
            </div> : <div className="rig-unmapped-note">先从上面的下拉框选一根模型骨骼。</div>
          ) : (
            selectedValue?.boneName ? <div className="rig-weight-controls">
              <div className="rig-axis-heading"><strong>蒙皮画笔</strong><span>{selectedValue.boneName}</span></div>
              <div className="rig-paint-operation">
                <button className={paintOperation === 'add' ? 'active add' : ''} onClick={() => setPaintOperation('add')}>增强这根骨骼</button>
                <button className={paintOperation === 'remove' ? 'active remove' : ''} onClick={() => setPaintOperation('remove')}>减弱这根骨骼</button>
              </div>
              <label>
                <span>画笔半径</span><output>{brushRadius.toFixed(2)}</output>
                <input aria-label="画笔半径" type="range" min="0.02" max="0.24" step="0.01" value={brushRadius} onChange={(event) => setBrushRadius(Number(event.target.value))} />
              </label>
              <label>
                <span>单笔力度</span><output>{Math.round(brushStrength * 100)}%</output>
                <input aria-label="单笔力度" type="range" min="0.03" max="1" step="0.01" value={brushStrength} onChange={(event) => setBrushStrength(Number(event.target.value))} />
              </label>
              <label className="rig-heatmap-toggle">
                <input type="checkbox" checked={heatmap} onChange={(event) => setHeatmap(event.target.checked)} />
                显示当前骨骼权重热力图
              </label>
              <div className="rig-weight-actions">
                <button disabled={!canUndo} onClick={undoWeights}>撤销上一笔</button>
                <button className="danger" disabled={editedVertices === 0} onClick={resetWeights}>清空本模型权重修改</button>
              </div>
              <p className="rig-weight-count">稀疏保存：{editedVertices.toLocaleString()} 个顶点，不会复制整份模型。</p>
            </div> : <div className="rig-unmapped-note">当前人体部位没有对应模型骨骼，先从上面的下拉框选择。</div>
          )}

          <div className="rig-editor-footer">
            {mode === 'pose' && <button onClick={resetAllPose}>全部恢复自动识别</button>}
            <p>{mode === 'pose'
              ? '骨架姿势负责动作轴向；蒙皮权重负责“哪块网格跟哪根骨骼动”。'
              : '保存后，当前模型的动作预览、PNG 与 MP4 导出都会使用这些顶点权重。'}</p>
          </div>
        </div>
      </aside>
    </div>
  )
}
