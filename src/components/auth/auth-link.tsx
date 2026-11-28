"use client"

import type { ComponentProps } from "react"
import Link from "next/link"
import { AUTH_NAVIGATION_EVENT } from "@/components/auth/auth-form"

/** Only SPA departures need an application prompt; document departures use beforeunload. */
export function AuthLink(props: Omit<ComponentProps<typeof Link>, "onNavigate">) {
  return (
    <Link
      {...props}
      onNavigate={(event) => {
        if (!window.dispatchEvent(new Event(AUTH_NAVIGATION_EVENT, { cancelable: true })))
          event.preventDefault()
      }}
    />
  )
}
