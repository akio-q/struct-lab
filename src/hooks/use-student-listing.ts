"use client"

import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { createStudentListingController } from "@/lib/students/listing-controller"

/** One route-scoped owner; no auth or protected data during render/SSR. */
export function useStudentListing() {
  const [controller] = useState(createStudentListingController)
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getServerSnapshot,
  )
  useEffect(() => controller.activate(), [controller])
  return useMemo(
    () => Object.freeze({ snapshot, actions: controller.actions }),
    [controller, snapshot],
  )
}
