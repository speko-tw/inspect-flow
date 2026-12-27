import { Link } from 'react-router'

import { BottomBar } from '../../components'

import { Notice } from '../../ui/Notice'

import { blockImeEnter } from '../../ui/submitGuard'

import { FormError, RequiredMark } from '../../ui/Form'
import { ACCOUNT_LABEL } from '../../layout/navigationLabels'
import MemberRoleFields from './MemberRoleFields'
import { RoleAssignmentSummary } from './RoleAssignmentSummary'

import { CANDIDATE_TRUNCATED_HINT } from './useCandidateSearch'
import { personLabel } from './api'

import type { ProjectDetailPageModel } from './ProjectDetailPageModel'

/** 成員加入表單畫面；沿用頁面模型的權限與送出規則。 */
export function renderMemberAdd(model: ProjectDetailPageModel) {
  const {
    memberListPath,
    projectId,
    shellProjectCode,
    isAdmin,
    candidateSearch,
    pickedCandidate,
    setPickedCandidate,
    rolesState,
    manualReloadProject,
    manualReloadRequest,
    busy,
    newUserId,
    setNewUserId,
    newRoleId,
    setNewRoleId,
    confirmManagerAdd,
    setConfirmManagerAdd,
    addManagerError,
    setAddManagerError,
    addManagerRef,
    userError,
    setUserError,
    rolesError,
    setRolesError,
    userRef,
    addRolesRef,
    companyReminder,
    submitAdd,
    candidates,
    roles,
    reload,
    alertFor,
    projectInfo,
    rolesReady,
  } = model
  return (
    <form
      className="member-add-form"
      noValidate
      onKeyDown={blockImeEnter}
      onSubmit={submitAdd}
    >
      <div>
        <label>
          <span>
            搜尋成員
            <RequiredMark />
          </span>
          <input
            onChange={(event) => candidateSearch.setQuery(event.target.value)}
            // 在搜尋框按 Enter 是要搜尋，不是送出加入成員表單。
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault()
            }}
            placeholder="輸入至少 2 個字搜尋帳號或姓名"
            type="search"
            value={candidateSearch.query}
          />
        </label>
        {(candidateSearch.status === 'loading' ||
          (candidateSearch.status === 'ready' && candidates.length === 0) ||
          candidateSearch.hasMore) && (
          <p className="field-hint">
            {candidateSearch.status === 'loading'
              ? '搜尋中…'
              : candidateSearch.status === 'ready' && candidates.length === 0
                ? '沒有符合的成員。'
                : CANDIDATE_TRUNCATED_HINT}
          </p>
        )}
        {candidateSearch.status === 'failed' && (
          <div className="member-load-error">
            <Notice variant="error">
              無法搜尋成員：{candidateSearch.message}
            </Notice>
            <button onClick={candidateSearch.retry} type="button">
              重新搜尋
            </button>
          </div>
        )}
        <p className="field-hint">
          {candidateSearch.tooShort && '輸入至少 2 個字後顯示符合的人員。'}{' '}
          {isAdmin ? (
            <>
              要加入新的人，請先到
              <Link to="/accounts">{ACCOUNT_LABEL}</Link>新增人員。
            </>
          ) : (
            '可加入尚未參與這個專案的成員；需要新增人員請洽系統管理員。'
          )}
        </p>
      </div>
      <div>
        <label>
          <span>
            成員
            <RequiredMark />
          </span>
          <select
            aria-describedby={userError ? 'member-user-error' : undefined}
            aria-invalid={userError ? true : undefined}
            onChange={(event) => {
              setNewUserId(event.target.value)
              setConfirmManagerAdd(false)
              setPickedCandidate(
                candidates.find((user) => user.id === event.target.value) ??
                  null,
              )
              setNewRoleId('')
              setUserError('')
              setRolesError('')
            }}
            ref={userRef}
            required
            aria-required="true"
            value={newUserId}
          >
            <option value="">請選擇成員</option>
            {pickedCandidate &&
              !candidates.some((user) => user.id === pickedCandidate.id) && (
                <option key={pickedCandidate.id} value={pickedCandidate.id}>
                  {personLabel(pickedCandidate)} ·{' '}
                  {pickedCandidate.company_name ?? '尚未填寫公司資料'}
                </option>
              )}
            {candidates.map((user) => (
              <option key={user.id} value={user.id}>
                {personLabel(user)} · {user.company_name ?? '尚未填寫公司資料'}
              </option>
            ))}
          </select>
        </label>
        {userError && (
          <p className="field-error" id="member-user-error">
            {userError}
          </p>
        )}
        {companyReminder && <Notice variant="info">{companyReminder}</Notice>}
      </div>
      {rolesState.status === 'failed' ? (
        <div className="member-load-error">
          <Notice
            variant="error"
            autoReveal={manualReloadProject === projectId}
            requestKey={manualReloadRequest}
            id="member-roles-load-error"
          >
            無法載入角色：{rolesState.message}
          </Notice>
          <button onClick={() => reload(true)} type="button">
            重新載入
          </button>
        </div>
      ) : rolesState.status === 'loading' ? (
        <p>載入角色…</p>
      ) : (
        <MemberRoleFields
          error={rolesError}
          firstRef={addRolesRef}
          onChange={(next) => {
            setNewRoleId(next)
            setConfirmManagerAdd(false)
            setRolesError('')
            setAddManagerError('')
          }}
          roles={roles}
          selected={newRoleId}
        />
      )}
      <RoleAssignmentSummary
        mode="add"
        projectName={projectInfo?.project_code ?? shellProjectCode ?? ''}
        role={roles.find((role) => role.id === newRoleId)}
      />
      {roles.find((role) => role.id === newRoleId)?.role_key === 'manager' && (
        <>
          <label className="member-manager-confirm">
            <input
              aria-describedby={
                addManagerError ? 'add-manager-error' : undefined
              }
              aria-invalid={addManagerError ? true : undefined}
              checked={confirmManagerAdd}
              ref={addManagerRef}
              onChange={(event) => {
                setConfirmManagerAdd(event.target.checked)
                setAddManagerError('')
              }}
              type="checkbox"
            />
            我確認要指派專案經理角色。
          </label>
          <FormError id="add-manager-error">{addManagerError}</FormError>
        </>
      )}
      {!rolesReady && (
        <p className="field-hint" id="member-options-help">
          請先載入可加入的成員與可指派角色。
        </p>
      )}
      <p className="field-hint">儲存後馬上生效。</p>
      {alertFor('add')}
      <BottomBar aria-label="成員表單操作" desktopSticky>
        <Link
          className="btn"
          to={memberListPath}
          aria-disabled={busy}
          tabIndex={busy ? -1 : undefined}
          onClick={(event) => {
            if (busy) event.preventDefault()
          }}
        >
          取消
        </Link>
        <button
          className="btn btn-primary"
          aria-label="加入成員"
          aria-busy={busy}
          aria-describedby={!rolesReady ? 'member-options-help' : undefined}
          disabled={busy || !rolesReady}
          type="submit"
        >
          {busy ? '正在加入成員…' : '加入成員'}
        </button>
      </BottomBar>
    </form>
  )
}
