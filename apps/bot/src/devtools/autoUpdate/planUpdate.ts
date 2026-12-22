export type UpdatePlan = { install: boolean; migrate: boolean; restart: boolean }

const INSTALL_FILES = /(^|\/)package\.json$|^pnpm-lock\.yaml$|^pnpm-workspace\.yaml$/
const MIGRATION_FILES = /^packages\/core\/drizzle\//
const DOCUMENT_FILES = /^(docs|\.github|\.claude)\/|\.md$/

/** 依改到的檔案（git 的路徑，一律用 /）決定更新時要做哪些事 */
export function planUpdate(changedFiles: string[]): UpdatePlan {
  return {
    install: changedFiles.some((file) => INSTALL_FILES.test(file)),
    migrate: changedFiles.some((file) => MIGRATION_FILES.test(file)),
    restart: changedFiles.some((file) => !DOCUMENT_FILES.test(file)),
  }
}
