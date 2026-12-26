import { useParams } from 'react-router'
import ManagementPage from '../zones/ManagementPage'

/** SHT-R06：不帶日期或狀態的批次標籤管理入口。 */
export default function ProjectBatchesPage() {
  const { projectId } = useParams()
  return <ManagementPage key={projectId} batch />
}
