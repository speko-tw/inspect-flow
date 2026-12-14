import { SegmentedFilter } from '../../../components/SegmentedFilter'
import { useNavigate } from 'react-router'

/** UDS-R34：任務、結果與照片區以分段控制切換，不堆疊導覽按鈕。 */
export function PlanningTaskTabs({
  active,
  taskPath,
  showResults,
  showPhotos,
}: {
  active: 'task' | 'results' | 'photos'
  taskPath: string
  showResults: boolean
  showPhotos: boolean
}) {
  const navigate = useNavigate()
  const options = [
    { value: 'task' as const, label: '任務' },
    ...(showResults ? [{ value: 'results' as const, label: '結果' }] : []),
    ...(showPhotos
      ? [{ value: 'photos' as const, label: '照片與內業編修' }]
      : []),
  ]

  return (
    <nav aria-label="任務分頁" className="planning-task-tabs">
      <SegmentedFilter
        label="任務分頁"
        value={active}
        options={options}
        onChange={(tab) =>
          navigate(tab === 'task' ? taskPath : `${taskPath}?tab=${tab}`)
        }
      />
    </nav>
  )
}
