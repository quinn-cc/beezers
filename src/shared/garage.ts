import type { Model } from './content.js'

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
export const canDrive = (model: string, owned: readonly string[] = []) =>
  !tankOffer(model) || owned.includes(model)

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
