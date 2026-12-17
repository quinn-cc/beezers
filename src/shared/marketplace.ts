export type ModStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'superseded' | 'revoked'
export type ReviewList = 'mine' | 'queue' | 'published'
export type Submission = {
  id: string
  slug: string
  name: string
  author: string
  version: string
  sha256: string
  bytes: number
  status: ModStatus
  /** An approved release that could not be mounted on the current host. */
  inactive?: string
  created: number
  updated: number
  reviewer: string | null
  note: string
}
export type SubmissionDetail = Submission & { payload: string | null; mine: boolean }
export type Submissions = { items: Submission[]; more: boolean }
export type Reviewers = { reviewers: { name: string; added: number }[] }
export type ReviewAction = 'approve' | 'reject' | 'withdraw' | 'revoke'
export const reviewPage = 16
