import type { GarageState } from './garage.js'

export const nameClaimed = 'This name is now registered. Sign in or choose another name.'
export const membershipEnded = 'This host now requires group membership.'
export const sessionEnded = 'Your sign-in ended. Sign in again to resume play.'
export const registeredName = 'That name is registered. Sign in or choose another pilot name.'
export const groupRequired = 'Only members of this host’s player groups can join.'

export type PlayerAccount = { name: string; role?: 'owner' | 'admin' }
export type AdminList = { owner: string; admins: { name: string; added: number }[] }
export interface AccountState {
  enabled: boolean
  secure: boolean
  temporary?: boolean
  delivery: 'smtp' | 'ses' | 'local' | 'off'
  player: PlayerAccount | null
  garage?: GarageState
  modReviewer?: boolean
}
export type CodeRequest = { challenge: string; validFor: number; resendIn: number }
export type VerifiedReset = { resetToken: string; validFor: number }
export const resetCodeLength = 6
export const registrationCodeLength = 8
export const sessionLife = 30 * 24 * 60 * 60 * 1000
export type AccountResult = { player: PlayerAccount | null }
export type GroupRole = 'player' | 'admin'
export type GroupLink = 'member' | 'operator'
export type GroupPermission = GroupLink | 'owner'
export type GroupItem = {
  id: string
  name: string
  owner: string
  role: GroupRole
  member: boolean
  shared: boolean
  enabled: boolean
  restrict: boolean
  players: { name: string; accepted: boolean; link: GroupLink }[]
  invitations: GroupLink[]
}
export const feedbackKinds = ['feature', 'bug'] as const
export type FeedbackKind = (typeof feedbackKinds)[number]
export const feedbackStatus = ['Open', 'Reviewing', 'Planned', 'In progress', 'Resolved', 'Closed'] as const
export type FeedbackStatus = (typeof feedbackStatus)[number]
export const feedbackPlatforms = [
  'Browser',
  'Windows',
  'macOS',
  'Linux',
  'Android',
  'iOS',
  'Server',
  'Website',
  'Other',
] as const
export type ForumTopic = {
  kind: FeedbackKind | null
  status: FeedbackStatus | null
  platform: string | null
  version: string | null
  id: string
  title: string
  author: string
  replies: number
  locked: number
  updated: number
}
export type ForumPost = { id: string; author: string; created: number; body: string; hidden: number }
export type TopicView = { moderator: boolean; topic: ForumTopic; posts: ForumPost[]; more: boolean }
export type ForumFeed = { topics: ForumTopic[]; more: boolean; moderator: boolean }
export const accountNamePattern = /^[A-Za-z0-9](?:[A-Za-z0-9_. -]{1,14})[A-Za-z0-9]$/
export const normalizeCallsign = (name: string) =>
  name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
export const accountNameHelp =
  'Use 3–16 letters or numbers. Spaces, periods, hyphens and underscores can go between them.'
export const minPasswordLength = 15
