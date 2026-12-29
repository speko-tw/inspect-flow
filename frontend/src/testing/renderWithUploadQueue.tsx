import { render as baseRender } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { UploadQueueRoot } from '../field/uploadQueue/UploadQueueProvider'

type RenderOptions = Omit<
  NonNullable<Parameters<typeof baseRender>[1]>,
  'wrapper'
>

function UploadQueueTestRoot({ children }: { children: ReactNode }) {
  return (
    <UploadQueueRoot currentUserId={async () => 'test-user'}>
      {children}
    </UploadQueueRoot>
  )
}

/** 用正式 App 根層的佇列 provider 掛載需要照片佇列的 UI 測試。 */
export function renderWithUploadQueue(
  ui: ReactElement,
  options?: RenderOptions,
) {
  return baseRender(ui, { ...options, wrapper: UploadQueueTestRoot })
}
