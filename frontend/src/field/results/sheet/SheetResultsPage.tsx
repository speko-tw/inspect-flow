import { useParams } from 'react-router'
import SheetResultsRoute from './SheetResultsRoute'

/** 逐項路由只取識別碼；權限、外殼與資料啟動統一由應用程式提供。 */
export default function SheetResultsPage() {
  const { id } = useParams()
  return id ? <SheetResultsRoute key={id} taskId={id} /> : null
}
