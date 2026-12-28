import { TERMS } from '../../terms'

/**
 * ADM-R34：用白話說明固定角色能做什麼、適合誰（加入與修改角色的表單用）。
 * 兩句話：先講能做的事，再講適合的人；寫短一點，手機上兩行內讀完。
 */
export const ROLE_AUDIENCES = new Map([
  ['viewer', '查看專案進度與目前有效資料，適合業主代表。'],
  ['inspector', '查看資料並執行查核、拍照與填寫結果，適合現場人員。'],
  [
    'engineer',
    `查看資料、執行查核，並${TERMS.open}與派出任務、產生報告，適合內業人員。`,
  ],
  [
    'manager',
    '包含工程師的所有能力，並管理成員、核發報告、結案，適合專案經理。',
  ],
])

/**
 * 名冊每一列的角色說明：只講「這個角色能做什麼」，一行讀完，
 * 不用另外點進去才知道「專案查核人員」是做什麼的。
 */
export const ROLE_SUMMARY = new Map([
  ['viewer', '只能查看，不能修改。'],
  ['inspector', '到現場拍照、填查驗結果。'],
  ['engineer', `${TERMS.open}、派工、編修${TERMS.checklist}、產生報告。`],
  ['manager', '管理成員、核發報告、結案。'],
])
