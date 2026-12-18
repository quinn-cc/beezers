import { modelSchema, type Catalog, type Model } from './content.js'
import sentry from './models/sentry.json' with { type: 'json' }
import { localHost, publicArena } from './lan.js'
import type { Pilot } from './types.js'

// Player choices live in catalog.models. Sentry belongs only to the bot
// driver, even in worlds with custom vehicles and replacement flag models.
export const botTank = modelSchema.parse(sentry)
export const fleetModels = (catalog: Catalog) => [...Object.values(catalog.models), botTank]
export function pilotModel(catalog: Catalog, pilot: Pick<Pilot, 'bot' | 'model'>, style: string) {
  if (pilot.bot) return botTank
  return catalog.models[catalog.flags[style]?.appearance?.model ?? pilot.model]
}

// Prices are one-time USD amounts in cents. An arbitrary mod blueprint cannot
// set a price, change a purchase, or affect the simulation.
export const supporterTanks = [
  { model: 'osprey', name: 'Osprey', cents: 500 },
  { model: 'badger', name: 'Badger', cents: 1000 },
  { model: 'bubble', name: 'Bumble', cents: 2000 },
  { model: 'monarch', name: 'Monarch', cents: 10000 },
] as const
export type TankOffer = (typeof supporterTanks)[number]
export const tankOffer = (model: string) => supporterTanks.find((offer) => offer.model === model)
export const tankPrice = (offer: TankOffer) => '$' + offer.cents / 100
export const tankSite = (offer: TankOffer) => publicArena + '/community/#garage/' + offer.model

// Test checkout on the local web fixture uses its own signed-in browser.
// Game servers, native menus and payment responses cannot choose a destination.
export function checkoutSite(origin: string, test = false) {
  if (origin === publicArena) return true
  if (!test) return false
  try {
    const url = new URL(origin)
    return url.origin === origin && url.protocol === 'http:' && localHost(url.hostname)
  } catch {
    return false
  }
}
export const canDrive = (model: string, owned: readonly string[] = []) =>
  model !== botTank.id && (!tankOffer(model) || owned.includes(model))

export function starterModel(models: Record<string, Model>) {
  const first = Object.values(models)
    .filter((model) => canDrive(model.id))
    .sort((a, b) => a.order - b.order)[0]
  if (!first) throw Error('Provide at least one free tank model.')
  return first.id
}

export interface GarageState {
  enabled: boolean
  test: boolean
  owned: string[]
}
export type TankPayment = { model: string; status: 'paid' | 'pending' | 'expired' | 'refunded' }
export type TankCheckout = TankPayment | { status: 'checkout'; url: string }
