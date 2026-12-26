import { useParams } from 'react-router'
import ManagementPage from './ManagementPage'

/** SHT-R100：位置管理入口。 */
export default function ProjectZonesPage() {
  const { projectId } = useParams()
  return <ManagementPage key={projectId} />
}
