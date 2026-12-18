import { PerspectiveCamera } from 'three'
import { cockpitFov } from '../../shared/vision.js'

// Keep the near planes clear of the hull while retaining precision on distant facades.
export function fieldCamera(aspect = 1, fov = cockpitFov(aspect)) {
  return new PerspectiveCamera(fov, aspect, 0.35, 1800)
}

export function garageCamera() {
  return new PerspectiveCamera(35, 1, 0.5, 90)
}
